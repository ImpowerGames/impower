import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { type SyntaxNode } from "@lezer/common";
import type { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import {
  ObjectExpression,
  ObjectExpressionEntry,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import { withMessageLines } from "../../diagnostics/compilerDiagnostics";
import { report, reportUpstream, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { defineKeywordAround } from "../../syntax/amendSyntax";
import { findChildByName } from "../../syntax/cstTraversal";
import { propertyNameNode, writtenKeyNode } from "../../syntax/declarations";
import {
  lastOpenNode,
  untypedDefinitionKind,
  openMissingType,
  unfinishedTypeOperator,
  unvaluedAnnotation,
  withBlankSpan,
} from "../../syntax/definitionAnnotations";
import {
  blockItemCandidates,
  blockMethodEnd,
  blockStatementLimit,
  compoundOperator,
  danglingDots,
  defineStatementLast,
  defineStatementThrough,
  dottedKeyNodes,
  isBlockStatement,
  isDefineMember,
  isDefineMemberContent,
  isDefineStatementStart,
  nestedBlocks,
  nextOnLine,
  parenKeyText,
  propertyAnnotation,
  propertyKeyNode,
  readsDefineProperty,
  readsDefineStatement,
  readsLineVarargs,
  returnsNothing,
  startsLuauStatement,
  VALUE_ENDS,
} from "../../syntax/defineSyntax";
import { containerValueNodes, isSyntaxTrivia as isTrivia, lineTextSpan } from "../../syntax/luauTreeHelpers";
import { nodeNameSet } from "../../syntax/ruleNames";
import {
  blockFieldWithoutAssignment,
  type FieldForm,
  type FieldText,
  type UnassignedField,
} from "../../syntax/unassignedFields";
import fieldDiagnostics from "../../syntax/unassignedFields.diagnostics.ts";
import { AstExprFunction } from "../../typecheck/luau/Ast";
import { checkerReadsOnTo } from "../../typecheck/bridge/LuauUnitNodes";
import { luauStatementErrors, luauStatementErrorsWithin, type LuauStatementError } from "../../typecheck/bridge/luauStatementError";
import { lineIndexFor } from "../../typecheck/bridge/luauDocumentCache";
import { nextLuauToken, readLuauTrivia, readLuauTypeErrors } from "../../typecheck/bridge/readLuauAst";
import { SYNTAX_ERROR_CODE, type InkDiagnostic } from "../../types/diagnosticTypes";
import type { SourceMetadata } from "../../types/Error";
import type { LowerContext } from "../context";
import { asOneValue, lowerExpression, placeRefusedValue, placeWhole } from "../expression/lowerExpression";
import { staticNumberKey } from "../expression/literalNumbers";
import { reportReadingErrors } from "../expression/lowerFunction";
import { documentText, positionAt, rangeOf, readExpressionAst } from "../luau/luauAst";
import { reportStartupVarargs } from "../luau/startupVarargs";
import { validateAssignmentValue } from "../validation/validateAssignmentValue";
import { buildDebugMetadata, makeSource, stampDebugMetadata } from "../weave/debugMetadata";
import {
  ASSIGNMENT_RHS_SKIP,
  BLOCK_SEPARATORS,
  type DefineKey,
  type DefineProperty,
  type DefineValue,
  type PropertyValues,
  OPEN_MARK,
  constantBracketKey,
  fieldEndLine,
  findAssignmentValueNode,
  modifiersOf,
  nameExpression,
  propertyValueNodes,
  propertyValuesOf,
  reportUnclosedBlock,
  reportUnseparated,
  skipSiblingThrough,
} from "./defineScalars";
import diagnostics from "./defineProperties.diagnostics.ts";

const DEFINE_CODE: ReadonlySet<string> = nodeNameSet([
  "LuauFunctionDefinition",
  "LuauAttributedFunctionValue",
  "LuauMethodDefinition",
  "LuauFunctionCall",
  "LuauChainedFunctionCall",
  "LuauSparkdownExplicitFunctionCall",
  "LuauSparkdownExplicitChainedFunctionCall",
]);

export function reportStoryTextDirectives(node: SyntaxNode, ctx: LowerContext): void {
  if (DEFINE_CODE.has(node.name)) return;
  if (node.name === "LuauStoryTextLiteral") {
    if (getDescendent(["ImageCommand", "AudioCommand"], node)) {
      ctx.diagnostics?.push({
        report: report(diagnostics["directive-in-property-text"]),
        source: makeSource(node.from, node.to, ctx),
      });
    }
    return;
  }
  for (let child = node.firstChild; child; child = child.nextSibling) {
    reportStoryTextDirectives(child, ctx);
  }
}

function takesTypes(node: SyntaxNode, ctx: LowerContext): boolean {
  let define: SyntaxNode | null = node;
  while (define && define.name !== "LuauDefine") define = define.parent;
  return !define || untypedDefinitionKind(define, (from, to) => ctx.read(from, to)) === null;
}

interface LoneType {
  text: string;
  to: number;
  word: string | null;
  colon: { from: number; to: number };
}

function loneType(annotation: SyntaxNode, ctx: LowerContext): LoneType {
  const secondColon = getDescendent("LuauTypeStrayColon", annotation);
  const written = ctx.read(annotation.from, secondColon?.from ?? annotation.to);
  const [colon, ...type] = readLuauTrivia(written, 0, written.length).tokens;
  const to = type.at(-1)?.to ?? colon?.to ?? written.length;
  const colonFrom = annotation.from + (colon?.from ?? 0);
  return {
    colon: { from: colonFrom, to: colonFrom + 1 },
    text: type.map(({ from, text }, index) => (index > 0 && from > type[index - 1]!.to ? ` ${text}` : text)).join(""),
    to: annotation.from + to,
    word: type.length === 1 && !secondColon ? type[0]!.text : null,
  };
}

function endsAtColon(property: SyntaxNode, ctx: LowerContext): boolean {
  const colon = getDescendent("LuauStructInvalidColon", property);
  return !!colon && !nextLuauToken(0, ctx.read(colon.to, property.to));
}

function reportUnfinishedType(node: SyntaxNode, ctx: LowerContext): boolean {
  const operator = unfinishedTypeOperator(node);
  if (!operator) return false;
  ctx.diagnostics?.push({
    report: report(diagnostics["missing-type-after-operator"], { operator: ctx.read(operator.from, operator.to) }),
    source: makeSource(operator.from, operator.to, ctx),
  });
  return true;
}

function reportEqualsInType(annotation: SyntaxNode, ctx: LowerContext): boolean {
  const text = documentText(ctx);
  const error = readLuauTypeErrors(annotation, text, lineIndexFor(text, ctx.luauCache))[0];
  const at = error && rangeOf(error.location, ctx);
  if (!at || text[at.from] !== "=") return false;
  ctx.diagnostics?.push({
    report: error.report ?? reportUpstream(SYNTAX_ERROR_CODE, "error", error.message),
    source: makeSource(at.from, at.to, ctx),
  });
  return true;
}

function valueFollowsStrayCloser(property: SyntaxNode): boolean {
  const closer = nextOnLine(property);
  let next: SyntaxNodeLike | null = closer;
  while (next?.name === "LuauStrayCloser") next = nextOnLine(next);
  return next !== closer && next?.name === "LuauAssignmentOperation";
}

export function reportUnvaluedProperty(property: SyntaxNode, ctx: LowerContext, configForm?: FieldForm): boolean {
  if (endsAtColon(property, ctx) || reportUnfinishedType(property, ctx)) return true;
  const annotation = unvaluedAnnotation(property);
  if (!annotation) return false;
  if (valueFollowsStrayCloser(property)) {
    reportEqualsInType(annotation, ctx);
    return true;
  }
  const type = loneType(annotation, ctx);
  const before = ctx.read(property.from, annotation.from);
  const key = before.trim();
  const from = property.from + before.length - before.trimStart().length;
  if (configForm === "block") {
    ctx.diagnostics?.push({ report: report(diagnostics["unset-block-field"], { key }), source: makeSource(from, type.to, ctx) });
    return true;
  }
  const unknownWord = type.word !== null && !getDescendent("LuauPrimitiveType", annotation);
  if (configForm && (unknownWord || !takesTypes(property, ctx))) {
    ctx.diagnostics?.push({
      report: report(fieldDiagnostics["colon-in-field"]),
      source: makeSource(type.colon.from, type.colon.to, ctx),
    });
    return true;
  }
  if (reportEqualsInType(annotation, ctx)) return true;
  const field = `${key}: ${type.text} = …`;
  ctx.diagnostics?.push({
    report: type.word ? report(diagnostics["unset-field-with-word"], { field, key, word: type.word }) : report(diagnostics["unset-field-with-type"], { field }),
    source: makeSource(from, type.to, ctx),
  });
  return true;
}

export function reportAfterOpenMark(mark: SyntaxNode, ctx: LowerContext): SyntaxNode {
  const push = (problem: Reported, from: number, to: number) => ctx.diagnostics?.push({ report: problem, source: makeSource(from, to, ctx) });
  const last = lastOpenNode(mark);
  if (reportUnfinishedType(last, ctx)) return last;
  const missing = openMissingType(mark);
  if (missing) push(report(diagnostics["missing-type-after-open-mark"]), mark.from, missing.to);
  const after = last === mark ? null : lineTextSpan(last.to, mark.parent?.to ?? last.to, ctx);
  if (!after || ctx.lineNumber(after.from) !== fieldEndLine(last, ctx)) return last;
  if (nextLuauToken(0, after.text)?.text !== "=") return last;
  push(report(diagnostics["valued-open-mark"]), after.from, after.to);
  return skipSiblingThrough(last, after.to);
}

function definitionStatementErrors(start: SyntaxNode, last: SyntaxNode, ctx: LowerContext, limit = blockStatementLimit(last)) {
  const read = (from: number, to: number) => ctx.read(from, to);
  if (limit !== undefined) return luauStatementErrorsWithin(start, limit, read, ctx.documentText, ctx.luauCache);
  return luauStatementErrors(start, start.from, read, last.to, ctx.documentText, ctx.luauCache);
}

export function reportDefineStatement(
  start: SyntaxNode,
  ctx: LowerContext,
  structureErrors: InkDiagnostic[],
  whole = false,
): SyntaxNode {
  let last = defineStatementLast(start, whole);
  const read = (from: number, to: number) => ctx.read(from, to);
  if (!readsDefineStatement(start, read)) return last;
  if (blockMethodEnd(start)) {
    ctx.unreadLines?.ignored.push({ from: start.from, to: last.to });
    if (structureErrors.length === 0) reportIgnoredStatement(start, last, ctx);
    return last;
  }
  const lineOf = (pos: number) => ctx.lineNumber(pos);
  let errors: LuauStatementError[];
  for (;;) {
    const reading = definitionStatementErrors(start, last, ctx);
    const through = defineStatementThrough(last, reading.to, read, lineOf);
    if (through === last) {
      errors = reading.errors;
      break;
    }
    last = through;
  }
  ctx.unreadLines?.ignored.push({ from: start.from, to: last.to });
  const reported =
    start.name === "LuauStrayCloser" ? errors.slice(0, 1).filter((error) => !isReportedAt(error, ctx)) : errors;
  reportStatementErrors(start, last, reported, ctx, structureErrors);
  if (errors.length === 0 && structureErrors.length === 0) reportIgnoredStatement(start, last, ctx);
  return last;
}

function isReportedAt(error: LuauStatementError, ctx: LowerContext): boolean {
  const source = makeSource(error.from, error.to, ctx);
  return ctx.diagnostics?.some((diagnostic) => sameRange(diagnostic.source, source)) ?? false;
}

function ownedFunctionName(start: SyntaxNode): SyntaxNode | null {
  const content = findChildByName(start, "LuauFunctionDefinition_content");
  const path = content ? findChildByName(content, "LuauAccessPath") : null;
  return path ? (getDescendent("LuauFunctionName", path) ?? null) : null;
}

function ignoredStatement(start: SyntaxNode, ctx: LowerContext): Reported {
  const method = ownedFunctionName(start);
  if (method && !isDefineMemberContent(start.parent)) return report(diagnostics["ignored-statement"]);
  if (method) {
    return report(diagnostics["ignored-method-of-other-table"], { method: ctx.read(method.from, method.to) });
  }
  const keys = dottedKeyNodes(start)?.map((key) => ctx.read(key.from, key.to));
  if (!keys) return report(diagnostics["ignored-statement"]);
  const written = (path: readonly string[]) => nestedBlocks(path.slice(0, -1), `${path[path.length - 1]} = …`);
  return keys[0] === "declare"
    ? report(diagnostics["ignored-dotted-declaration"], { key: keys[1]!, field: written(keys.slice(1)) })
    : report(diagnostics["ignored-dotted-field"], { field: written(keys) });
}

function beforeSeparator(first: SyntaxNode, last: SyntaxNode): SyntaxNode {
  let node = last;
  if (!nextOnLine(last)) return last;
  while (node !== first && node.prevSibling && (BLOCK_SEPARATORS.has(node.name) || isTrivia(node))) node = node.prevSibling;
  return node;
}

export function reportUnreadLine(
  child: SyntaxNode,
  contentTo: number,
  ctx: LowerContext,
  structureErrors: InkDiagnostic[],
): SyntaxNode {
  const statement = defineStatementLast(child);
  const limit = returnsNothing(child) ? statement.to : blockStatementLimit(statement);
  const line = lineTextSpan(child.from, limit ?? contentTo, ctx);
  if (!line) return child;
  const { errors, to, holdsStatement } = definitionStatementErrors(child, child, ctx, limit);
  if (errors.length === 0) {
    const last = skipSiblingThrough(child, to);
    ctx.unreadLines?.ignored.push({ from: child.from, to: last.to });
    if (holdsStatement && structureErrors.length === 0) reportIgnoredStatement(child, beforeSeparator(child, last), ctx);
    return last;
  }
  ctx.diagnostics?.push({
    report: report(diagnostics["unread-define-line"]),
    source: makeSource(line.from, line.to, ctx),
  });
  const last = skipSiblingThrough(child, line.to);
  ctx.unreadLines?.ignored.push({ from: child.from, to: last.to });
  return last;
}

export const fieldTextOf = (ctx: LowerContext): FieldText => ({
  read: (from, to) => ctx.read(from, to),
  lineOf: (pos) => ctx.lineNumber(pos),
});

const acceptedFieldReport = ({ mistake, keyFrom, key }: UnassignedField<SyntaxNode>, ctx: LowerContext): Reported =>
  report(diagnostics[mistake.kind === "split" ? "ignored-split-field" : "ignored-unassigned-field"], { key: ctx.read(keyFrom, key.to).trim() });

function unassignedFieldReport(field: UnassignedField<SyntaxNode>, mayHoldList: boolean, form: FieldForm, ctx: LowerContext): Reported {
  const { mistake } = field;
  if (mistake.kind === "colon" && form !== "block") return report(fieldDiagnostics["colon-in-field"]);
  const key = ctx.read(field.keyFrom, field.key.to).trim();
  const opener = mistake.kind === "split" ? mistake.opener : null;
  if (form === "block" && opener !== "{") return report(diagnostics["unset-block-field"], { key });
  if (opener && !(form === "value" && opener === "{")) {
    return form === "unknown"
      ? report(diagnostics["split-unknown-field"], { opener })
      : report(diagnostics["split-field"], { opener, field: opener === "=" ? `${key} = …` : `${key} { … }` });
  }
  const maybeEntries = mayHoldList && mistake.kind === "unassigned" && mistake.valueIsName;
  if (form === "unknown") {
    return report(diagnostics[maybeEntries ? "unassigned-unknown-field-or-entries" : "unassigned-unknown-field"], { key });
  }
  return report(diagnostics[maybeEntries ? "unassigned-field-or-entries" : "unassigned-field"], { key });
}

function reportUnassignedField(
  field: UnassignedField<SyntaxNode>,
  problem: Reported,
  form: FieldForm,
  ctx: LowerContext,
): void {
  const { mistake, keyFrom, key, last } = field;
  const written = lineTextSpan(keyFrom, mistake.kind === "split" ? key.to : last.to, ctx) ?? key;
  const { from, to } = mistake.kind === "colon" && form !== "block" ? mistake.colon : written;
  ctx.diagnostics?.push({ report: problem, source: makeSource(from, to, ctx) });
}

export function reportUnassignedBodyField(
  start: SyntaxNode,
  field: UnassignedField<SyntaxNode>,
  ctx: LowerContext,
  structureErrors: InkDiagnostic[],
  config: boolean,
  form: FieldForm = "either",
): void {
  ctx.unreadLines?.keys.push(field.key.from);
  const { mistake } = field;
  if (config || (mistake.kind === "split" && mistake.opener === "=")) {
    reportUnassignedField(field, unassignedFieldReport(field, false, form, ctx), form, ctx);
    return;
  }
  const { read } = fieldTextOf(ctx);
  const { errors } = luauStatementErrors(start, field.keyFrom, read, field.last.to, ctx.documentText, ctx.luauCache);
  if (errors.length > 0) reportUnassignedField(field, unassignedFieldReport(field, false, form, ctx), form, ctx);
  else if (structureErrors.length === 0) reportUnassignedField(field, acceptedFieldReport(field, ctx), form, ctx);
}

export function reportUnassignedBlockField(
  field: UnassignedField<SyntaxNode>,
  ctx: LowerContext,
  form: FieldForm = "either",
  mayHoldList = true,
): void {
  ctx.unreadLines?.keys.push(field.key.from);
  reportUnassignedField(field, unassignedFieldReport(field, mayHoldList, form, ctx), form, ctx);
}

function reportIgnoredStatement(start: SyntaxNode, last: SyntaxNode, ctx: LowerContext): void {
  const line = lineTextSpan(start.from, last.to, ctx);
  if (!line) return;
  ctx.diagnostics?.push({
    report: ignoredStatement(start, ctx),
    source: makeSource(line.from, line.to, ctx),
  });
}

function fieldAfter(node: SyntaxNode): number {
  let next = node.nextSibling;
  while (next && !isDefineMember(next) && !VALUE_ENDS.has(next.name)) next = next.nextSibling;
  return next ? next.from : Infinity;
}

function errorsWithin(errors: LuauStatementError[], nextField: number): LuauStatementError[] {
  const own = errors.filter((error) => error.from <= nextField);
  if (own.length > 0 || errors.length === 0) return own;
  return [errors.reduce((first, error) => (error.from < first.from ? error : first))];
}

export function reportCompoundAssignment(propNode: SyntaxNode, operator: SyntaxNode, ctx: LowerContext): void {
  const key = writtenKeyNode(propNode);
  ctx.diagnostics?.push({
    report: report(diagnostics["compound-field-assignment"], { key: key ? ctx.read(key.from, key.to).trim() : "key" }),
    source: makeSource(operator.from, operator.to, ctx),
  });
}

export const propertyEnd = (propNode: SyntaxNodeLike, { consumed }: { consumed: readonly SyntaxNodeLike[] }): number =>
  Math.max(propNode.to, consumed[consumed.length - 1]?.to ?? propNode.to);

export function reportDefineProperty(
  propNode: SyntaxNode,
  ctx: LowerContext,
  structureErrors: InkDiagnostic[],
  valuesOf: () => PropertyValues,
  reported: SourceMetadata[] = [],
): number | null {
  if (!readsDefineProperty(propNode)) return null;
  const { opNode, consumed, reading: whole } = valuesOf();
  const last = consumed[consumed.length - 1];
  if (!last || (!findAssignmentValueNode(opNode ?? null) && last.to <= propNode.to)) return null;
  const value = whole ?? readExpressionAst(consumed, ctx);
  if (value && value.source.errors.length === 0) return null;
  const end = propertyEnd(propNode, { consumed });
  const colon = getDescendent("LuauStructInvalidColon", propNode);
  const annotation = propertyAnnotation(propNode);
  const isRewritten = !!colon || !!annotation;
  const asAssignment = (text: string, from: number) => {
    if (annotation) return withBlankSpan(text, annotation.from - from, annotation.to - from);
    return colon && colon.from >= from && colon.from < from + text.length
      ? text.slice(0, colon.from - from) + "=" + text.slice(colon.from - from + 1)
      : text;
  };
  const read = (from: number, to: number) => asAssignment(ctx.read(from, to), from);
  const documentText = isRewritten
    ? () => asAssignment(ctx.documentText?.() ?? ctx.read(0, end), 0)
    : ctx.documentText;
  const unnamed = opNode && !startsLuauStatement(propNode) ? opNode : null;
  const reading = luauStatementErrors(
    propNode,
    unnamed?.from ?? propNode.from,
    read,
    end,
    documentText,
    isRewritten ? undefined : ctx.luauCache,
    unnamed ? { targetName: "_" } : {},
  );
  const errors = errorsWithin(reading.errors, fieldAfter(last.from >= propNode.to ? last : propNode));
  if (errors.length === 0 && value) return null;
  reportStatementErrors(
    propNode,
    last.from >= propNode.to ? last : propNode,
    errors,
    ctx,
    structureErrors,
    reported,
  );
  return end;
}

function sameRange(
  a:
    | {
        startLineNumber: number;
        endLineNumber: number;
        startCharacterNumber: number;
        endCharacterNumber: number;
      }
    | null
    | undefined,
  b: {
    startLineNumber: number;
    endLineNumber: number;
    startCharacterNumber: number;
    endCharacterNumber: number;
  },
): boolean {
  return (
    !!a &&
    a.startLineNumber === b.startLineNumber &&
    a.endLineNumber === b.endLineNumber &&
    a.startCharacterNumber === b.startCharacterNumber &&
    a.endCharacterNumber === b.endCharacterNumber
  );
}

function reportStatementErrors(
  start: SyntaxNode,
  last: SyntaxNode,
  errors: LuauStatementError[],
  ctx: LowerContext,
  structureErrors: InkDiagnostic[],
  reported: SourceMetadata[] = [],
): void {
  const read = (from: number, to: number) => ctx.read(from, to);
  const dotErrorsAt = new Set<number>();
  let dotAtEnd = false;
  const dots = danglingDots(start, last);
  if (dots.length > 0) {
    let root = start;
    while (root.parent) root = root.parent;
    const documentText = ctx.documentText?.() ?? ctx.read(0, root.to);
    for (const dot of dots) {
      const after = nextLuauToken(dot.to, documentText, documentText.length, ctx.luauCache);
      if (checkerReadsOnTo(dot, after?.from, read)) continue;
      if (after) dotErrorsAt.add(after.from);
      else dotAtEnd = true;
    }
  }
  const dotError = (error: LuauStatementError) =>
    // value-level: the message of an error Luau's reading returned.
    error.message.startsWith("Expected identifier, got ") &&
    (dotErrorsAt.has(error.from) || (dotAtEnd && error.message === "Expected identifier, got <eof>"));
  for (const error of errors) {
    if (dotError(error)) continue;
    const source = makeSource(error.from, error.to, ctx);
    reported.push(source);
    if (structureErrors.some((reported) => sameRange(reported.source, source))) continue;
    const shift = positionAt(error.from, ctx).line - ctx.lineNumber(error.from);
    let namesLine = false;
    const message = withMessageLines(error.message, (line) => {
      namesLine = true;
      return line - shift;
    });
    ctx.diagnostics?.push({
      report: error.report ?? reportUpstream(SYNTAX_ERROR_CODE, "error", message),
      source,
      ...(namesLine ? { messageLinesInChunk: true as const } : {}),
    });
  }
}

const readParenKey = (keyNode: SyntaxNode, ctx: LowerContext): string =>
  parenKeyText(keyNode, (from, to) => ctx.read(from, to));

function lowerDefineExpression(
  reading: ExpressionReading,
  node: SyntaxNode,
  ctx: LowerContext,
): Expression | null {
  if (!readsLineVarargs(node, (from, to) => ctx.read(from, to), ctx.builtinTypeNames)) {
    reportStartupVarargs(defineKeywordAround(node, (from, to) => ctx.read(from, to)), [reading.expr], ctx);
  }
  const value = lowerExpression(reading.expr, reading.source, ctx);
  if (value) placeRefusedValue(value, reading.expr.location, reading.source.errors, ctx);
  return value;
}

type ExpressionReading = NonNullable<ReturnType<typeof readExpressionAst<SyntaxNode>>>;

function namedReading(reading: ExpressionReading, debugname: string): ExpressionReading {
  const { expr } = reading;
  if (!(expr instanceof AstExprFunction)) return reading;
  const prototype = Object.getPrototypeOf(expr) as object;
  return { ...reading, expr: Object.assign(Object.create(prototype) as AstExprFunction, expr, { debugname }) };
}

function readBracketKey(indexNode: SyntaxNode, ctx: LowerContext): DefineKey | null {
  const key = readExpressionAst(containerValueNodes(indexNode), ctx);
  if (key) reportReadingErrors(key.source.errors, indexNode, ctx, "string");
  const constant = constantBracketKey(key?.expr, ctx);
  if (constant) return constant;
  if (!key) return null;
  const keyExpr = lowerDefineExpression(key, indexNode, ctx);
  if (!keyExpr) return null;
  stampDebugMetadata([keyExpr], indexNode.from, indexNode.to, ctx);
  const numberKey = staticNumberKey(key.expr);
  return numberKey === null ? { name: "", keyExpr } : { name: String(numberKey), keyExpr, numberKey };
}

function reportUnreadValueErrors(propNode: SyntaxNode, ctx: LowerContext): void {
  const { consumed } = propertyValueNodes(propNode, ctx);
  const reading = consumed.length > 0 ? readExpressionAst(consumed, ctx) : null;
  if (!reading) return;
  reportReadingErrors(reading.source.errors, consumed[0]!, ctx, "string");
}

function readBlockProperty(
  propNode: SyntaxNode,
  assignment: SyntaxNode,
  ctx: LowerContext,
  structureErrors: InkDiagnostic[],
): DefineProperty | null {
  const keyNode = propertyKeyNode(propNode);
  const content = findChildByName(assignment, "LuauDefineBlockAssignment_content");
  const block = content ? findChildByName(content, "LuauDefineBlock") : null;
  if (!keyNode || !block) return null;
  const key: DefineKey | null =
    keyNode.name === "LuauDefineParenKey"
      ? { name: readParenKey(keyNode, ctx) }
      : keyNode.name === "LuauTableIndexDeclaration"
        ? readBracketKey(keyNode, ctx)
        : { name: ctx.read(keyNode.from, keyNode.to) };
  if (!key) return null;
  const expr = lowerDefineBlock(block, ctx, structureErrors);
  stampDebugMetadata([expr], block.from, block.to, ctx);
  return {
    name: key.name,
    ...(key.nameBytes ? { nameBytes: key.nameBytes } : {}),
    ...(key.keyExpr ? { key: key.keyExpr, numberKey: key.numberKey } : {}),
    expr,
    ...modifiersOf(propNode, ctx),
    node: propNode,
    value: null,
  };
}

function lowerDefineBlock(block: SyntaxNode, ctx: LowerContext, structureErrors: InkDiagnostic[]): ObjectExpression {
  reportUnclosedBlock(block, ctx);
  const content = findChildByName(block, "LuauDefineBlock_content");
  const entries: ObjectExpressionEntry[] = [];
  let index = 1;
  let spreadsLast = false;
  let openLine: number | null = null;
  const startEntry = (node: SyntaxNode) => {
    if (openLine !== null && openLine === ctx.lineNumber(node.from)) reportUnseparated(node, ctx);
  };
  const skipThrough = (first: SyntaxNode, end: number): SyntaxNode => {
    let last = first;
    while (last.nextSibling && last.nextSibling.from < end) last = last.nextSibling;
    return last;
  };
  let child = content?.firstChild ?? null;
  while (child) {
    if (BLOCK_SEPARATORS.has(child.name)) {
      openLine = null;
    } else if (child.name === OPEN_MARK) {
      startEntry(child);
      child = reportAfterOpenMark(child, ctx);
      openLine = fieldEndLine(child, ctx);
    } else if (child.name === "LuauPropertyDefinition") {
      startEntry(child);
      if (reportUnvaluedProperty(child, ctx)) {
        openLine = fieldEndLine(child, ctx);
        child = child.nextSibling;
        continue;
      }
      const valuesOf = propertyValuesOf(child, ctx);
      const compound = compoundOperator(child, (from, to) => ctx.read(from, to));
      if (compound) {
        reportCompoundAssignment(child, compound, ctx);
        child = skipThrough(child, propertyEnd(child, valuesOf()));
        openLine = fieldEndLine(child, ctx);
        child = child.nextSibling;
        continue;
      }
      const errors: SourceMetadata[] = [];
      const readEnd = reportDefineProperty(child, ctx, [], valuesOf, errors);
      const prop = readPropertyDefinition(child, ctx, readEnd !== null, valuesOf, structureErrors, errors);
      if (prop) {
        entries.push(
          new ObjectExpressionEntry(
            prop.numberKey ?? prop.key ?? (prop.nameBytes ? nameExpression(prop.name, prop.nameBytes) : prop.name),
            asOneValue(prop.expr),
          ),
        );
        spreadsLast = false;
      }
      const end = prop
        ? prop.value
          ? rangeOf(prop.value.expr.location, ctx).to
          : child.to
        : readEnd;
      if (end !== null) child = skipThrough(child, end);
      openLine = fieldEndLine(child, ctx);
    } else if (child.name === "LuauDefineBlock") {
      startEntry(child);
      entries.push(new ObjectExpressionEntry(index++, lowerDefineBlock(child, ctx, structureErrors)));
      spreadsLast = true;
      openLine = ctx.lineNumber(child.to);
    } else if (!isTrivia(child)) {
      const unassigned = blockFieldWithoutAssignment(child, fieldTextOf(ctx), false);
      if (!unassigned && isBlockStatement(child)) {
        child = isDefineStatementStart(child, (pos) => ctx.lineNumber(pos))
          ? reportDefineStatement(child, ctx, structureErrors)
          : reportUnreadLine(child, content!.to, ctx, structureErrors);
        openLine = null;
        child = child.nextSibling;
        continue;
      }
      startEntry(child);
      if (unassigned) {
        reportUnassignedBlockField(unassigned, ctx);
        openLine = ctx.lineNumber(unassigned.last.to);
        child = unassigned.last.nextSibling;
        continue;
      }
      const reading = readExpressionAst(blockItemCandidates(child), ctx);
      if (reading) {
        reportReadingErrors(reading.source.errors, child, ctx, "expression");
        const value = lowerDefineExpression(reading, child, ctx);
        if (value) {
          entries.push(new ObjectExpressionEntry(index++, value));
          spreadsLast = true;
        }
        const { to } = rangeOf(reading.expr.location, ctx);
        child = skipThrough(child, to);
        openLine = ctx.lineNumber(to);
      } else {
        openLine = ctx.lineNumber(child.to);
      }
    }
    child = child.nextSibling;
  }
  return new ObjectExpression(entries, spreadsLast);
}

export interface PropertyKeyAndValue {
  key: DefineKey;
  writtenName: string;
  values: PropertyValues;
  reading: ReturnType<typeof readExpressionAst<SyntaxNode>>;
}

export function readPropertyKeyAndValue(
  propNode: SyntaxNode,
  ctx: LowerContext,
  reported: boolean,
  valuesOf: () => PropertyValues,
): PropertyKeyAndValue | null {
  const own = findChildByName(propNode, "LuauPropertyDefinition_content");
  const parenAssignment = own ? findChildByName(own, "LuauDefineParenKeyAssignment") : null;
  const bracketAssignment = own ? findChildByName(own, "LuauBracketKeyAssignment") : null;
  let key: DefineKey | null;
  let writtenName = "";
  if (parenAssignment) {
    const keyNode = propertyKeyNode(propNode);
    if (!keyNode) return null;
    key = { name: readParenKey(keyNode, ctx) };
  } else if (bracketAssignment) {
    const indexNode = getDescendent("LuauTableIndexDeclaration", bracketAssignment);
    key = indexNode ? readBracketKey(indexNode, ctx) : null;
    if (!key) {
      if (!reported) reportUnreadValueErrors(propNode, ctx);
      return null;
    }
  } else {
    const nameNode = propertyNameNode(propNode);
    if (!nameNode) {
      if (!reported) reportUnreadValueErrors(propNode, ctx);
      return null;
    }
    writtenName = ctx.read(nameNode.from, nameNode.to);
    key = { name: writtenName };
  }
  const values = valuesOf();
  const { opNode, consumed } = values;
  const reading = values.reading ?? readExpressionAst(consumed, ctx);
  if (reading && !reported) reportReadingErrors(reading.source.errors, consumed[0]!, ctx, "string");
  if (
    opNode &&
    !reported &&
    consumed.every(isTrivia) &&
    (!reading || reading.source.errors.length > 0)
  ) {
    validateAssignmentValue(opNode, ctx);
  }
  return { key, writtenName, values, reading };
}

function coverReportedErrors(
  value: Expression,
  { from, to }: { from: number; to: number },
  reported: readonly SourceMetadata[],
  ctx: LowerContext,
): void {
  const range = buildDebugMetadata(from, to, ctx);
  const own = reported.filter((source) => !startsBefore(source, range));
  if (own.length === 0) return;
  for (const source of own) {
    if (endsAfter(source, range)) {
      range.endLineNumber = source.endLineNumber;
      range.endCharacterNumber = source.endCharacterNumber;
    }
  }
  placeWhole(value, range);
}

const startsBefore = (a: SourceMetadata, b: SourceMetadata): boolean =>
  a.startLineNumber < b.startLineNumber ||
  (a.startLineNumber === b.startLineNumber && a.startCharacterNumber < b.startCharacterNumber);

const endsAfter = (a: SourceMetadata, b: SourceMetadata): boolean =>
  a.endLineNumber > b.endLineNumber ||
  (a.endLineNumber === b.endLineNumber && a.endCharacterNumber > b.endCharacterNumber);

export function readPropertyDefinition(
  propNode: SyntaxNode,
  ctx: LowerContext,
  reported: boolean,
  valuesOf: () => PropertyValues,
  structureErrors: InkDiagnostic[] = [],
  errors: readonly SourceMetadata[] = [],
): DefineProperty | null {
  const own = findChildByName(propNode, "LuauPropertyDefinition_content");
  const blockAssignment = own ? findChildByName(own, "LuauDefineBlockAssignment") : null;
  if (blockAssignment) return readBlockProperty(propNode, blockAssignment, ctx, structureErrors);
  const parts = readPropertyKeyAndValue(propNode, ctx, reported, valuesOf);
  if (!parts) return null;
  const { name, nameBytes, keyExpr, numberKey } = parts.key;
  const { opNode, consumed } = parts.values;
  const reading = parts.reading;
  const expr = reading ? lowerDefineExpression(namedReading(reading, parts.writtenName), propNode, ctx) : null;
  if (!expr || !reading) return null;
  coverReportedErrors(expr, rangeOf(reading.expr.location, ctx), errors, ctx);
  const value: DefineValue = {
    expr: reading.expr,
    source: reading.source,
    isLuau: reading.source.errors.length === 0,
    nodes: consumed.filter((n) => !ASSIGNMENT_RHS_SKIP.has(n.name) && !n.name.endsWith("Comment")),
  };
  const valueNode = findAssignmentValueNode(opNode ?? null);
  if (valueNode && opNode) {
    stampDebugMetadata([expr], valueNode.from, opNode.to, ctx);
  }
  const { scope, access } = modifiersOf(propNode, ctx);
  return {
    name,
    ...(nameBytes ? { nameBytes } : {}),
    ...(keyExpr ? { key: keyExpr, numberKey } : {}),
    expr,
    scope,
    access,
    node: propNode,
    value,
  };
}
