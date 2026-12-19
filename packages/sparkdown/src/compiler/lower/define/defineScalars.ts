import type { NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { storyTextData, storyTextOf } from "../../../display/storyParts";
import { ErrorType } from "../../../inkjs/compiler/Parser/ErrorType";
import { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { NumberExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NumberExpression";
import {
  ObjectExpression,
  ObjectExpressionEntry,
  type ObjectExpressionKey,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import { StringExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/StringExpression";
import { Text } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import { VariableReference } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableReference";
import { luauStringText } from "../../../program/luauBytes";
import { setStructField } from "../../../runtime/StructDefinition";
import { isDefineMember } from "../../syntax/defineSyntax";
import { luauEscapedBytes, processLuauEscapes, stripQuotes } from "../../syntax/literals";
import { isTrivia as isLuauTrivia } from "../../syntax/luauTreeHelpers";
import { isExplicitRuleName, nodeNameSet } from "../../syntax/ruleNames";
import {
  AstExpr,
  AstExprBinary,
  AstExprCall,
  AstExprConstantBool,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprFunction,
  AstExprGroup,
  AstExprSparkdownInterpString,
  AstExprSparkdownRegex,
  AstExprSparkdownStoryText,
  AstExprTable,
  AstExprUnary,
  BinaryOp,
  QuoteStyle,
  UnaryOp,
} from "../../typecheck/Ast";
import type { LowerContext } from "../context";
import { findChildByName } from "../display/alternators";
import { PartsExpression, pieceObjects, staticStoryParts } from "../display/partObjects";
import { containerValueNodes, pathNames } from "../expression/lowerExpression";
import { staticStoryText } from "../expression/lowerStoryText";
import { rangeOf, readExpressionAst, readPlainValueAst, type LuauSource } from "../luau/luauAst";
import { isTrivia, makeSource } from "../validation/validateDefineStructure";
import { blockIsClosed, blockOpenBrace } from "./structSource";

export class ConfigVariable {
  constructor(readonly expression: Expression) {}
}

export function withoutVariables(value: Record<string, unknown>): Record<string, unknown>;
export function withoutVariables(value: unknown): unknown;
export function withoutVariables(value: unknown): unknown {
  if (Array.isArray(value)) {
    let copy: unknown[] | null = null;
    for (let index = 0; index < value.length; index += 1) {
      const item: unknown = value[index];
      const kept = item instanceof ConfigVariable ? undefined : withoutVariables(item);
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
    const kept = item instanceof ConfigVariable ? undefined : withoutVariables(item);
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

const BARE_NUMBERS = nodeNameSet(["LuauNumericDecimal", "LuauNumericHex", "LuauNumericBinary"]);

function bareContentChildren(node: SyntaxNode): SyntaxNode[] {
  const children: SyntaxNode[] = [];
  const content = node.getChild(`${node.name}_content`);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (!isLuauTrivia(child)) children.push(child);
  }
  return children;
}

function isDottedName(node: SyntaxNode): boolean {
  if (node.name !== "LuauAccessPath") return false;
  const parts = bareContentChildren(node);
  return (
    parts.length > 0 &&
    parts.every(
      (part, i) =>
        part.name === "LuauAccessPart" &&
        part.getChild(i === 0 ? "LuauVariable" : "LuauPropertyAccessor") !== null,
    )
  );
}

function isBareNumber(node: SyntaxNode): boolean {
  if (BARE_NUMBERS.has(node.name)) return true;
  if (node.name !== "LuauArithmeticOperation") return false;
  const [operator, operand, ...rest] = bareContentChildren(node);
  return (
    rest.length === 0 &&
    operator?.name === "LuauArithmeticOperator" &&
    !!operand &&
    BARE_NUMBERS.has(operand.name)
  );
}

export function oneLineValueNeedsBrackets(valueNodes: readonly SyntaxNode[]): boolean {
  const values = valueNodes.filter((node) => !isLuauTrivia(node));
  if (values.length !== 1) return values.length > 1;
  const [value] = values as [SyntaxNode];
  return !(value.name === "LuauParenthetical" || isDottedName(value) || isBareNumber(value));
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

function isNonScalarLuauExpr(expr: AstExpr): boolean {
  return (
    expr instanceof AstExprSparkdownRegex ||
    expr instanceof AstExprTable ||
    expr instanceof AstExprCall ||
    expr instanceof AstExprFunction ||
    (expr instanceof AstExprBinary && expr.op === BinaryOp.Concat) ||
    pathNames(expr)?.length === 2
  );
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
    return processLuauEscapes(stripQuotes(text));
  }
  if (expr instanceof AstExprSparkdownStoryText) {
    const parts = staticStoryText(expr, ctx);
    return parts && !parts.some((part) => part.kind === "directive")
      ? storyTextData(parts)
      : undefined;
  }
  if (expr instanceof AstExprConstantBool) return expr.value;
  if (expr instanceof AstExprConstantNumber) {
    return expr.malformed ? text : expr.value;
  }
  if (
    expr instanceof AstExprUnary &&
    expr.op === UnaryOp.Minus &&
    expr.expr instanceof AstExprConstantNumber &&
    !expr.expr.malformed
  ) {
    return -expr.expr.value;
  }
  return isNonScalarLuauExpr(expr) ? undefined : text;
}

export function coerceScalarLiteral(value: DefineValue | null, ctx: LowerContext): unknown {
  if (!value) return undefined;
  const first = value.nodes[0];
  const last = value.nodes[value.nodes.length - 1];
  if (!first || !last) return undefined;
  if (ctx.lineNumber(first.from) !== ctx.lineNumber(last.to)) return undefined;
  if (!value.isLuau) return ctx.read(first.from, last.to).trim();
  return coerceLuauScalarExpr(value.expr, ctx);
}

export const nameExpression = (name: string, bytes?: Uint8Array): StringExpression =>
  new StringExpression([bytes ? Text.ofBytes({ bytes, raw: true }) : new Text(name)]);

function structRefPath(expr: VariableReference): [string, string] | null {
  const path = expr.path;
  if (path.length === 1) return ["", path[0] ?? ""];
  if (path.length === 2) return [path[0] ?? "", path[1] ?? ""];
  return null;
}

function contextKey(key: ObjectExpressionKey): string | null {
  if (typeof key === "number") return String(key);
  if (typeof key === "string") return key;
  return key instanceof StringExpression && key.isSingleString ? key.toString() : null;
}

export function holdsStructRef(expr: Expression | null): boolean {
  if (expr instanceof VariableReference) return structRefPath(expr) !== null;
  return (
    expr instanceof ObjectExpression &&
    expr.entries.some((entry) => holdsStructRef(entry.value))
  );
}

export function withStructRefs(expr: Expression | null): Expression | null {
  if (expr instanceof NumberExpression) {
    return new NumberExpression(expr.value, expr.subtype);
  }
  if (expr instanceof StringExpression) {
    return expr.isSingleString ? nameExpression(expr.toString(), expr.bytes ?? undefined) : null;
  }
  if (expr instanceof PartsExpression) {
    const parts = staticStoryParts(expr);
    return parts ? new PartsExpression(pieceObjects(parts)) : null;
  }
  if (expr instanceof VariableReference) {
    const path = structRefPath(expr);
    return (
      path &&
      new ObjectExpression([
        new ObjectExpressionEntry("$type", nameExpression(path[0])),
        new ObjectExpressionEntry("$name", nameExpression(path[1])),
      ])
    );
  }
  if (expr instanceof ObjectExpression) {
    const entries: ObjectExpressionEntry[] = [];
    for (const entry of expr.entries) {
      const key = entry.key instanceof Expression ? withStructRefs(entry.key) : entry.key;
      const value = withStructRefs(entry.value);
      if (
        !(key instanceof StringExpression || typeof key === "string" || typeof key === "number") ||
        !value
      ) {
        return null;
      }
      entries.push(new ObjectExpressionEntry(key, value));
    }
    return new ObjectExpression(entries, expr.spreadsLast);
  }
  return null;
}

export function expressionToContextValue(expr: Expression | null): unknown {
  if (!expr) return undefined;
  if (expr instanceof NumberExpression) return expr.value;
  if (expr instanceof StringExpression) return expr.isSingleString ? expr.toString() : undefined;
  if (expr instanceof PartsExpression) {
    const parts = staticStoryParts(expr);
    return parts && !parts.some((part) => part.kind === "directive")
      ? storyTextData(parts)
      : undefined;
  }
  if (expr instanceof VariableReference) {
    const path = structRefPath(expr);
    return path ? { $type: path[0], $name: path[1] } : undefined;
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

export const VALUE_ENDS = nodeNameSet([
  "LuauDefineBlock",
  "LuauCommaSeparator",
  "LuauSemicolonSeparator",
]);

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

const OWN_OPERATION_NAMES: (
  | "LuauAssignmentOperation"
  | "LuauSparkdownExplicitAssignmentOperation"
  | "LuauPropertyColonOperation"
)[] = [
  "LuauAssignmentOperation",
  "LuauSparkdownExplicitAssignmentOperation",
  "LuauPropertyColonOperation",
];
const OWN_OPERATIONS = nodeNameSet(OWN_OPERATION_NAMES);

function ownAssignmentOperation(content: SyntaxNodeLike): SyntaxNodeLike | null {
  for (let child = content.firstChild; child; child = child.nextSibling) {
    if (OWN_OPERATIONS.has(child.name)) return child;
    if (child.name === "LuauDefineBlockAssignment") return null;
    const inner: SyntaxNodeLike | undefined = getDescendent(OWN_OPERATION_NAMES, child);
    if (inner) return inner;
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
  const own = findChildByName(propNode, "LuauPropertyDefinition_content");
  const opNode = (own && ownAssignmentOperation(own)) ?? undefined;
  const valueNodes = (opNode ? containerValueNodes(opNode) : []) as NodeOf<N>[];
  const candidates = [...valueNodes];
  for (let next = propNode.nextSibling; next; next = next.nextSibling) {
    if (opNode && next.to <= opNode.to) continue;
    if (isDefineMember(next) || VALUE_ENDS.has(next.name)) break;
    candidates.push(next as NodeOf<N>);
  }
  const plain = valueNodes.some((node) => !isTrivia(node))
    ? readPlainValueAst(candidates, ctx)
    : null;
  if (plain) return { opNode: opNode as NodeOf<N> | undefined, consumed: valueNodes, reading: plain };
  const continued = readExpressionAst(candidates, ctx);
  const end = continued ? rangeOf(continued.expr.location, ctx).to : propNode.to;
  const consumed = end <= propNode.to ? valueNodes : candidates.filter((node) => node.from < end);
  const trailing = candidates.slice(consumed.length);
  const whole =
    trailing.length === 0 ||
    (continued !== null && continued.source.errors.length === 0 && trailing.every(isTrivia));
  return {
    opNode: opNode as NodeOf<N> | undefined,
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

const UNSEPARATED_FIELDS = "Put `,` or `;` between fields written on the same line.";
const UNCLOSED_BLOCK =
  "This block is missing its closing `}`. Without it, every line up to the next `}`, the next `scene` or `branch`, or the end of the file is read as part of this block.";

export function reportUnseparated(at: SyntaxNode, ctx: LowerContext): void {
  ctx.diagnostics?.push({
    message: UNSEPARATED_FIELDS,
    severity: ErrorType.Error,
    source: makeSource(at.from, at.to, ctx),
  });
}

export function fieldEndLine(from: number, to: number, ctx: LowerContext): number {
  return ctx.lineNumber(Math.max(from, from + ctx.read(from, to).trimEnd().length - 1));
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
