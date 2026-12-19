import { type SyntaxNode } from "@lezer/common";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { ErrorType } from "../../../runtime/Error";
import { lookupStdLibConstant } from "../../../runtime/StdLib";
import { setStructField } from "../../../runtime/StructDefinition";
import type { CompiledBlock, InkDiagnostic } from "../types";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import {
  type AstExpr,
  AstExprBinary,
  AstExprConstantBool,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprGlobal,
  AstExprGroup,
  AstExprIndexName,
  AstExprSparkdownInterpString,
  AstExprTable,
  AstExprUnary,
  BinaryOp,
  QuoteStyle,
  TableItemKind,
  UnaryOp,
} from "../../typecheck/Ast";
import { containerValueNodes, lowerExpression, lowerNamePath, type PathName, pathNames } from "../expression/lowerExpression";
import {
  BLOCK_SEPARATORS,
  ConfigVariable,
  VALUE_ENDS,
  constantBracketKey,
  fieldEndLine,
  modifiersOf,
  propertyValueNodes,
  propertyValuesOf,
  reportUnclosedBlock,
  reportUnseparated,
} from "../define/defineScalars";
import type { LuauSyntaxError } from "../../typecheck/readLuauAst";
import type { VariableLookup } from "../../syntax/contextEntries";
import { isDefineMethodCall, isDefineStatementStart } from "../../syntax/defineSyntax";
import {
  type ConfigDefineKind,
  defineHeader,
  defineBody,
  defineMemberContent,
  parenKeyText,
  propertyKeyNode,
} from "../../syntax/defineSyntax";
import { processLuauEscapes, stringLiteralValue, stripQuotes } from "../../syntax/literals";
import { findChildByName } from "../display/alternators";
import { findOwnDeclarationName } from "../../syntax/luauTreeHelpers";
import { offsetAt, rangeOf, readExpressionAst, readPlainValueAst } from "../luau/luauAst";
import { Position } from "../../typecheck/Location";
import { withMessageLines } from "../../diagnostics/compilerDiagnostics";
import { capitalizedArticle, isTrivia, lineTextSpan, makeSource, validateDefineStructure } from "../validation/validateDefineStructure";
import { reportReadingErrors } from "../expression/lowerFunction";
import { UNREAD_TOKENS } from "../../syntax/ruleNames";
import {
  type PropertyKeyAndValue,
  readPropertyDefinition,
  readPropertyKeyAndValue,
  reportDefineProperty,
  reportDefineStatement,
} from "../define/defineMethods";
import {
  type HeaderEntry,
  KEYFRAMES_KEY,
  keyframesFromPositionKeys,
  newSource,
  type SourceSpan,
  type StructSource,
} from "../define/structSource";
import { lowerStructDeclaration } from "./lowerConfigDeclaration";
import {
  MORPH_LITERAL_KEYS,
  MORPH_LITERAL_LIST_KEYS,
  settleMorphPoseStates,
  type MorphIssue,
} from "../../syntax/morphPoseStates";

export type ConfigValue =
  | { kind: "scalar"; expr: AstExpr; span: SourceSpan; reported: boolean }
  | { kind: "table"; form: "block" | "table"; fields: ConfigField[]; span: SourceSpan; open: number; close: number };

export type ConfigField =
  | { kind: "field"; key: string; keySpan: SourceSpan; line: SourceSpan; value: ConfigValue }
  | { kind: "item"; line: SourceSpan; value: ConfigValue }
  | { kind: "pending"; key: string; keySpan: SourceSpan; line: SourceSpan };

export interface ConfigDefineReport {
  diagnostics: InkDiagnostic[];
  lowerings: { at: number; run: (ctx: LowerContext, dropped: Set<ConfigField>) => void }[];
}

export interface ConfigEvaluation {
  body: Record<string, unknown>;
  sources: WeakMap<object, StructSource>;
  issues: MorphIssue[];
  variables: string[];
}

export interface ConfigDefineBody extends ConfigEvaluation {
  fields: ConfigField[];
  content: SourceSpan | null;
  report: ConfigDefineReport | null;
}

interface Evaluated {
  value: Record<string, unknown> | unknown[];
  headers: HeaderEntry[];
  hasArrayItems: boolean;
  loose: { key: string; span: SourceSpan }[];
}

type ScalarReading = "typed" | "style" | "literal";

const STORED_MODIFIERS: ReadonlySet<string> = new Set(["store", "read", "write"]);

const storedFieldError = (kind: ConfigDefineKind, modifier: string): string =>
  `${capitalizedArticle(kind)} ${kind} has no stored properties, so its fields cannot be marked \`${modifier}\`.`;

const NOT_A_FIELD = "Expected a field here: `key = value`, `key { … }` or `(key) { … }`.";

const COMPUTED_KEY = "A key here is read as written, so a computed `[…]` key cannot be read.";

const methodError = (kind: ConfigDefineKind, name: string): string =>
  `${capitalizedArticle(kind)} ${kind} has no methods, so \`${name}\` cannot be declared in it.`;

export function lowerConfigDefine(
  nodeRef: SparkdownSyntaxNodeRef,
  kind: ConfigDefineKind,
  ctx: LowerContext,
  reading: { fields: ConfigField[]; report: ConfigDefineReport },
): CompiledBlock {
  const dropped = replayReport(reading.report, ctx);
  const diagnostics: InkDiagnostic[] = [];
  const { body, sources } = evaluateConfigDefine(reading.fields, kind, ctx, { variables: true, diagnostics, dropped });
  const header = defineHeader(nodeRef.node);
  const nameNode = header ? getDescendent("LuauDefineName", header) : null;
  const name = nameNode ? ctx.read(nameNode.from, nameNode.to).trim() : "";
  if (!nameNode || !name) return {};
  const parentNode = header ? getDescendent("LuauDefineParentName", header) : null;
  const parent = parentNode ? ctx.read(parentNode.from, parentNode.to).trim() : "";
  return lowerStructDeclaration({
    type: kind,
    name,
    parent,
    body,
    sources,
    nameNode,
    ctx,
    diagnostics,
  });
}

interface ReportedProperty {
  readEnd: number | null;
  reported: boolean;
  parts: PropertyKeyAndValue | null;
  deferredTo?: number | null;
}

interface ConfigBodyReports<N extends SyntaxNodeLike> {
  at(message: string, from: number, to: number): void;
  unseparated(node: N): void;
  unclosed(block: N): void;
  reading(errors: readonly LuauSyntaxError[], node: N): void;
  statement(node: N): N;
  property(node: N): ReportedProperty;
  lower(run: (ctx: LowerContext, dropped: Set<ConfigField>) => void): void;
}

const isComputedKey = (index: SyntaxNode, silent: LowerContext): boolean => {
  const probe = readExpressionAst(containerValueNodes(index), silent);
  return !!probe && !constantBracketKey(probe.expr, silent);
};

const recordingReports = (ctx: LowerContext, structureErrors: InkDiagnostic[], report: ConfigDefineReport): ConfigBodyReports<SyntaxNode> => ({
  at: (message, from, to) => {
    ctx.diagnostics?.push({ message, severity: ErrorType.Error, source: makeSource(from, to, ctx) });
  },
  unseparated: (node) => reportUnseparated(node, ctx),
  unclosed: (block) => reportUnclosedBlock(block, ctx),
  reading: (errors, node) => reportReadingErrors(errors, node, ctx, "expression"),
  statement: (node) => reportDefineStatement(node, ctx, structureErrors, node.name === "LuauMethodDefinition"),
  property: (node) => {
    const valuesOf = propertyValuesOf(node, ctx);
    const readEnd = reportDefineProperty(node, ctx, structureErrors, valuesOf);
    const reported = readEnd !== null;
    const content = findChildByName(node, "LuauPropertyDefinition_content");
    const bracket = content ? findChildByName(content, "LuauBracketKeyAssignment") : null;
    const index = bracket ? getDescendent("LuauTableIndexDeclaration", bracket) : null;
    const silent = { ...ctx, diagnostics: undefined };
    if (index && isComputedKey(index, silent)) {
      report.lowerings.push({
        at: report.diagnostics.length,
        run: (lowering) => {
          const prop = readPropertyDefinition(node, lowering, reported, propertyValuesOf(node, lowering));
          if (prop?.key) lowering.diagnostics?.push({ message: COMPUTED_KEY, severity: ErrorType.Error, source: makeSource(index.from, index.to, lowering) });
        },
      });
      const { consumed, reading: whole } = propertyValueNodes(node, silent);
      const reading = whole ?? readExpressionAst(consumed, silent);
      return { readEnd, reported, parts: null, deferredTo: reading ? rangeOf(reading.expr.location, ctx).to : readEnd };
    }
    return { readEnd, reported, parts: readPropertyKeyAndValue(node, ctx, reported, valuesOf) };
  },
  lower: (run) => {
    report.lowerings.push({ at: report.diagnostics.length, run });
  },
});

function emptyBodySpan(define: SyntaxNodeLike): SourceSpan | null {
  const body = defineBody(define);
  const begin = body ? findChildByName(body, "LuauDefineBody_begin") : null;
  const end = body ? findChildByName(body, "LuauDefineBody_end") : null;
  if (!body || !begin) return null;
  return { from: begin.to, to: end && end.to > end.from ? end.from : body.to };
}

export function readConfigDefineBody(define: SyntaxNode, kind: ConfigDefineKind, ctx: LowerContext): ConfigDefineBody & { report: ConfigDefineReport } {
  const diagnostics: InkDiagnostic[] = [];
  const recording: LowerContext = { ...ctx, diagnostics };
  const structureErrors = validateDefineStructure(define, recording);
  diagnostics.push(...structureErrors);
  const report: ConfigDefineReport = { diagnostics, lowerings: [] };
  const reader: ConfigBodyReaderState<SyntaxNode> = {
    kind,
    ctx: recording,
    reports: recordingReports(recording, structureErrors, report),
  };
  return { ...readBody(define, kind, ctx, reader), report };
}

export function readConfigDefineFields<N extends SyntaxNodeLike>(define: N, kind: ConfigDefineKind, ctx: LowerContext): ConfigDefineBody {
  return { ...readBody(define, kind, ctx, { kind, ctx, reports: null }), report: null };
}

function readBody<N extends SyntaxNodeLike>(define: N, kind: ConfigDefineKind, ctx: LowerContext, reader: ConfigBodyReaderState<N>) {
  const contentNode = defineMemberContent(define);
  const fields = readConfigMembers(reader, contentNode, true);
  return {
    ...evaluateConfigDefine(fields, kind, ctx),
    fields,
    content: contentNode ? { from: contentNode.from, to: contentNode.to } : emptyBodySpan(define),
  };
}

export function evaluateConfigDefine(
  fields: ConfigField[],
  kind: ConfigDefineKind,
  ctx: LowerContext,
  { variables = false, lookup, diagnostics, dropped }: { variables?: boolean; lookup?: VariableLookup; diagnostics?: InkDiagnostic[]; dropped?: ReadonlySet<ConfigField> } = {},
): ConfigEvaluation {
  const sources = new WeakMap<object, StructSource>();
  const named: string[] = [];
  const defaults = ctx.config?.builtinDefault?.(kind);
  const evaluated = evaluate(
    fields,
    {
      options: { ...scalarOptions(kind), variables, lookup, named, dropped },
      ctx,
      diagnostics,
      sources,
    },
    "",
    defaults,
  );
  const body = Array.isArray(evaluated.value) ? { ...evaluated.value } : evaluated.value;
  if (body !== evaluated.value) sources.set(body, newSource());
  const issues = kind === "morph" ? settleMorphPoseStates(body, sources) : [];
  return { body, sources, issues, variables: named };
}

function replayReport(report: ConfigDefineReport, ctx: LowerContext): Set<ConfigField> {
  const dropped = new Set<ConfigField>();
  const { diagnostics, lowerings } = report;
  let next = 0;
  for (let at = 0; at <= diagnostics.length; at++) {
    while (lowerings[next]?.at === at) lowerings[next++]!.run(ctx, dropped);
    const diagnostic = diagnostics[at];
    if (diagnostic) ctx.diagnostics?.push(placed(diagnostic, ctx));
  }
  return dropped;
}

function placed(diagnostic: InkDiagnostic, ctx: LowerContext): InkDiagnostic {
  const source = diagnostic.source;
  if (!source) return diagnostic;
  const from = offsetAt(new Position(source.startLineNumber - 1, source.startCharacterNumber - 1), ctx);
  const to = offsetAt(new Position(source.endLineNumber - 1, source.endCharacterNumber - 1), ctx);
  const at = makeSource(from, to, ctx);
  if (!diagnostic.messageLinesInChunk) return { ...diagnostic, source: at };
  const shift = source.startLineNumber - at.startLineNumber;
  return { ...diagnostic, source: at, message: withMessageLines(diagnostic.message, (line) => line - shift) };
}

interface ScalarOptions {
  reading: ScalarReading;
  literalKeys?: ReadonlySet<string>;
  literalListKeys?: ReadonlySet<string>;
  variables?: boolean;
  lookup?: VariableLookup;
  named?: string[];
  dropped?: ReadonlySet<ConfigField>;
}

function scalarOptions(kind: ConfigDefineKind): ScalarOptions {
  if (kind === "style") return { reading: "style" };
  if (kind === "morph") {
    return { reading: "typed", literalKeys: MORPH_LITERAL_KEYS, literalListKeys: MORPH_LITERAL_LIST_KEYS };
  }
  return { reading: "typed" };
}

interface ConfigBodyReaderState<N extends SyntaxNodeLike> {
  readonly kind: ConfigDefineKind;
  readonly ctx: LowerContext;
  readonly reports: ConfigBodyReports<N> | null;
}

function skipSiblingThrough(first: SyntaxNodeLike, end: number): SyntaxNodeLike {
  let last = first;
  while (last.nextSibling && last.nextSibling.from < end) last = last.nextSibling;
  return last;
}

function namedFunctionOf(node: SyntaxNodeLike): SyntaxNodeLike | null {
  const declName = findOwnDeclarationName(node);
  return declName ? (getDescendent("LuauFunctionName", declName) ?? null) : null;
}

function reportDisallowedMethod<N extends SyntaxNodeLike>(
  reader: ConfigBodyReaderState<N>,
  nameNode: SyntaxNodeLike | null,
  node: SyntaxNodeLike,
): void {
  const at = nameNode ?? node;
  const name = nameNode ? reader.ctx.read(nameNode.from, nameNode.to) : "";
  reader.reports?.at(methodError(reader.kind, name || "this method"), at.from, at.to);
}

function readTopLevelExtraMember<N extends SyntaxNodeLike>(
  reader: ConfigBodyReaderState<N>,
  child: SyntaxNodeLike,
  contentTo: number,
): SyntaxNodeLike {
  const { ctx, reports } = reader;
  if (
    child.name === "LuauMethodDefinition" &&
    !isDefineMethodCall(child, (pos) => ctx.lineNumber(pos))
  ) {
    reportDisallowedMethod(reader, getDescendent("LuauFunctionName", child) ?? null, child);
    return child;
  }
  const fnName = child.name === "LuauFunctionDefinition" ? namedFunctionOf(child) : null;
  if (fnName) {
    reportDisallowedMethod(reader, fnName, child);
    return child;
  }
  if (
    reports &&
    (isDefineMethodCall(child, (pos) => ctx.lineNumber(pos)) ||
      isDefineStatementStart(child, (pos) => ctx.lineNumber(pos)) ||
      child.name === "LuauFunctionDefinition")
  ) {
    return reports.statement(child as N);
  }
  if (!UNREAD_TOKENS.has(child.name) && child.name !== "LuauStrayCloser") {
    const line = lineTextSpan(child.from, contentTo, ctx);
    if (line) {
      reports?.at(NOT_A_FIELD, line.from, line.to);
      return skipSiblingThrough(child, line.to);
    }
  }
  return child;
}

function readNestedListItem<N extends SyntaxNodeLike>(
  reader: ConfigBodyReaderState<N>,
  child: SyntaxNodeLike,
  fields: ConfigField[],
  openLine: number | null,
): { next: SyntaxNodeLike | null; openLine: number | null } {
  const { ctx, reports } = reader;
  let ruleBlock = child.name === "LuauAttribute" ? child.nextSibling : null;
  while (ruleBlock && isTrivia(ruleBlock)) ruleBlock = ruleBlock.nextSibling;
  if (ruleBlock?.name === "LuauDefineBlock") {
    reports?.at(NOT_A_FIELD, child.from, ruleBlock.to);
    return { next: ruleBlock.nextSibling, openLine: null };
  }
  if (openLine !== null && openLine === ctx.lineNumber(child.from)) {
    reports?.unseparated(child as N);
  }
  const candidates: SyntaxNodeLike[] = [];
  for (let next: SyntaxNodeLike | null = child; next; next = next.nextSibling) {
    if (
      VALUE_ENDS.has(next.name) ||
      next.name === "LuauPropertyDefinition" ||
      next.name === "Newline"
    ) {
      break;
    }
    candidates.push(next);
  }
  const reading = readPlainValueAst(candidates, ctx) ?? readExpressionAst(candidates, ctx);
  let last = child;
  if (reading) {
    reports?.reading(reading.source.errors, child as N);
    const span = rangeOf(reading.expr.location, ctx);
    fields.push({
      kind: "item",
      line: span,
      value: readConfigExpression(reader, reading.expr, reading.source.errors.length > 0),
    });
    last = skipSiblingThrough(child, span.to);
  }
  return { next: last.nextSibling, openLine: ctx.lineNumber(last.to) };
}

function readConfigMembers<N extends SyntaxNodeLike>(
  reader: ConfigBodyReaderState<N>,
  content: SyntaxNodeLike | null,
  top: boolean,
): ConfigField[] {
  const { ctx, reports } = reader;
  const fields: ConfigField[] = [];
  let openLine: number | null = null;
  let child: SyntaxNodeLike | null = content?.firstChild ?? null;
  while (child) {
    if (BLOCK_SEPARATORS.has(child.name)) {
      openLine = null;
    } else if (child.name === "LuauPropertyDefinition") {
      if (openLine !== null && openLine === ctx.lineNumber(child.from)) reports?.unseparated(child as N);
      const end = readConfigProperty(reader, child, fields);
      if (end !== null) child = skipSiblingThrough(child, end);
      openLine = fieldEndLine(child.from, Math.max(end ?? child.to, child.to), ctx);
    } else if (child.name === "LuauDefineBlock") {
      if (openLine !== null && openLine === ctx.lineNumber(child.from)) reports?.unseparated(child as N);
      const span = { from: child.from, to: child.to };
      fields.push({ kind: "item", line: span, value: readConfigBlock(reader, child) });
      openLine = ctx.lineNumber(child.to);
    } else if (top && !isTrivia(child)) {
      child = readTopLevelExtraMember(reader, child, content?.to ?? child.to);
      openLine = null;
    } else if (!top && !isTrivia(child)) {
      const step: { next: SyntaxNodeLike | null; openLine: number | null } =
        readNestedListItem(reader, child, fields, openLine);
      child = step.next;
      openLine = step.openLine;
      continue;
    }
    child = child.nextSibling;
  }
  return fields;
}

function readBlockAssignedProperty<N extends SyntaxNodeLike>(
  reader: ConfigBodyReaderState<N>,
  propNode: SyntaxNodeLike,
  blockAssignment: SyntaxNodeLike,
  fields: ConfigField[],
): number | null {
  const keyNode = propertyKeyNode(propNode);
  const assigned = findChildByName(blockAssignment, "LuauDefineBlockAssignment_content");
  const block = assigned ? findChildByName(assigned, "LuauDefineBlock") : null;
  const key = keyNode ? readConfigKeyText(reader.ctx, keyNode) : null;
  if (!keyNode || !block) return null;
  if (key === null) {
    if (keyNode.name === "LuauTableIndexDeclaration") {
      reader.reports?.at(COMPUTED_KEY, keyNode.from, keyNode.to);
    }
    return null;
  }
  fields.push({
    kind: "field",
    key,
    keySpan: { from: keyNode.from, to: keyNode.to },
    line: { from: keyNode.from, to: block.to },
    value: readConfigBlock(reader, block),
  });
  return propNode.to;
}

function readReportedScalarProperty<N extends SyntaxNodeLike>(
  reader: ConfigBodyReaderState<N>,
  propNode: SyntaxNodeLike,
  keySpan: SourceSpan,
  fields: ConfigField[],
): number | null {
  const reports = reader.reports!;
  const { readEnd, reported, parts, deferredTo } = reports.property(propNode as N);
  if (deferredTo !== undefined) return deferredTo;
  if (!parts) return readEnd;
  const reading = parts.reading;
  if (!reading) {
    fields.push({ kind: "pending", key: parts.key.name, keySpan, line: { from: keySpan.from, to: propNode.to } });
    return readEnd;
  }
  const readTo = rangeOf(reading.expr.location, reader.ctx).to;
  const field: ConfigField = {
    kind: "field",
    key: parts.key.name,
    keySpan,
    line: { from: keySpan.from, to: readTo },
    value: readConfigExpression(reader, reading.expr, reported || reading.source.errors.length > 0),
  };
  fields.push(field);
  reports.lower((lowering, dropped) => {
    if (!lowerExpression(reading.expr, reading.source, lowering)) dropped.add(field);
  });
  return readTo;
}

function readConfigProperty<N extends SyntaxNodeLike>(
  reader: ConfigBodyReaderState<N>,
  propNode: SyntaxNodeLike,
  fields: ConfigField[],
): number | null {
  const { ctx, reports } = reader;
  const { scope, access } = modifiersOf(propNode, ctx);
  const modifier = [scope, access].find((word) => STORED_MODIFIERS.has(word));
  if (modifier) {
    const begin = findChildByName(propNode, "LuauPropertyDefinition_begin");
    const word = begin ? (getDescendent(["LuauScopeModifier", "LuauAccessModifier"], begin) ?? null) : null;
    const at = word ?? propNode;
    reports?.at(storedFieldError(reader.kind, modifier), at.from, at.to);
    const { consumed } = propertyValueNodes(propNode, ctx);
    const last = consumed[consumed.length - 1];
    return last ? Math.max(last.to, propNode.to) : propNode.to;
  }
  const content = findChildByName(propNode, "LuauPropertyDefinition_content");
  const blockAssignment = content ? findChildByName(content, "LuauDefineBlockAssignment") : null;
  if (blockAssignment) {
    return readBlockAssignedProperty(reader, propNode, blockAssignment, fields);
  }
  const keyNode = scalarKeyNodeOf(propNode) ?? propNode;
  const keySpan = { from: keyNode.from, to: keyNode.to };
  if (reports) {
    return readReportedScalarProperty(reader, propNode, keySpan, fields);
  }
  const { consumed, reading: whole } = propertyValueNodes(propNode, ctx);
  const reading = consumed.length > 0 ? (whole ?? readExpressionAst(consumed, ctx)) : null;
  const end = reading ? rangeOf(reading.expr.location, ctx).to : propNode.to;
  const key = keyNode === propNode ? null : readConfigKeyText(ctx, keyNode);
  const expr = reading?.expr ?? null;
  if (key !== null && !expr) {
    fields.push({ kind: "pending", key, keySpan, line: { from: keySpan.from, to: Math.max(end, propNode.to) } });
  }
  if (key === null || !expr) return end;
  fields.push({
    kind: "field",
    key,
    keySpan,
    line: { from: keySpan.from, to: end },
    value: readConfigExpression(reader, expr, reading ? reading.source.errors.length > 0 : false),
  });
  return end;
}

function scalarKeyNodeOf(propNode: SyntaxNodeLike): SyntaxNodeLike | null {
  const paren = propertyKeyNode(propNode);
  if (paren) return paren;
  return (
    getDescendent(["LuauDefineKeywordKey", "LuauTableIndexDeclaration", "LuauVariableName"], propNode) ?? null
  );
}

function readConfigKeyText(ctx: LowerContext, keyNode: SyntaxNodeLike): string | null {
  if (keyNode.name === "LuauDefineParenKey") {
    return parenKeyText(keyNode, (from, to) => ctx.read(from, to));
  }
  if (keyNode.name === "LuauTableIndexDeclaration") {
    const key = readExpressionAst(containerValueNodes(keyNode), ctx);
    return constantBracketKey(key?.expr, ctx)?.name ?? null;
  }
  return ctx.read(keyNode.from, keyNode.to);
}

function readConfigBlock<N extends SyntaxNodeLike>(
  reader: ConfigBodyReaderState<N>,
  block: SyntaxNodeLike,
): ConfigValue {
  reader.reports?.unclosed(block as N);
  const content = findChildByName(block, "LuauDefineBlock_content");
  const begin = findChildByName(block, "LuauDefineBlock_begin");
  const end = findChildByName(block, "LuauDefineBlock_end");
  return {
    kind: "table",
    form: "block",
    fields: readConfigMembers(reader, content, false),
    span: { from: block.from, to: block.to },
    open: begin ? begin.to : block.from + 1,
    close: end && end.to > end.from ? end.from : block.to,
  };
}

function readConfigExpression<N extends SyntaxNodeLike>(
  reader: ConfigBodyReaderState<N>,
  expr: AstExpr,
  reported = false,
): ConfigValue {
  let inner = expr;
  while (inner instanceof AstExprGroup) inner = inner.expr;
  const span = rangeOf(inner.location, reader.ctx);
  if (!(inner instanceof AstExprTable)) return { kind: "scalar", expr: inner, span, reported };
  const fields: ConfigField[] = [];
  for (const item of inner.items) {
    const line = rangeOf(item.value.location, reader.ctx);
    if (item.kind === TableItemKind.List) {
      fields.push({ kind: "item", line, value: readConfigExpression(reader, item.value, reported) });
      continue;
    }
    const key = item.key ? readTableKey(reader.ctx, item.key) : null;
    if (key === null || !item.key) {
      if (item.key) {
        const keySpan = rangeOf(item.key.location, reader.ctx);
        reader.reports?.at(COMPUTED_KEY, keySpan.from, keySpan.to);
      }
      continue;
    }
    const keySpan = rangeOf(item.key.location, reader.ctx);
    fields.push({
      kind: "field",
      key,
      keySpan,
      line: { from: keySpan.from, to: line.to },
      value: readConfigExpression(reader, item.value, reported),
    });
  }
  const lastEnd = fields.reduce((end, field) => Math.max(end, field.line.to), span.from + 1);
  const closed = span.to - 1 >= lastEnd && reader.ctx.read(span.to - 1, span.to) === "}";
  return {
    kind: "table",
    form: "table",
    fields,
    span,
    open: span.from + 1,
    close: closed ? span.to - 1 : Number.MAX_SAFE_INTEGER,
  };
}

function readTableKey(ctx: LowerContext, key: AstExpr): string | null {
  if (key instanceof AstExprConstantString) return key.value;
  const text = scalarText(key, ctx);
  return typeof text === "string" ? text : null;
}

function scalarText(expr: AstExpr, ctx: LowerContext): string | null {
  const range = rangeOf(expr.location, ctx);
  const text = ctx.read(range.from, range.to);
  if (expr instanceof AstExprConstantString) {
    return expr.quoteStyle === QuoteStyle.QuotedRaw ? stringLiteralValue(text, true) : processLuauEscapes(stripQuotes(text));
  }
  if (expr instanceof AstExprSparkdownInterpString) return processLuauEscapes(stripQuotes(text));
  return null;
}

// value-level: an already-read string value, holding only a number
const NUMBER_TEXT = /^[-+]?(?:\d+(?:[.]\d*)?|[.]\d+)(?:[eE][-+]?\d+)?$/;

function typedText(text: string, reading: ScalarReading, fallback: unknown): string | number {
  if (reading !== "typed" || (fallback !== undefined && typeof fallback !== "number")) return text;
  // value-level: an already-read string value, holding only a number
  return NUMBER_TEXT.test(text) ? Number(text) : text;
}

function defaultAt(defaults: unknown, key: string): unknown {
  return typeof defaults === "object" && defaults !== null && !Array.isArray(defaults) ? (defaults as Record<string, unknown>)[key] : undefined;
}

function defaultItem(defaults: unknown): unknown {
  return Array.isArray(defaults) ? defaults[0] : undefined;
}

function readScalar(expr: AstExpr, reading: ScalarReading, ctx: LowerContext, fallback: unknown): unknown {
  const text = scalarText(expr, ctx);
  if (text !== null) return typedText(text, reading, fallback);
  const range = rangeOf(expr.location, ctx);
  const source = ctx.read(range.from, range.to).trim();
  if (reading === "literal") return source;
  if (expr instanceof AstExprConstantBool) return expr.value;
  if (expr instanceof AstExprConstantNumber && expr.malformed) return source;
  if (reading === "style") {
    if (isSignedNumberLiteral(expr)) return source;
  } else {
    const number = constantNumber(expr);
    if (number !== null) return number;
  }
  const path = pathNames(expr);
  if (path?.length === 2 && (reading === "style" || path[0]!.name !== MATH)) return { $type: path[0]!.name, $name: path[1]!.name };
  return undefined;
}

function isSignedNumberLiteral(expr: AstExpr): boolean {
  const literal = expr instanceof AstExprUnary && expr.op === UnaryOp.Minus ? expr.expr : expr;
  return literal instanceof AstExprConstantNumber && !literal.malformed;
}

const MATH = "math";

export const GLOBAL_NUMBERS: ReadonlyMap<string, number> = new Map([
  ["Infinity", Infinity],
  ["NaN", NaN],
]);

function mathConstant(name: string): number | null {
  const value = lookupStdLibConstant(`${MATH}.${name}`);
  return typeof value === "number" ? value : null;
}

export function constantNumber(expr: AstExpr): number | null {
  if (expr instanceof AstExprConstantNumber) return expr.malformed ? null : expr.value;
  if (expr instanceof AstExprGroup) return constantNumber(expr.expr);
  if (expr instanceof AstExprGlobal) return GLOBAL_NUMBERS.get(expr.name) ?? null;
  if (expr instanceof AstExprIndexName) {
    return expr.op === "." && expr.expr instanceof AstExprGlobal && expr.expr.name === MATH ? mathConstant(expr.index) : null;
  }
  if (expr instanceof AstExprUnary) {
    const operand = expr.op === UnaryOp.Minus ? constantNumber(expr.expr) : null;
    return operand === null ? null : -operand;
  }
  if (!(expr instanceof AstExprBinary)) return null;
  const left = constantNumber(expr.left);
  const right = left === null ? null : constantNumber(expr.right);
  if (left === null || right === null) return null;
  switch (expr.op) {
    case BinaryOp.Add:
      return left + right;
    case BinaryOp.Sub:
      return left - right;
    case BinaryOp.Mul:
      return left * right;
    case BinaryOp.Div:
      return left / right;
    case BinaryOp.FloorDiv:
      return Math.floor(left / right);
    case BinaryOp.Mod:
      return left - Math.floor(left / right) * right;
    case BinaryOp.Pow:
      return left ** right;
    default:
      return null;
  }
}

function variableLiteral(name: PathName[], reading: ScalarReading, options: ScalarOptions, fallback: unknown): unknown {
  const value = options.lookup?.(name[0]!.name);
  if (value === null || value === undefined) return undefined;
  return typeof value === "string" ? typedText(value, reading, fallback) : value;
}

function variableName(expr: AstExpr, reading: ScalarReading) {
  if (reading === "literal" || (reading === "typed" && constantNumber(expr) !== null)) return null;
  const path = pathNames(expr);
  return path?.length === 1 ? path : null;
}

// value-level: the already-read text of a keyframe key, naming its position
const KEYFRAME_POSITION = /^(?:from|to|[-+]?(?:\d*[.])?\d+%)$/;

function keyframeOffset(key: string): number | null {
  // value-level: the already-read text of a keyframe key, naming its position
  if (!KEYFRAME_POSITION.test(key)) return null;
  if (key === "from") return 0;
  if (key === "to") return 1;
  return Number(key.slice(0, -1)) / 100;
}

interface EvaluateConfigContext {
  options: ScalarOptions;
  ctx: LowerContext;
  diagnostics: InkDiagnostic[] | undefined;
  sources: WeakMap<object, StructSource>;
}

function reportUnreadableConfigValue(
  value: { expr: AstExpr; span: SourceSpan; reported: boolean },
  evalCtx: EvaluateConfigContext,
): void {
  if (value.reported) return;
  const message =
    (pathNames(value.expr)?.length ?? 0) > 2
      ? "Property cannot reference another property."
      : "Initial value must be a number, string, boolean, or reference";
  evalCtx.diagnostics?.push({
    message,
    severity: ErrorType.Error,
    source: makeSource(value.span.from, value.span.to, evalCtx.ctx),
  });
}

function evaluateScalarConfigValue(
  value: Extract<ConfigValue, { kind: "scalar" }>,
  reading: ScalarReading,
  fallback: unknown,
  evalCtx: EvaluateConfigContext,
): { ok: true; value: unknown } | { ok: false } {
  const { options, ctx } = evalCtx;
  const name = variableName(value.expr, reading);
  if (name) {
    options.named?.push(name[0]!.name);
    const known = options.variables
      ? new ConfigVariable(lowerNamePath(name, value.expr.location, ctx))
      : variableLiteral(name, reading, options, fallback);
    return known !== undefined ? { ok: true, value: known } : { ok: false };
  }
  const scalar = readScalar(value.expr, reading, ctx, fallback);
  if (scalar === undefined) {
    reportUnreadableConfigValue(value, evalCtx);
    return { ok: false };
  }
  return { ok: true, value: scalar };
}

function evaluateItemField(
  field: Extract<ConfigField, { kind: "item" }>,
  arr: unknown[],
  source: StructSource,
  literalItems: boolean,
  defaults: unknown,
  evalCtx: EvaluateConfigContext,
): void {
  if (field.value.kind === "table") {
    arr.push(evaluate(field.value.fields, evalCtx, "", defaultItem(defaults), field.line).value);
    source.items.push(field.line);
    source.itemValues.push(null);
    return;
  }
  const reading = literalItems ? "literal" : evalCtx.options.reading;
  const resolved = evaluateScalarConfigValue(field.value, reading, defaultItem(defaults), evalCtx);
  if (!resolved.ok) return;
  arr.push(resolved.value);
  source.items.push(field.line);
  source.itemValues.push(field.value.span);
}

function evaluateNamedField(
  field: Extract<ConfigField, { kind: "field" }>,
  state: {
    obj: Record<string, unknown>;
    headers: HeaderEntry[];
    loose: { key: string; span: SourceSpan }[];
    source: StructSource;
  },
  defaults: unknown,
  evalCtx: EvaluateConfigContext,
): void {
  const { key, keySpan, line } = field;
  const { obj, headers, loose, source } = state;
  if (field.value.kind === "table") {
    const sub = evaluate(field.value.fields, evalCtx, key, defaultAt(defaults, key), line);
    const keyed =
      key === KEYFRAMES_KEY
        ? keyframesFromPositionKeys(
            sub.headers,
            sub.hasArrayItems,
            sub.loose,
            sub.value,
            evalCtx.ctx,
            evalCtx.diagnostics,
            evalCtx.sources,
          )
        : null;
    setStructField(obj, key, keyed ?? sub.value);
    headers.push({ key, node: line, keyNode: keySpan, offset: keyframeOffset(key), value: obj[key] });
    source.keys.set(key, keySpan);
    source.lines.set(key, line);
    return;
  }
  const reading = evalCtx.options.literalKeys?.has(key) ? "literal" : evalCtx.options.reading;
  const name = variableName(field.value.expr, reading);
  const resolved = evaluateScalarConfigValue(field.value, reading, defaultAt(defaults, key), evalCtx);
  if (!resolved.ok && !name) return;
  if (resolved.ok) setStructField(obj, key, resolved.value);
  source.keys.set(key, keySpan);
  source.lines.set(key, line);
  source.values.set(key, field.value.span);
  loose.push({ key, span: line });
}

function evaluate(
  fields: ConfigField[],
  evalCtx: EvaluateConfigContext,
  containerKey: string,
  defaults: unknown,
  containerLine?: SourceSpan,
): Evaluated {
  const obj: Record<string, unknown> = {};
  const headers: HeaderEntry[] = [];
  const loose: { key: string; span: SourceSpan }[] = [];
  const source = newSource(containerLine);
  const literalItems = evalCtx.options.literalListKeys?.has(containerKey) ?? false;
  let arr: unknown[] | null = null;
  for (const field of fields) {
    if (field.kind === "pending" || evalCtx.options.dropped?.has(field)) continue;
    if (field.kind === "item") {
      arr = arr ?? [];
      evaluateItemField(field, arr, source, literalItems, defaults, evalCtx);
    } else {
      evaluateNamedField(field, { obj, headers, loose, source }, defaults, evalCtx);
    }
  }
  const value = arr ?? obj;
  evalCtx.sources.set(value, source);
  return { value, headers, hasArrayItems: arr !== null, loose };
}
