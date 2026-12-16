import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { isTrivia } from "../lint/luauTree";
import { findChildByName } from "./findChildByName";
import { findFrom } from "./findFrom";

const holdsEndKeyword = (node: SyntaxNodeLike): boolean =>
  findFrom(node, (inner) => inner.name === "LuauEndKeyword") !== null;

export function isDefineMethodCall(node: SyntaxNodeLike, lineOf: (pos: number) => number): boolean {
  if (node.name !== "LuauMethodDefinition") return false;
  const end = findChildByName(node, "LuauMethodDefinition_end");
  if (end && holdsEndKeyword(end)) return false;
  const content = findChildByName(node, "LuauMethodDefinition_content");
  if (!content) return true;
  const headerLine = lineOf(node.from);
  const holdsLaterToken = (n: SyntaxNodeLike): boolean => {
    if (!n.firstChild) return !isTrivia(n) && lineOf(n.from) > headerLine;
    for (let child: SyntaxNodeLike | null = n.firstChild; child; child = child.nextSibling) {
      if (holdsLaterToken(child)) return true;
    }
    return false;
  };
  for (let child = content.firstChild; child; child = child.nextSibling) {
    if (!HEADER_PARTS.has(child.name) && holdsLaterToken(child)) return false;
  }
  return true;
}

const HEADER_PARTS: ReadonlySet<string> = new Set([
  "LuauFunctionParameters",
  "LuauFunctionReturnType",
  "LuauFunctionReturnMissingType",
]);
