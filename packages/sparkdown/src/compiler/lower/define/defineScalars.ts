import type { NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { storyTextData, storyTextOf } from "../../../display/storyParts";
import { ErrorType } from "../../../inkjs/compiler/Parser/ErrorType";
import { ClosureExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ClosureExpression";
import { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { NumberExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NumberExpression";
import {
  ObjectExpression,
  ObjectExpressionEntry,
  type ObjectExpressionKey,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import { StringExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/StringExpression";
import { Text } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import { DefinitionFieldReference } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/DefinitionFieldReference";
import { DefinitionReference } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/DefinitionReference";
import { namesReadAtRunTime } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/namesReadAtRunTime";
import { VariableReference } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableReference";
import { luauStringText } from "../../../program/luauBytes";
import { setStructField } from "../../../program/StructDefinition";
import { ContextVariable, ResolvedContextValue, UNREAD_VALUE } from "../../syntax/contextEntries";
import { findChildByName } from "../../syntax/cstTraversal";
import { OWN_KEYWORD_KINDS, propertyValueCandidates } from "../../syntax/defineSyntax";
import { unvaluedAnnotation } from "../../syntax/definitionAnnotations";
import { luauEscapedBytes, processLuauEscapes, stripQuotes } from "../../syntax/literals";
import { isExplicitRuleName, nodeNameSet } from "../../syntax/ruleNames";
import {
  AstExpr,
  AstExprConstantBool,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprGroup,
  AstExprSparkdownInterpString,
  AstExprSparkdownStoryText,
  AstExprUnary,
  QuoteStyle,
  UnaryOp,
} from "../../typecheck/luau/Ast";
import { UNSEPARATED_ELEMENTS } from "../../typecheck/bridge/readLuauAst";
import { blockIsClosed, blockOpenBrace } from "../../syntax/braceBlocks";
import { isSyntaxTrivia as isTrivia, lastSignificantLeaf } from "../../syntax/luauTreeHelpers";
import type { SparkdownNodeName } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import { PartsExpression, pieceObjects, staticStoryParts } from "../display/partObjects";
import { staticStoryText } from "../expression/lowerStoryText";
import { rangeOf, readExpressionAst, readPlainValueAst, type LuauSource } from "../luau/luauAst";
import { publishedConstant, publishedReference } from "./publishedValues";
import { makeSource } from "../weave/debugMetadata";

export class ConfigVariable {
  constructor(readonly expression: Expression) {}

  get published(): unknown {
    return this.expression instanceof DefinitionReference ? publishedReference(this.expression) : undefined;
  }
}

export class ConfigConstant extends ConfigVariable {
  constructor(
    expression: Expression,
    readonly value: string | number | boolean,
  ) {
    super(expression);
  }

  get isRead(): boolean {
    return namesReadAtRunTime(this.expression).length === 0;
  }

  override get published(): unknown {
    return new ResolvedContextValue(this.value, () => this.isRead);
  }
}

export function holdsUnpublished(value: unknown): boolean {
  if (value instanceof ConfigVariable) return value.published === undefined;
  return !!value && typeof value === "object" && Object.values(value).some(holdsUnpublished);
}

export function withoutVariables(value: Record<string, unknown>): Record<string, unknown>;
export function withoutVariables(value: unknown): unknown;
export function withoutVariables(value: unknown): unknown {
  if (Array.isArray(value)) {
    let copy: unknown[] | null = null;
    for (let index = 0; index < value.length; index += 1) {
      const item: unknown = value[index];
      const kept = item instanceof ConfigVariable ? item.published : withoutVariables(item);
      if (copy === null && kept === item) continue;
      copy ??= value.slice(0, index);
      if (kept !== undefined) copy.push(kept);
    }
    return copy ?? value;
  }
  if (!value || typeof value !== "object" || value instanceof ConfigVariable) return value;
  const entries = Object.entries(value as Record<string, unknown>);
  let copy: Record<string, unknown> | null = null;
  for (let index = 0; index < entries.length; index += 1) {
    const [key, item] = entries[index]!;
    const kept = item instanceof ConfigVariable ? item.published : withoutVariables(item);
    if (copy === null && kept === item) continue;
    if (copy === null) {
      copy = {};
      for (const [k, v] of entries.slice(0, index)) setStructField(copy, k, v);
    }
    if (kept !== undefined) setStructField(copy, key, kept);
  }
  return copy ?? value;
}

export function onlyVariables(value: Record<string, unknown>): Record<string, unknown> {
  const kept: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (
      item instanceof ConfigVariable ||
      (Array.isArray(item) && withoutVariables(item) !== item)
    ) {
      setStructField(kept, key, item);
    } else if (item && typeof item === "object" && !Array.isArray(item)) {
      const inner = onlyVariables(item as Record<string, unknown>);
      if (Object.keys(inner).length > 0) setStructField(kept, key, inner);
    }
  }
  return kept;
}

export interface DefineValue {
  expr: AstExpr;
  source: LuauSource;
  isLuau: boolean;
  nodes: SyntaxNode[];
}

export interface DefineProperty {
  name: string;
  nameBytes?: Uint8Array;
  key?: Expression;
  expr: Expression;
  scope: string;
  access: string;
  node: SyntaxNode;
  value: DefineValue | null;
}

export interface DefineKey {
  name: string;
  nameBytes?: Uint8Array;
  keyExpr?: Expression;
}

function coerceLuauScalarExpr(expr: AstExpr, ctx: LowerContext): unknown {
  while (expr instanceof AstExprGroup) expr = expr.expr;
  const range = rangeOf(expr.location, ctx);
  const text = ctx.read(range.from, range.to);
  if (expr instanceof AstExprConstantString) {
    return expr.quoteStyle === QuoteStyle.QuotedRaw
      ? undefined
      : processLuauEscapes(stripQuotes(text));
  }
  if (expr instanceof AstExprSparkdownInterpString) {
    return expr.expressions.length > 0 ? undefined : processLuauEscapes(stripQuotes(text));
  }
  if (expr instanceof AstExprSparkdownStoryText) {
    const parts = staticStoryText(expr, ctx);
    return parts && !parts.some((part) => part.kind === "directive")
      ? storyTextData(parts)
      : undefined;
  }
  if (expr instanceof AstExprConstantBool) return expr.value;
  if (expr instanceof AstExprConstantNumber && !expr.malformed) return expr.value;
  if (
    expr instanceof AstExprUnary &&
    expr.op === UnaryOp.Minus &&
    expr.expr instanceof AstExprConstantNumber &&
    !expr.expr.malformed
  ) {
    return -expr.expr.value;
  }
  return undefined;
}

export function coerceScalarLiteral(value: DefineValue | null, ctx: LowerContext): unknown {
  if (!value?.isLuau) return undefined;
  const first = value.nodes[0];
  const last = value.nodes[value.nodes.length - 1];
  if (!first || !last) return undefined;
  if (ctx.lineNumber(first.from) !== ctx.lineNumber(last.to)) return undefined;
  return coerceLuauScalarExpr(value.expr, ctx);
}

export const nameExpression = (name: string, bytes?: Uint8Array): StringExpression =>
  new StringExpression([bytes ? Text.ofBytes({ bytes, raw: true }) : new Text(name)]);

const isBareWord = (expr: VariableReference): boolean => expr.path.length === 1 && !expr.readsVarargs;

const isTreeFieldRead = (expr: VariableReference): boolean =>
  expr.path.length > 2 && readsOneOf(expr, OWN_KEYWORD_KINDS);

const isDottedPair = (expr: VariableReference): boolean => expr.path.length === 2;

function contextKey(key: ObjectExpressionKey): string | null {
  if (typeof key === "number") return String(key);
  if (typeof key === "string") return key;
  return key instanceof StringExpression && key.isSingleString ? key.toString() : null;
}

function holdsStructRef(expr: Expression | null): boolean {
  if (expr instanceof VariableReference) return isDottedPair(expr) || isTreeFieldRead(expr);
  return (
    expr instanceof ObjectExpression &&
    expr.entries.some((entry) => holdsStructRef(entry.value))
  );
}

const definitionReference = (expr: VariableReference, isPlaceholder = false): DefinitionReference | null =>
  isDottedPair(expr) ? new DefinitionReference(expr.pathIdentifiers, isPlaceholder) : null;

function treeFieldRead(expr: VariableReference): VariableReference | null {
  if (!isTreeFieldRead(expr)) return null;
  const read = new VariableReference(expr.pathIdentifiers);
  read.warnsOfUnknownName = false;
  return read;
}

export function definitionRead(expr: Expression): Expression {
  if (!(expr instanceof VariableReference) || isBareWord(expr)) return expr;
  return definitionReference(expr) ?? new DefinitionFieldReference(expr.pathIdentifiers);
}

export const readsOneOf = (expr: VariableReference, names: ReadonlySet<string>): boolean =>
  names.has(expr.path[0] ?? "");

export function withoutReadsOf(expr: Expression, names: ReadonlySet<string>): Expression | null {
  if (expr instanceof VariableReference) {
    if (readsOneOf(expr, names)) return null;
    if (!isBareWord(expr)) return definitionReference(expr, true);
    const start = new VariableReference(expr.pathIdentifiers);
    start.mayBeUndefined = true;
    return start;
  }
  if (!(expr instanceof ObjectExpression) || expr.entries.length === 0) return withStructRefs(expr);
  const entries: ObjectExpressionEntry[] = [];
  for (const entry of expr.entries) {
    const key = entry.key instanceof Expression ? withStructRefs(entry.key) : entry.key;
    const value = withoutReadsOf(entry.value, names);
    if (value && (key instanceof StringExpression || typeof key === "string" || typeof key === "number")) {
      entries.push(new ObjectExpressionEntry(key, value));
    } else if (typeof key === "number") {
      return null;
    }
  }
  return entries.length > 0 ? new ObjectExpression(entries) : null;
}

export function propertyExpression(
  prop: DefineProperty,
  ctx: LowerContext,
  variables: ReadonlySet<string> = new Set(),
): Expression {
  if (prop.expr instanceof VariableReference && prop.expr.path.length > 2 && !readsOneOf(prop.expr, variables)) {
    return withValueRangeOf(prop.expr, definitionRead(prop.expr));
  }
  if (coerceScalarLiteral(prop.value, ctx) !== undefined || !holdsStructRef(prop.expr)) return prop.expr;
  return withDefinitionReferences(prop.expr, variables);
}

function withDefinitionReferences(expr: Expression, variables: ReadonlySet<string>): Expression {
  if (!(expr instanceof ObjectExpression)) return withStructRefs(expr, variables) ?? expr;
  const entries = expr.entries.map(
    ({ key, value }) =>
      new ObjectExpressionEntry(
        key instanceof StringExpression ? (withStructRefs(key) ?? key) : key,
        withDefinitionReferences(value, variables),
      ),
  );
  return withValueRangeOf(expr, new ObjectExpression(entries, expr.spreadsLast));
}

function withValueRangeOf<T extends Expression>(expr: Expression, copy: T): T {
  const valueRange = expr.valueRange ?? expr.ownDebugMetadata;
  if (valueRange) copy.valueRange = valueRange;
  return copy;
}

function withStructRefs(
  expr: Expression | null,
  variables: ReadonlySet<string> = new Set(),
): Expression | null {
  const copy = copyWithStructRefs(expr, variables);
  return expr && copy && withValueRangeOf(expr, copy);
}

function copyWithStructRefs(
  expr: Expression | null,
  variables: ReadonlySet<string>,
): Expression | null {
  if (expr instanceof NumberExpression) {
    const copy = new NumberExpression(expr.value, expr.subtype);
    copy.library = expr.library;
    return copy;
  }
  if (expr instanceof StringExpression) {
    if (!expr.isSingleString) return null;
    const copy = nameExpression(expr.toString(), expr.bytes ?? undefined);
    copy.library = expr.library;
    return copy;
  }
  if (expr instanceof PartsExpression) {
    const parts = staticStoryParts(expr);
    return parts ? new PartsExpression(pieceObjects(parts)) : null;
  }
  if (expr instanceof VariableReference) {
    if (isBareWord(expr) || readsOneOf(expr, variables)) return new VariableReference(expr.pathIdentifiers);
    return definitionReference(expr) ?? treeFieldRead(expr);
  }
  return expr instanceof ObjectExpression && expr.entries.length === 0
    ? new ObjectExpression([], expr.spreadsLast)
    : null;
}

export function expressionToContextValue(expr: Expression | null): unknown {
  if (!expr) return undefined;
  if (expr instanceof NumberExpression) return publishedConstant(expr.value, expr.library);
  if (expr instanceof StringExpression) {
    return expr.isSingleString ? publishedConstant(expr.toString(), expr.library) : undefined;
  }
  if (expr instanceof DefinitionReference) return publishedReference(expr);
  if (expr instanceof PartsExpression) {
    const parts = staticStoryParts(expr);
    return parts && !parts.some((part) => part.kind === "directive")
      ? storyTextData(parts)
      : undefined;
  }
  if (expr instanceof VariableReference) {
    return isBareWord(expr) ? new ContextVariable(expr.name) : undefined;
  }
  if (expr instanceof ObjectExpression) {
    const entries = expr.entries;
    if (entries.length === 0) return {};
    if (entries.every((entry, i) => entry.key === i + 1)) {
      const arr: unknown[] = [];
      for (const entry of entries) {
        const value = expressionToContextValue(entry.value);
        if (value === undefined) return undefined;
        arr.push(value);
      }
      return arr;
    }
    const obj: Record<string, unknown> = {};
    for (const entry of entries) {
      const key = contextKey(entry.key);
      if (key === null) return undefined;
      const value = expressionToContextValue(entry.value);
      if (value === undefined) return undefined;
      setStructField(obj, key, value);
    }
    return obj;
  }
  return undefined;
}

export function propertyContextValue(prop: DefineProperty, ctx: LowerContext): unknown {
  const value = coerceScalarLiteral(prop.value, ctx) ?? expressionToContextValue(prop.expr);
  const keepsEarlierValue = isMapTable(prop.expr) || prop.expr instanceof ClosureExpression;
  return value === undefined && !keepsEarlierValue ? UNREAD_VALUE : value;
}

export function isMapTable(expr: Expression): boolean {
  return (
    expr instanceof ObjectExpression &&
    !(expr.entries.length > 0 && expr.entries.every((entry, i) => entry.key === i + 1))
  );
}

export function contextValueToExpression(value: unknown): Expression {
  if (value instanceof ConfigVariable) return value.expression;
  if (typeof value === "boolean") return new NumberExpression(value, "bool");
  if (typeof value === "number") {
    return new NumberExpression(value, Number.isInteger(value) ? "int" : "float");
  }
  if (typeof value === "string") return new StringExpression([new Text(value)]);
  const storyText = storyTextOf(value);
  if (storyText) return new PartsExpression(pieceObjects(storyText));
  if (Array.isArray(value)) {
    return new ObjectExpression(
      value.map((v, i) => new ObjectExpressionEntry(i + 1, contextValueToExpression(v))),
    );
  }
  if (value && typeof value === "object") {
    return new ObjectExpression(
      Object.entries(value as Record<string, unknown>).map(
        ([k, v]) => new ObjectExpressionEntry(k, contextValueToExpression(v)),
      ),
    );
  }
  return new ObjectExpression([]);
}

export const OPEN_MARK: SparkdownNodeName = "LuauDefineOpenMark";

export const BLOCK_SEPARATORS = nodeNameSet([
  "LuauCommaSeparator",
  "LuauSemicolonSeparator",
]);

export const ASSIGNMENT_RHS_SKIP: ReadonlySet<string> = nodeNameSet([
  "LuauAssignmentOperator",
  "ExtraWhitespace",
  "Whitespace",
  "OptionalWhitespace",
  "RequiredWhitespace",
  "Newline",
  "LuauComment",
]);

export function findAssignmentValueNode(opNode: SyntaxNode | null): SyntaxNode | null {
  if (!opNode) return null;
  let content = opNode.firstChild;
  while (content) {
    if (isExplicitRuleName(content.name, "LuauAssignmentOperation_content")) break;
    content = content.nextSibling;
  }
  let child = (content ?? opNode).firstChild;
  while (child) {
    if (!ASSIGNMENT_RHS_SKIP.has(child.name)) return child;
    child = child.nextSibling;
  }
  return null;
}

export function propertyValueNodes<N extends SyntaxNodeLike>(
  propNode: N,
  ctx: LowerContext,
): {
  opNode: NodeOf<N> | undefined;
  consumed: NodeOf<N>[];
  reading: ReturnType<typeof readExpressionAst<NodeOf<N>>>;
} {
  const { opNode, valueNodes, candidates } = propertyValueCandidates(propNode);
  const plain = valueNodes.some((node) => !isTrivia(node))
    ? readPlainValueAst(candidates, ctx)
    : null;
  if (plain) return { opNode, consumed: valueNodes, reading: plain };
  const continued = readExpressionAst(candidates, ctx);
  const end = continued ? rangeOf(continued.expr.location, ctx).to : propNode.to;
  const consumed = end <= propNode.to ? valueNodes : candidates.filter((node) => node.from < end);
  const trailing = candidates.slice(consumed.length);
  const whole =
    trailing.length === 0 ||
    (continued !== null && continued.source.errors.length === 0 && trailing.every(isTrivia));
  return {
    opNode,
    consumed,
    reading: whole ? continued : null,
  };
}

export type PropertyValues = ReturnType<typeof propertyValueNodes<SyntaxNode>>;

export function propertyValuesOf(propNode: SyntaxNode, ctx: LowerContext): () => PropertyValues {
  let values: PropertyValues | undefined;
  return () => (values ??= propertyValueNodes(propNode, ctx));
}

export function constantBracketKey(
  expr: AstExpr | undefined,
  ctx: LowerContext,
): DefineKey | null {
  if (!(expr instanceof AstExprConstantString) || expr.quoteStyle === QuoteStyle.QuotedRaw) {
    return null;
  }
  const range = rangeOf(expr.location, ctx);
  const value = luauEscapedBytes(stripQuotes(ctx.read(range.from, range.to)));
  return { name: luauStringText(value), ...(value.raw ? { nameBytes: value.bytes } : {}) };
}

export function modifiersOf(
  propNode: SyntaxNodeLike,
  ctx: LowerContext,
): { scope: string; access: string } {
  const begin = findChildByName(propNode, "LuauPropertyDefinition_begin");
  const scopeNode = begin ? getDescendent("LuauScopeModifier", begin) : null;
  const accessNode = begin ? getDescendent("LuauAccessModifier", begin) : null;
  return {
    scope: scopeNode ? ctx.read(scopeNode.from, scopeNode.to).trim() : "",
    access: accessNode ? ctx.read(accessNode.from, accessNode.to).trim() : "",
  };
}

export const NOT_A_FIELD = "Expected a field here: `key = value`, `key { … }` or `(key) { … }`.";

export function skipSiblingThrough<N extends SyntaxNodeLike>(first: N, end: number): N {
  let last: SyntaxNodeLike = first;
  while (last.nextSibling && last.nextSibling.from < end) last = last.nextSibling;
  return last as N;
}

const UNSEPARATED_FIELDS = "Put `,` or `;` between fields written on the same line.";
const UNCLOSED_BLOCK =
  "This block is missing its closing `}`. Without it, every line up to the next `}`, the next `scene` or `branch`, or the end of the file is read as part of this block.";

export const lacksValueAfterColon = (field: SyntaxNodeLike): boolean =>
  unvaluedAnnotation(field) !== null || lastSignificantLeaf(field)?.name === "LuauStructInvalidColon";

export function reportUnseparated(at: SyntaxNode, ctx: LowerContext): void {
  ctx.diagnostics?.push({
    message: UNSEPARATED_FIELDS,
    severity: ErrorType.Error,
    source: makeSource(at.from, at.to, ctx),
  });
}

export function isReportedUnseparated(from: number, ctx: LowerContext): boolean {
  const line = ctx.lineNumber(from) + 1;
  const character = ctx.characterNumber(from) + 1;
  return !!ctx.diagnostics?.some(
    ({ message, source }) =>
      (message === UNSEPARATED_FIELDS || message === UNSEPARATED_ELEMENTS) &&
      source?.startLineNumber === line &&
      source.startCharacterNumber <= character &&
      (source.endLineNumber > line || source.endCharacterNumber > character),
  );
}

const endsAtType = (field: SyntaxNodeLike): boolean =>
  field.name === "LuauDefineOpenType" || unvaluedAnnotation(field) !== null;

export function fieldEndLine(field: SyntaxNodeLike, ctx: LowerContext): number {
  const { from, to } = field;
  const end = endsAtType(field) ? (lastSignificantLeaf(field) ?? field).to : to;
  return ctx.lineNumber(Math.max(from, from + ctx.read(from, end).trimEnd().length - 1));
}

export function reportUnclosedBlock(block: SyntaxNode, ctx: LowerContext): void {
  if (blockIsClosed(block)) return;
  const open = blockOpenBrace(block);
  ctx.diagnostics?.push({
    message: UNCLOSED_BLOCK,
    severity: ErrorType.Error,
    source: makeSource(open?.from ?? block.from, open?.to ?? block.from + 1, ctx),
  });
}
