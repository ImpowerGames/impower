import type { NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { withWordedLines } from "../../diagnostics/wordedDiagnostics";
import { findChildByName, findFrom, isErrorNode } from "../../syntax/cstTraversal";
import {
  type ConfigDefineKind,
  LIST_ITEM,
  blockItemCandidates,
  blockMethodEnd,
  blockMethodName,
  blockStatementLimit,
  callsWithBlock,
  compoundOperator,
  defineBody,
  defineMemberContent,
  defineStatementLast,
  isBlockStatement,
  isDefineMethodCall,
  isDefineStatementStart,
  parenKeyText,
  propertyAnnotation,
  propertyKeyNode,
} from "../../syntax/defineSyntax";
import { writtenKeyNode } from "../../syntax/declarations";
import { lastOpenNode, levelOpenAnnotations, unvaluedAnnotation } from "../../syntax/definitionAnnotations";
import type { OpenMark } from "../../types/definitionTypes";
import { isKeyframePosition } from "../../syntax/keyframePositions";
import {
  containerValueNodes,
  findOwnDeclarationName,
  lastSignificantLeaf,
  isSyntaxTrivia as isTrivia,
  lineTextSpan,
} from "../../syntax/luauTreeHelpers";
import { isMorphField, morphFieldForm } from "../../syntax/morphFieldForms";
import { nodeNameSet, UNREAD_TOKENS } from "../../syntax/ruleNames";
import type { UnreadLines } from "../../syntax/unreadLines";
import { TEXT_EFFECT_KEYFRAME_FIELDS, TIMELINE_TIMING_FIELDS } from "../../syntax/textEffectFields";
import {
  blockFieldWithoutAssignment,
  bodyFieldWithoutAssignment,
  type FieldForm,
  type UnassignedField,
} from "../../syntax/unassignedFields";
import {
  type AstExpr,
  AstExprCall,
  AstExprError,
  AstExprGroup,
  AstExprTable,
  TableItemKind,
} from "../../typecheck/luau/Ast";
import { Location, Position } from "../../typecheck/luau/Location";
import type { LuauSyntaxError } from "../../typecheck/bridge/readLuauAst";
import type { LowerContext } from "../context";
import { lowerExpression } from "../expression/lowerExpression";
import { reportReadingErrors } from "../expression/lowerFunction";
import { offsetAt, rangeOf, readExpressionAst, readPlainValueAst } from "../luau/luauAst";
import { varargsIn } from "../luau/startupVarargs";
import type { InkDiagnostic } from "../types";
import { validateDefineStructure } from "../validation/validateDefineStructure";
import { makeSource } from "../weave/debugMetadata";
import {
  type ConfigEvaluation,
  type ConfigField,
  type ConfigValue,
  evaluateConfigDefine,
  constantNumber,
  scalarText,
} from "./configDefineEval";
import {
  type PropertyKeyAndValue,
  fieldTextOf,
  propertyEnd,
  readPropertyDefinition,
  readPropertyKeyAndValue,
  reportCompoundAssignment,
  reportDefineProperty,
  reportDefineStatement,
  reportAfterOpenMark,
  reportUnassignedBlockField,
  reportUnassignedBodyField,
  reportUnvaluedProperty,
} from "./defineProperties";
import {
  BLOCK_SEPARATORS,
  OPEN_MARK,
  constantBracketKey,
  fieldEndLine,
  lacksValueAfterColon,
  modifiersOf,
  propertyValueNodes,
  propertyValuesOf,
  reportUnclosedBlock,
  reportUnseparated,
  skipSiblingThrough,
} from "./defineScalars";
import { assignedText } from "./writtenValues";
import type { SourceSpan } from "./structSource";
import diagnostics from "./configDefineBody.diagnostics.ts";
import propertyDiagnostics from "./defineProperties.diagnostics.ts";

export interface ConfigDefineReport {
  diagnostics: InkDiagnostic[];
  unread: UnreadLines;
  lowerings: { at: number; run: (ctx: LowerContext, dropped: Set<ConfigField>) => void }[];
}

export interface DefineFields {
  fields: ConfigField[];
  openKeys: OpenMark | false;
  content: SourceSpan | null;
}

export interface ConfigDefineBody extends ConfigEvaluation, DefineFields {
  report: ConfigDefineReport | null;
}

const STORED_MODIFIERS: ReadonlySet<string> = new Set(["store", "read", "write"]);

const storedField = (kind: ConfigDefineKind, modifier: string): Reported =>
  kind === "animation" ? report(diagnostics["stored-animation-field"], { modifier }) : report(diagnostics["stored-config-field"], { kind, modifier });

const disallowedMethod = (kind: ConfigDefineKind, method: string): Reported =>
  kind === "animation" ? report(diagnostics["method-in-animation"], { method }) : report(diagnostics["method-in-config-define"], { kind, method });

interface ReportedProperty {
  readEnd: number | null;
  reported: boolean;
  parts: PropertyKeyAndValue | null;
  deferredTo?: number | null;
}

interface ConfigBodyReports<N extends SyntaxNodeLike> {
  readonly kind: ConfigDefineKind;
  at(problem: Reported, from: number, to: number): void;
  unseparated(node: N): void;
  unclosed(block: N): void;
  reading(errors: readonly LuauSyntaxError[], node: N): void;
  statement(node: N): N;
  unvalued(node: N, path: readonly string[], key: string): boolean;
  open(mark: N): SyntaxNodeLike;
  unassigned(start: N, field: UnassignedField<N>, path: readonly string[]): void;
  compound(node: N, operator: NodeOf<N>): void;
  property(node: N): ReportedProperty;
  lower(run: (ctx: LowerContext, dropped: Set<ConfigField>) => void): void;
}

interface ConfigBodyReaderState<N extends SyntaxNodeLike> {
  readonly kind: ConfigDefineKind | null;
  readonly storesValues: boolean;
  readonly ctx: LowerContext;
  readonly reports: ConfigBodyReports<N> | null;
}

const computedKeyOf = (index: SyntaxNode, silent: LowerContext): AstExpr | null => {
  const probe = readExpressionAst(containerValueNodes(index), silent);
  return probe && !constantBracketKey(probe.expr, silent) ? probe.expr : null;
};

const TIMELINE_KINDS: ReadonlySet<ConfigDefineKind> = new Set(["animation", "texteffect"]);

const TIMELINE_BLOCKS: ReadonlySet<string> = new Set(["keyframes", "timing"]);

function configFieldForm(kind: ConfigDefineKind, path: readonly string[], key: string): FieldForm {
  if (kind === "morph") return morphFieldForm(path, key);
  if (!TIMELINE_KINDS.has(kind)) return "either";
  const holdsBlock = path.length === 0 ? TIMELINE_BLOCKS.has(key) : path.length === 1 && path[0] === "keyframes" && isKeyframePosition(key);
  return holdsBlock ? "block" : "either";
}

function neverHoldsList(kind: ConfigDefineKind | null, path: readonly string[]): boolean {
  if (kind === "animation") return path.length === 2 && path[0] === "keyframes";
  return kind === "morph" && path.length === 1 && path[0] === "layers";
}

function isBareNameField(kind: ConfigDefineKind | null, path: readonly string[], key: string): boolean {
  if (neverHoldsList(kind, path)) return true;
  if (kind === "morph") return isMorphField(path, key);
  if (!kind || !TIMELINE_KINDS.has(kind)) return false;
  if (path.length === 1 && path[0] === "timing") return TIMELINE_TIMING_FIELDS.has(key);
  return kind === "texteffect" && path.length === 2 && path[0] === "keyframes" && TEXT_EFFECT_KEYFRAME_FIELDS.has(key);
}

const recordingReports = (
  kind: ConfigDefineKind,
  ctx: LowerContext,
  structureErrors: InkDiagnostic[],
  recorded: ConfigDefineReport,
): ConfigBodyReports<SyntaxNode> => ({
  kind,
  at: (problem, from, to) => {
    ctx.diagnostics?.push({ report: problem, source: makeSource(from, to, ctx) });
  },
  unseparated: (node) => reportUnseparated(node, ctx),
  unclosed: (block) => reportUnclosedBlock(block, ctx),
  reading: (errors, node) => reportReadingErrors(errors, node, ctx, "expression"),
  statement: (node) =>
    reportDefineStatement(node, ctx, structureErrors, node.name === "LuauMethodDefinition"),
  unvalued: (node, path, key) => reportUnvaluedProperty(node, ctx, configFieldForm(kind, path, key)),
  open: (mark) => reportAfterOpenMark(mark, ctx),
  unassigned: (start, field, path) => {
    const form = configFieldForm(kind, path, ctx.read(field.name.from, field.name.to).trim());
    if (path.length === 0) reportUnassignedBodyField(start, field, ctx, structureErrors, true, form);
    else reportUnassignedBlockField(field, ctx, form, !neverHoldsList(kind, path));
  },
  compound: (node, operator) => reportCompoundAssignment(node, operator, ctx),
  property: (node) => {
    const valuesOf = propertyValuesOf(node, ctx);
    const readEnd = reportDefineProperty(node, ctx, structureErrors, valuesOf);
    const reported = readEnd !== null;
    const content = findChildByName(node, "LuauPropertyDefinition_content");
    const bracket = content ? findChildByName(content, "LuauBracketKeyAssignment") : null;
    const index = bracket ? getDescendent("LuauTableIndexDeclaration", bracket) : null;
    const silent = { ...ctx, diagnostics: undefined };
    const computedKey = index ? computedKeyOf(index, silent) : null;
    if (index && computedKey) {
      recorded.lowerings.push({
        at: recorded.diagnostics.length,
        run: (lowering) => {
          const prop = readPropertyDefinition(
            node,
            lowering,
            reported,
            propertyValuesOf(node, lowering),
          );
          if (prop?.key && varargsIn(computedKey).length === 0) {
            lowering.diagnostics?.push({
              report: report(diagnostics["computed-config-key"]),
              source: makeSource(index.from, index.to, lowering),
            });
          }
        },
      });
      const { consumed, reading: whole } = propertyValueNodes(node, silent);
      const reading = whole ?? readExpressionAst(consumed, silent);
      return {
        readEnd,
        reported,
        parts: null,
        deferredTo: reading ? rangeOf(reading.expr.location, ctx).to : readEnd,
      };
    }
    return { readEnd, reported, parts: readPropertyKeyAndValue(node, ctx, reported, valuesOf) };
  },
  lower: (run) => {
    recorded.lowerings.push({ at: recorded.diagnostics.length, run });
  },
});

function emptyBodySpan(define: SyntaxNodeLike): SourceSpan | null {
  const body = defineBody(define);
  const begin = body ? findChildByName(body, "LuauDefineBody_begin") : null;
  const end = body ? findChildByName(body, "LuauDefineBody_end") : null;
  if (!body || !begin) return null;
  return { from: begin.to, to: end && end.to > end.from ? end.from : body.to };
}

const memberSpan = (define: SyntaxNodeLike, content: SyntaxNodeLike | null): SourceSpan | null =>
  content ? { from: content.from, to: content.to } : emptyBodySpan(define);

export function readConfigDefineBody(
  define: SyntaxNode,
  kind: ConfigDefineKind,
  ctx: LowerContext,
): ConfigDefineBody & { report: ConfigDefineReport } {
  const found: InkDiagnostic[] = [];
  const unread: UnreadLines = { keys: [], ignored: [] };
  const recording: LowerContext = { ...ctx, diagnostics: found, unreadLines: unread };
  const structureErrors = validateDefineStructure(define, recording);
  found.push(...structureErrors);
  const recorded: ConfigDefineReport = { diagnostics: found, unread, lowerings: [] };
  const reader: ConfigBodyReaderState<SyntaxNode> = {
    kind,
    storesValues: false,
    ctx: recording,
    reports: recordingReports(kind, recording, structureErrors, recorded),
  };
  return { ...readBody(define, kind, ctx, reader), report: recorded };
}

export function readConfigDefineFields<N extends SyntaxNodeLike>(
  define: N,
  kind: ConfigDefineKind,
  ctx: LowerContext,
): ConfigDefineBody {
  const reader: ConfigBodyReaderState<N> = { kind, storesValues: false, ctx, reports: null };
  return { ...readBody(define, kind, ctx, reader), report: null };
}

export function readDefineFields(
  define: SyntaxNodeLike,
  ctx: LowerContext,
): DefineFields {
  const content = defineMemberContent(define);
  return {
    fields: readConfigMembers({ kind: null, storesValues: true, ctx, reports: null }, content, []).fields,
    openKeys: openMarkOf(content),
    content: memberSpan(define, content),
  };
}

function readBody<N extends SyntaxNodeLike>(
  define: N,
  kind: ConfigDefineKind,
  ctx: LowerContext,
  reader: ConfigBodyReaderState<N>,
) {
  const contentNode = defineMemberContent(define);
  const { fields } = readConfigMembers(reader, contentNode, []);
  return {
    ...evaluateConfigDefine(fields, kind, ctx),
    fields,
    openKeys: openMarkOf(contentNode),
    content: memberSpan(define, contentNode),
  };
}

export function replayConfigDefineReport(
  recorded: ConfigDefineReport,
  ctx: LowerContext,
): Set<ConfigField> {
  const dropped = new Set<ConfigField>();
  const { diagnostics: found, lowerings } = recorded;
  let next = 0;
  for (let at = 0; at <= found.length; at++) {
    while (lowerings[next]?.at === at) lowerings[next++]!.run(ctx, dropped);
    const diagnostic = found[at];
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
  return { ...withWordedLines(diagnostic, (line) => line - shift), source: at };
}

function namedFunctionOf(node: SyntaxNodeLike): SyntaxNodeLike | null {
  const declName = findOwnDeclarationName(node);
  return declName ? (getDescendent("LuauFunctionName", declName) ?? null) : null;
}

function reportDisallowedMethod<N extends SyntaxNodeLike>(
  { ctx, reports }: ConfigBodyReaderState<N>,
  { from, to }: SyntaxNodeLike,
): void {
  reports?.at(disallowedMethod(reports.kind, ctx.read(from, to)), from, to);
}

function readUnassignedField<N extends SyntaxNodeLike>(
  reader: ConfigBodyReaderState<N>,
  child: SyntaxNodeLike,
  fields: ConfigField[],
  path: readonly string[],
): SyntaxNodeLike | null {
  const top = path.length === 0;
  const inList = !top && !neverHoldsList(reader.kind, path) && fields.some((field) => field.kind === "item" && !field.misread);
  if (reader.storesValues || inList) return null;
  const { ctx, reports } = reader;
  const text = fieldTextOf(ctx);
  const field: UnassignedField<N> | null = top
    ? bodyFieldWithoutAssignment(child as N, text, true)
    : blockFieldWithoutAssignment(child as N, text, true, (key) => isBareNameField(reader.kind, path, key));
  if (!field) return null;
  reports?.unassigned(child as N, field, path);
  const { key, keyFrom, last, name } = field;
  fields.push({
    kind: "pending",
    key: ctx.read(name.from, name.to).trim(),
    keySpan: { from: key.from, to: key.to },
    line: { from: keyFrom, to: last.to },
  });
  return last;
}

function readIgnoredMember<N extends SyntaxNodeLike>(
  reader: ConfigBodyReaderState<N>,
  child: SyntaxNodeLike,
  contentTo: number,
): SyntaxNodeLike {
  const { ctx, reports } = reader;
  if (
    child.name === "LuauMethodDefinition" &&
    !isDefineMethodCall(child, (pos) => ctx.lineNumber(pos))
  ) {
    reportDisallowedMethod(reader, getDescendent("LuauFunctionName", child) ?? child);
    return child;
  }
  if (blockMethodEnd(child)) {
    reportDisallowedMethod(reader, blockMethodName(child) ?? child);
    return child;
  }
  const fnName = child.name === "LuauFunctionDefinition" ? namedFunctionOf(child) : null;
  if (fnName) {
    reportDisallowedMethod(reader, fnName);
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
  if (!reader.storesValues && !UNREAD_TOKENS.has(child.name) && child.name !== "LuauStrayCloser") {
    const line = lineTextSpan(child.from, contentTo, ctx);
    if (line) {
      reports?.at(report(propertyDiagnostics["unread-define-line"]), line.from, line.to);
      const last = untilConditionAfter(skipSiblingThrough(child, line.to));
      ctx.unreadLines?.ignored.push({ from: child.from, to: last.to });
      return last;
    }
  }
  return child;
}

function untilConditionAfter(node: SyntaxNodeLike): SyntaxNodeLike {
  const next = node.nextSibling;
  return node.name === "LuauRepeatLoop" && next?.name === "LuauUntilCondition" ? next : node;
}

function markMisread(fields: ConfigField[]): void {
  const last = fields[fields.length - 1];
  if (last?.kind === "item" && last.value.kind === "scalar") last.misread = true;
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
    ctx.unreadLines?.ignored.push({ from: child.from, to: ruleBlock.to });
    reports?.at(report(propertyDiagnostics["unread-define-line"]), child.from, ruleBlock.to);
    return { next: ruleBlock.nextSibling, openLine: null };
  }
  const candidates = blockItemCandidates(child);
  const isStatement =
    isBlockStatement(child) || (!reader.storesValues && (child.name === "LuauNewExpression" || callsWithBlock(child)));
  const reading = isStatement ? null : (readPlainValueAst(candidates, ctx) ?? readExpressionAst(candidates, ctx));
  if (isStatement || (!reader.storesValues && reading?.expr instanceof AstExprCall)) {
    const last = defineStatementLast(child);
    const read = readIgnoredMember(reader, child, blockStatementLimit(last) ?? child.parent!.to);
    return { next: (read.to > last.to ? read : last).nextSibling, openLine: null };
  }
  const unseparated = openLine === ctx.lineNumber(child.from);
  if (unseparated) {
    reports?.unseparated(child as N);
    markMisread(fields);
  }
  let last = child;
  let end = child.to;
  if (reading) {
    reports?.reading(reading.source.errors, child as N);
    const span = rangeOf(reading.expr.location, ctx);
    end = span.to;
    fields.push({
      kind: "item",
      line: span,
      value: readConfigExpression(reader, child, reading.expr, reading.source.errors.length > 0),
      ...(unseparated || reading.source.errors.length > 0 ? { misread: true as const } : {}),
    });
    last = skipSiblingThrough(child, span.to);
  }
  return { next: last.nextSibling, openLine: ctx.lineNumber(end) };
}

function readConfigMembers<N extends SyntaxNodeLike>(
  reader: ConfigBodyReaderState<N>,
  content: SyntaxNodeLike | null,
  path: readonly string[],
): { fields: ConfigField[]; dropsKeys?: true } {
  const top = path.length === 0;
  const { ctx, reports } = reader;
  const fields: ConfigField[] = [];
  let dropsKeys = false;
  let openLine: number | null = null;
  const checkSeparated = (node: SyntaxNodeLike) => {
    if (openLine !== ctx.lineNumber(node.from)) return;
    if (!top || !lacksValueAfterColon(node)) reports?.unseparated(node as N);
    markMisread(fields);
  };
  let child: SyntaxNodeLike | null = content?.firstChild ?? null;
  while (child) {
    if (BLOCK_SEPARATORS.has(child.name)) {
      openLine = null;
    } else if (child.name === OPEN_MARK) {
      checkSeparated(child);
      child = reports?.open(child as N) ?? lastOpenNode(child);
      openLine = fieldEndLine(child, ctx);
    } else if (child.name === "LuauPropertyDefinition") {
      checkSeparated(child);
      const { length } = fields;
      const end = readConfigProperty(reader, child, fields, path);
      dropsKeys ||= fields.length === length;
      if (end !== null) child = skipSiblingThrough(child, end);
      openLine = fieldEndLine(child, ctx);
    } else if (child.name === "LuauDefineBlock") {
      checkSeparated(child);
      const span = { from: child.from, to: child.to };
      fields.push({ kind: "item", line: span, value: readConfigBlock(reader, child, [...path, LIST_ITEM]) });
      openLine = ctx.lineNumber(child.to);
    } else if (top && !isTrivia(child)) {
      child =
        readUnassignedField(reader, child, fields, path) ??
        readIgnoredMember(reader, child, defineStatementLast(child).to);
      openLine = null;
    } else if (!top && !isTrivia(child)) {
      const unassigned = readUnassignedField(reader, child, fields, path);
      if (unassigned) {
        checkSeparated(child);
        openLine = ctx.lineNumber(unassigned.to);
        child = unassigned.nextSibling;
        continue;
      }
      const step: { next: SyntaxNodeLike | null; openLine: number | null } = readNestedListItem(
        reader,
        child,
        fields,
        openLine,
      );
      child = step.next;
      openLine = step.openLine;
      continue;
    }
    child = child.nextSibling;
  }
  return { fields, ...(dropsKeys ? { dropsKeys: true } : {}) };
}

function openMarkOf(content: SyntaxNodeLike | null): OpenMark | false {
  if (!content || findChildByName(content, OPEN_MARK) === null) return false;
  return levelOpenAnnotations(content).length > 0 ? "typed" : true;
}

function wordsBeforeKey(propNode: SyntaxNodeLike): { declared?: SourceSpan; modifiersFrom?: number; typeTo?: number } {
  const begin = findChildByName(propNode, "LuauPropertyDefinition_begin");
  const declare = begin ? getDescendent("LuauDeclareModifier", begin) : null;
  const modifier = begin ? getDescendent(["LuauScopeModifier", "LuauAccessModifier"], begin) : null;
  const annotation = propertyAnnotation(propNode);
  const typeEnd = annotation && lastSignificantLeaf(annotation);
  return {
    ...(declare ? { declared: { from: declare.from, to: declare.to } } : {}),
    ...(modifier ? { modifiersFrom: modifier.from } : {}),
    ...(typeEnd ? { typeTo: typeEnd.to } : {}),
  };
}

const pendingField = (propNode: SyntaxNodeLike, key: string, keySpan: SourceSpan, to: number): ConfigField => {
  const words = wordsBeforeKey(propNode);
  const last = words.typeTo === undefined ? null : lastSignificantLeaf(propNode);
  return { kind: "pending", key, keySpan, ...words, line: { from: keySpan.from, to: last?.to ?? to } };
};

function readBlockAssignedProperty<N extends SyntaxNodeLike>(
  reader: ConfigBodyReaderState<N>,
  propNode: SyntaxNodeLike,
  blockAssignment: SyntaxNodeLike,
  fields: ConfigField[],
  path: readonly string[],
): number | null {
  const keyNode = propertyKeyNode(propNode);
  const assigned = findChildByName(blockAssignment, "LuauDefineBlockAssignment_content");
  const block = assigned ? findChildByName(assigned, "LuauDefineBlock") : null;
  const key = keyNode ? readConfigKeyText(reader.ctx, keyNode) : null;
  if (!keyNode || !block) return null;
  if (key === null) {
    const number = readItemNumber(reader, keyNode);
    if (number) {
      fields.push(numberedField(number, propNode, path, block.to, readConfigBlock(reader, block, [...path, LIST_ITEM])));
      return propNode.to;
    }
    if (keyNode.name === "LuauTableIndexDeclaration") {
      reader.reports?.at(report(diagnostics["computed-config-key"]), keyNode.from, keyNode.to);
    }
    return null;
  }
  fields.push({
    kind: "field",
    key,
    keySpan: { from: keyNode.from, to: keyNode.to },
    ...wordsBeforeKey(propNode),
    line: { from: keyNode.from, to: block.to },
    value: readConfigBlock(reader, block, [...path, key]),
  });
  return propNode.to;
}

function lineBelowStray(propNode: SyntaxNodeLike, valueFrom: number): { lineBelow?: number } {
  if (valueFrom < propNode.to || !findFrom(propNode, isErrorNode)) return {};
  let next = propNode.nextSibling;
  while (next && next.name !== "Newline" && isTrivia(next)) next = next.nextSibling;
  return next?.name === "Newline" && next.to <= valueFrom ? { lineBelow: next.to } : {};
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
    fields.push(pendingField(propNode, parts.key.name, keySpan, propNode.to));
    return readEnd;
  }
  const readTo = rangeOf(reading.expr.location, reader.ctx).to;
  const field: ConfigField = {
    kind: "field",
    key: parts.key.name,
    keySpan,
    ...wordsBeforeKey(propNode),
    line: { from: keySpan.from, to: readTo },
    written: assignedText(propNode, reader.ctx),
    ...lineBelowStray(propNode, rangeOf(reading.expr.location, reader.ctx).from),
    value: readConfigExpression(reader, propNode, reading.expr, reported || reading.source.errors.length > 0),
  };
  fields.push(field);
  reports.lower((lowering, dropped) => {
    if (!lowerExpression(reading.expr, reading.source, lowering)) dropped.add(field);
  });
  return readTo;
}

function readStoredField<N extends SyntaxNodeLike>(
  { ctx, reports, storesValues }: ConfigBodyReaderState<N>,
  propNode: SyntaxNodeLike,
): number | null {
  const { scope, access } = modifiersOf(propNode, ctx);
  const modifier = [scope, access].find((word) => STORED_MODIFIERS.has(word));
  if (!modifier || storesValues) return null;
  const begin = findChildByName(propNode, "LuauPropertyDefinition_begin");
  const at = (begin && getDescendent(["LuauScopeModifier", "LuauAccessModifier"], begin)) ?? propNode;
  reports?.at(storedField(reports.kind, modifier), at.from, at.to);
  return propertyEnd(propNode, propertyValueNodes(propNode, ctx));
}

function readCompoundProperty<N extends SyntaxNodeLike>(
  reader: ConfigBodyReaderState<N>,
  propNode: SyntaxNodeLike,
  keyNode: SyntaxNodeLike,
  fields: ConfigField[],
): number | null {
  const { ctx, reports } = reader;
  const operator = compoundOperator(propNode as N, (from, to) => ctx.read(from, to));
  if (!operator) return null;
  reports?.compound(propNode as N, operator);
  const end = propertyEnd(propNode, propertyValueNodes(propNode, ctx));
  const key = keyNode === propNode ? null : readConfigKeyText(ctx, keyNode);
  if (key !== null) {
    const keySpan = { from: keyNode.from, to: keyNode.to };
    fields.push({ kind: "pending", key, keySpan, ...wordsBeforeKey(propNode), line: { from: keySpan.from, to: end } });
  }
  return end;
}

function readConfigProperty<N extends SyntaxNodeLike>(
  reader: ConfigBodyReaderState<N>,
  propNode: SyntaxNodeLike,
  fields: ConfigField[],
  path: readonly string[],
): number | null {
  const { ctx, reports } = reader;
  const keyNode = writtenKeyNode(propNode) ?? propNode;
  const keySpan = { from: keyNode.from, to: keyNode.to };
  const key = keyNode === propNode ? null : readConfigKeyText(ctx, keyNode);
  if (reports ? reports.unvalued(propNode as N, path, key ?? "") : unvaluedAnnotation(propNode)) {
    if (key !== null) fields.push(pendingField(propNode, key, keySpan, propNode.to));
    return propNode.to;
  }
  const storedTo = readStoredField(reader, propNode);
  if (storedTo !== null) return storedTo;
  const content = findChildByName(propNode, "LuauPropertyDefinition_content");
  const blockAssignment = content ? findChildByName(content, "LuauDefineBlockAssignment") : null;
  if (blockAssignment) {
    return readBlockAssignedProperty(reader, propNode, blockAssignment, fields, path);
  }
  const compoundEnd = readCompoundProperty(reader, propNode, keyNode, fields);
  if (compoundEnd !== null) return compoundEnd;
  if (reports) {
    return readReportedScalarProperty(reader, propNode, keySpan, fields);
  }
  const { consumed, reading: whole } = propertyValueNodes(propNode, ctx);
  const reading = consumed.length > 0 ? (whole ?? readExpressionAst(consumed, ctx)) : null;
  const end = reading ? rangeOf(reading.expr.location, ctx).to : propNode.to;
  const expr = reading?.expr ?? null;
  if (key === null) {
    const number = readItemNumber(reader, keyNode);
    if (number) {
      const value = reading
        ? readConfigExpression(reader, propNode, reading.expr, reading.source.errors.length > 0)
        : missingValue(number.numberKey.expr, end);
      fields.push(numberedField(number, propNode, path, end, value));
    }
    return end;
  }
  if (!expr) {
    fields.push(pendingField(propNode, key, keySpan, Math.max(end, propNode.to)));
    return end;
  }
  fields.push({
    kind: "field",
    key,
    keySpan,
    ...wordsBeforeKey(propNode),
    line: { from: keySpan.from, to: end },
    ...lineBelowStray(propNode, rangeOf(expr.location, ctx).from),
    value: readConfigExpression(reader, propNode, expr, reading ? reading.source.errors.length > 0 : false),
  });
  return end;
}

const missingValue = ({ location }: AstExpr, at: number): ConfigValue => ({
  kind: "scalar",
  expr: new AstExprError(new Location(location.end, location.end), []),
  span: { from: at, to: at },
  reported: true,
});

function readConfigKeyText(ctx: LowerContext, keyNode: SyntaxNodeLike): string | null {
  if (keyNode.name === "LuauSparkleHyphenatedName") return null;
  if (keyNode.name === "LuauDefineParenKey") {
    return parenKeyText(keyNode, (from, to) => ctx.read(from, to));
  }
  if (keyNode.name === "LuauTableIndexDeclaration") {
    const key = readExpressionAst(containerValueNodes(keyNode), ctx);
    return constantBracketKey(key?.expr, ctx)?.name ?? null;
  }
  return ctx.read(keyNode.from, keyNode.to);
}

type ItemNumber = Required<Pick<ConfigField & { kind: "item" }, "number" | "numberKey">>;

function numberedField(
  { number, numberKey }: ItemNumber,
  propNode: SyntaxNodeLike,
  path: readonly string[],
  to: number,
  value: ConfigValue,
): ConfigField {
  const { from, to: keyTo } = writtenKeyNode(propNode) ?? propNode;
  const words = wordsBeforeKey(propNode);
  const line = { from, to };
  if (path.length === 0) return { kind: "field", key: String(number), keySpan: { from, to: keyTo }, numberKey, ...words, line, value };
  return { kind: "item", number, numberKey, ...(words.typeTo === undefined ? {} : { typeTo: words.typeTo }), line, value };
}

function readItemNumber<N extends SyntaxNodeLike>(
  { ctx, storesValues }: ConfigBodyReaderState<N>,
  keyNode: SyntaxNodeLike,
): ItemNumber | null {
  if (!storesValues || keyNode.name !== "LuauTableIndexDeclaration") return null;
  const key = readExpressionAst(containerValueNodes(keyNode), ctx);
  return key ? itemNumberOf(key.expr, ctx) : null;
}

function itemNumberOf(expr: AstExpr, ctx: LowerContext): ItemNumber | null {
  const number = constantNumber(expr);
  return number === null ? null : { number, numberKey: { expr, span: rangeOf(expr.location, ctx) } };
}

function readConfigBlock<N extends SyntaxNodeLike>(
  reader: ConfigBodyReaderState<N>,
  block: SyntaxNodeLike,
  path: readonly string[],
): ConfigValue {
  reader.reports?.unclosed(block as N);
  const content = findChildByName(block, "LuauDefineBlock_content");
  const begin = findChildByName(block, "LuauDefineBlock_begin");
  const end = findChildByName(block, "LuauDefineBlock_end");
  const openKeys = openMarkOf(content);
  return {
    kind: "table",
    form: "block",
    ...readConfigMembers(reader, content, path),
    ...(openKeys ? { openKeys } : {}),
    span: { from: block.from, to: block.to },
    open: begin ? begin.to : block.from + 1,
    close: end && end.to > end.from ? end.from : block.to,
  };
}

const BRACED: ReadonlySet<string> = nodeNameSet(["LuauTable", "LuauDefineBlock"]);

function writtenBrace(valueNode: SyntaxNodeLike, open: number): number | null {
  let holder: SyntaxNodeLike | null = valueNode;
  while (holder && holder.to <= open) holder = holder.nextSibling;
  const table = holder && findFrom(holder, (node) => node.from === open && BRACED.has(node.name));
  const end = table && findChildByName(table, `${table.name}_end`);
  return end && end.to > end.from ? end.from : null;
}

function readConfigExpression<N extends SyntaxNodeLike>(
  reader: ConfigBodyReaderState<N>,
  valueNode: SyntaxNodeLike,
  expr: AstExpr,
  reported = false,
): ConfigValue {
  let inner = expr;
  while (inner instanceof AstExprGroup) inner = inner.expr;
  const span = rangeOf(inner.location, reader.ctx);
  if (!(inner instanceof AstExprTable)) return { kind: "scalar", expr: inner, span, reported };
  const fields: ConfigField[] = [];
  let dropsKeys = false;
  for (const item of inner.items) {
    const line = rangeOf(item.value.location, reader.ctx);
    if (item.kind === TableItemKind.List) {
      fields.push({
        kind: "item",
        line,
        value: readConfigExpression(reader, valueNode, item.value, reported),
      });
      continue;
    }
    const key = item.key ? readTableKey(reader.ctx, item.key) : null;
    if (key === null || !item.key) {
      const number = item.key && reader.storesValues ? itemNumberOf(item.key, reader.ctx) : null;
      if (item.key && number) {
        fields.push({
          kind: "item",
          ...number,
          line: { from: rangeOf(item.key.location, reader.ctx).from, to: line.to },
          value: readConfigExpression(reader, valueNode, item.value, reported),
        });
      } else if (item.key) {
        dropsKeys = true;
        const keySpan = rangeOf(item.key.location, reader.ctx);
        reader.reports?.at(report(diagnostics["computed-config-key"]), keySpan.from, keySpan.to);
      }
      continue;
    }
    const keySpan = rangeOf(item.key.location, reader.ctx);
    fields.push({
      kind: "field",
      key,
      keySpan,
      ...(item.kind === TableItemKind.General ? { keyInBrackets: true as const } : {}),
      line: { from: keySpan.from, to: line.to },
      value: readConfigExpression(reader, valueNode, item.value, reported),
    });
  }
  const lastEnd = fields.reduce((end, field) => Math.max(end, field.line.to), span.from + 1);
  const closed = span.to - 1 >= lastEnd && reader.ctx.read(span.to - 1, span.to) === "}";
  const close = closed ? span.to - 1 : writtenBrace(valueNode, span.from);
  return {
    kind: "table",
    form: "table",
    fields,
    ...(dropsKeys ? { dropsKeys: true } : {}),
    span,
    open: span.from + 1,
    close: close ?? Number.MAX_SAFE_INTEGER,
  };
}

function readTableKey(ctx: LowerContext, key: AstExpr): string | null {
  const text = scalarText(key, ctx);
  return typeof text === "string" ? text : null;
}
