import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { findFrom } from "../../syntax/cstTraversal";
import { lastSignificantLeaf } from "./significantLeaf";

export const TRIVIA_BEFORE_STATEMENT: ReadonlySet<string> = new Set([
  "Newline",
  "ExtraWhitespace",
  "Whitespace",
  "OptionalWhitespace",
  "LuauComment",
  "LuauLineComment",
  "LuauBlockComment",
  "LuauDocLineComment",
]);

export function followsMissingValue(
  start: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): boolean {
  let prev = start.prevSibling;
  while (prev && TRIVIA_BEFORE_STATEMENT.has(prev.name)) prev = prev.prevSibling;
  if (!prev || !VALUE_TAKING_STATEMENTS.has(prev.name)) return false;
  const last = lastSignificantLeaf(prev);
  if (!last) return false;
  return VALUE_EXPECTED_TOKENS.has(read(last.from, last.to).trim());
}

const VALUE_TAKING_STATEMENTS: ReadonlySet<string> = new Set([
  "LuauVariableDefinition",
  "LuauSparkdownVariableDefinition",
  "LuauReassignment",
  "LuauAssignmentOperation",
  "LuauSparkdownAssignmentOperation",
  "LuauReturnStatement",
  "LuauPropertyDefinition",
]);

export const VALUE_EXPECTED_TOKENS: ReadonlySet<string> = new Set([
  "then", "else", "elseif", "and", "or", "not", "in",
  "=", ",", "(", "[", "{", "+", "-", "*", "/", "%", "^", "#", "<", ">", "..",
  "+=", "-=", "*=", "/=", "//=", "%=", "^=", "..=", "==", "~=", "<=", ">=", "//",
]);

export function followsDanglingDot(
  start: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): boolean {
  let prev = start.prevSibling;
  while (prev && TRIVIA_BEFORE_STATEMENT.has(prev.name)) prev = prev.prevSibling;
  if (!prev) return false;
  const { to } = prev;
  return findFrom(prev, (node) => node.name === "LuauDanglingAccessor" && read(node.to, to).trim() === "") !== null;
}
