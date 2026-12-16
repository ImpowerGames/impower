import type { SyntaxNode } from "@lezer/common";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { findFrom } from "./findFrom";
import { nodeNameSet } from "./nodeNameSet";

export const UNREAD_TOKENS: ReadonlySet<string> = nodeNameSet(["LuauUnreadName", "LuauUnreadCharacter", "LuauUnreadableCharacter", "LuauUnreadStatementMark", "LuauStrayCloser", "LuauTypeIntersectionLineOperator"]);

export function isUnreadTokenAt(anyNode: SyntaxNode, offset: number): boolean {
  let root = anyNode;
  while (root.parent) root = root.parent;
  return UNREAD_TOKENS.has(root.resolveInner(offset, 1).name);
}

export const containsUnreadToken = (node: SyntaxNodeLike): boolean =>
  findFrom(node, (inner) => UNREAD_TOKENS.has(inner.name)) !== null;
