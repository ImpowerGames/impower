import type { NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { findChildByName } from "./cstTraversal";
import { defineBody, defineMemberContent, readsDefineStatement } from "./defineSyntax";
import { isLineContinuation, isSyntaxTrivia } from "./luauTreeHelpers";
import { nodeNameSet } from "./ruleNames";

export const FIELD_COLON = "Expected '=' when parsing field, got ':'";

type Mistake =
  | { kind: "unassigned"; valueIsName: boolean }
  | { kind: "colon"; colon: SyntaxNodeLike }
  | { kind: "split"; opener: "=" | "{" };

export type FieldForm = "value" | "block" | "either" | "unknown";

export interface UnassignedField<N extends SyntaxNodeLike> {
  keyFrom: number;
  key: SyntaxNodeLike;
  name: SyntaxNodeLike;
  last: NodeOf<N>;
  mistake: Mistake;
}

export interface FieldText {
  read: (from: number, to: number) => string;
  lineOf: (pos: number) => number;
}

interface WrittenKey {
  keyFrom: number;
  key: SyntaxNodeLike;
  name: SyntaxNodeLike;
  node: SyntaxNodeLike;
}

const STRING_ARGUMENTS = nodeNameSet(["LuauDoubleQuotedString", "LuauSingleQuotedString", "LuauMultilineString"]);

const BLOCKS = nodeNameSet(["LuauTable", "LuauDefineBlock"]);

const LINE_VALUES = nodeNameSet([
  "LuauAccessPath", "LuauNumericDecimal", "LuauNumericHex", "LuauNumericBinary",
  "LuauDoubleQuotedString", "LuauSingleQuotedString", "LuauMultilineString",
  "LuauInterpolatedString", "LuauBoolean", "LuauNil", "LuauArithmeticOperation",
  "LuauLengthOperation", "LuauLayout",
]);

const NAMES_OR_STRINGS = nodeNameSet([
  "LuauAccessPath", "LuauDoubleQuotedString", "LuauSingleQuotedString", "LuauMultilineString",
]);

const LINE_ENDS = nodeNameSet([
  "Newline", "LuauCommaSeparator", "LuauSemicolonSeparator", "LuauPropertyDefinition",
  "LuauDefineOpenMark", "LuauDefineBlock", "LuauLineComment", "LuauDocLineComment",
]);

const FIELD_STARTS = nodeNameSet(["LuauPropertyDefinition", "LuauDefineOpenMark", "LuauDefineBlock"]);

const isGap = (node: SyntaxNodeLike): boolean => node.from === node.to || isSyntaxTrivia(node);

function firstPart(node: SyntaxNodeLike | null): SyntaxNodeLike | null {
  let part = node;
  while (part && isGap(part)) part = part.nextSibling;
  return part;
}

const nextPart = (node: SyntaxNodeLike): SyntaxNodeLike | null => firstPart(node.nextSibling);

function pathParts(node: SyntaxNodeLike): SyntaxNodeLike[] {
  if (node.name !== "LuauAccessPath") return [];
  const content = findChildByName(node, "LuauAccessPath_content");
  const parts: SyntaxNodeLike[] = [];
  for (let part = content?.firstChild ?? null; part; part = part.nextSibling) {
    if (part.name === "LuauAccessPart" && part.firstChild) parts.push(part.firstChild);
  }
  return parts;
}

function loneName(node: SyntaxNodeLike): SyntaxNodeLike | null {
  const parts = pathParts(node);
  return parts.length === 1 && parts[0]!.name === "LuauVariable" ? parts[0]! : null;
}

function writtenKey(start: SyntaxNodeLike, { read, lineOf }: FieldText, config: boolean): WrittenKey | null {
  const name = loneName(start);
  if (name) {
    const next = read(name.from, name.to) === "declare" ? nextPart(start) : null;
    const declared = next && lineOf(next.from) === lineOf(name.to) ? loneName(next) : null;
    if (next && declared) return { keyFrom: name.from, key: declared, name: declared, node: next };
    return { keyFrom: name.from, key: name, name, node: start };
  }
  if (start.name === "LuauVariableDefinition") {
    const modifier = getDescendent(["LuauScopeModifier", "LuauAccessModifier"], start);
    const key = getDescendent("LuauVariableName", start);
    return modifier && key ? { keyFrom: (config ? key : modifier).from, key, name: key, node: start } : null;
  }
  if (start.name === "LuauIndexerLineContinuation" || start.name === "LuauParenthetical") {
    const text = getDescendent(["LuauParenthetical_content", "LuauDoubleQuotedString_content", "LuauSingleQuotedString_content"], start);
    return { keyFrom: start.from, key: start, name: text ?? start, node: start };
  }
  return null;
}

function openerOf(node: SyntaxNodeLike, { read }: FieldText): "=" | "{" | null {
  if (BLOCKS.has(node.name)) return "{";
  if (node.name !== "LuauAssignmentOperation") return null;
  const operator = getDescendent("LuauAssignmentOperator", node);
  return operator && read(operator.from, operator.to).trim() === "=" ? "=" : null;
}

function splitField<N extends SyntaxNodeLike>(
  start: N,
  text: FieldText,
  config: boolean,
): UnassignedField<N> | null {
  const written = writtenKey(start, text, config);
  const opening = written && nextPart(written.node);
  if (!written || !opening || text.lineOf(opening.from) === text.lineOf(written.key.to)) return null;
  const opener = openerOf(opening, text);
  if (!opener) return null;
  let last = opening;
  for (let next = nextPart(last); next && isLineContinuation(next); next = nextPart(last)) last = next;
  const { keyFrom, key, name } = written;
  return { keyFrom, key, name, last: last as NodeOf<N>, mistake: { kind: "split", opener } };
}

function followingOnLine(node: SyntaxNodeLike, { lineOf }: FieldText): SyntaxNodeLike | null {
  let next = node.nextSibling;
  while (next && isGap(next) && !LINE_ENDS.has(next.name)) next = next.nextSibling;
  return next && lineOf(next.from) === lineOf(node.from) ? next : null;
}

function onSameLine(node: SyntaxNodeLike, text: FieldText): SyntaxNodeLike | null {
  const next = followingOnLine(node, text);
  return next && !LINE_ENDS.has(next.name) ? next : null;
}

function lastOnLine(node: SyntaxNodeLike, text: FieldText): SyntaxNodeLike {
  let last = node;
  for (let next = onSameLine(last, text); next; next = onSameLine(last, text)) last = next;
  return last;
}

function stringCallField<N extends SyntaxNodeLike>(
  start: N,
  text: FieldText,
  config: boolean,
): UnassignedField<N> | null {
  const [call, ...rest] = pathParts(start);
  if (!call || rest.length > 0 || call.name !== "LuauFunctionCall" || (!config && onSameLine(start, text))) return null;
  const content = findChildByName(call, "LuauFunctionCall_content");
  const argument = firstPart(content?.firstChild ?? null);
  const key = getDescendent("LuauFunctionName", call);
  if (!key || !argument || !STRING_ARGUMENTS.has(argument.name)) return null;
  return {
    keyFrom: key.from,
    key,
    name: key,
    last: lastOnLine(start, text) as NodeOf<N>,
    mistake: { kind: "unassigned", valueIsName: true },
  };
}

function colonField<N extends SyntaxNodeLike>(start: N, text: FieldText): UnassignedField<N> | null {
  const [key, method] = pathParts(start);
  if (key?.name !== "LuauVariable" || !method) return null;
  const colon = getDescendent("LuauAccessorOperator", method);
  if (!colon || text.read(colon.from, colon.to) !== ":") return null;
  return {
    keyFrom: key.from,
    key,
    name: key,
    last: lastOnLine(start, text) as NodeOf<N>,
    mistake: { kind: "colon", colon },
  };
}

function unassignedField<N extends SyntaxNodeLike>(start: N, text: FieldText): UnassignedField<N> | null {
  const call = stringCallField(start, text, true) ?? colonField(start, text);
  if (call) return call;
  const key = loneName(start);
  const value = key && onSameLine(start, text);
  if (!value || !LINE_VALUES.has(value.name)) return null;
  if (value.name === "LuauArithmeticOperation" && value.from === key.to) return null;
  if (text.read(key.from, key.to) === "declare") return null;
  return {
    keyFrom: key.from,
    key,
    name: key,
    last: lastOnLine(value, text) as NodeOf<N>,
    mistake: { kind: "unassigned", valueIsName: NAMES_OR_STRINGS.has(value.name) },
  };
}

function bareField<N extends SyntaxNodeLike>(
  start: N,
  text: FieldText,
  isField: (key: string) => boolean,
): UnassignedField<N> | null {
  const key = loneName(start);
  if (!key || !isField(text.read(key.from, key.to))) return null;
  const next = followingOnLine(start, text);
  if (next && (!LINE_ENDS.has(next.name) || FIELD_STARTS.has(next.name))) return null;
  return { keyFrom: key.from, key, name: key, last: start as NodeOf<N>, mistake: { kind: "unassigned", valueIsName: false } };
}

export function bodyFieldWithoutAssignment<N extends SyntaxNodeLike>(
  start: N,
  text: FieldText,
  config: boolean,
): UnassignedField<N> | null {
  const field = splitField(start, text, config) ?? (config ? unassignedField(start, text) : stringCallField(start, text, false));
  return field && readsDefineStatement(start, text.read) ? field : null;
}

export function bodyFieldsWithoutAssignment(define: SyntaxNodeLike, text: FieldText): UnassignedField<SyntaxNodeLike>[] {
  const found: UnassignedField<SyntaxNodeLike>[] = [];
  const bracedBody = defineBody(define) !== null;
  for (let child = defineMemberContent(define)?.firstChild ?? null; child; child = child.nextSibling) {
    if (isGap(child) || (!bracedBody && text.lineOf(child.from) === text.lineOf(define.from))) continue;
    const field = bodyFieldWithoutAssignment(child, text, false);
    if (!field) continue;
    found.push(field);
    child = field.last;
  }
  return found;
}

export function blockFieldWithoutAssignment<N extends SyntaxNodeLike>(
  start: N,
  text: FieldText,
  config: boolean,
  isField: (key: string) => boolean = () => false,
): UnassignedField<N> | null {
  const split = splitField(start, text, config);
  if (config) return split ?? unassignedField(start, text) ?? bareField(start, text, isField);
  return split?.mistake.kind === "split" && split.mistake.opener === "=" ? split : null;
}
