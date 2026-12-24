import { type SyntaxNodeLike } from "../types/SyntaxNodeLike";

export const followingNode = (node: SyntaxNodeLike): SyntaxNodeLike | null => {
  if (node.firstChild) {
    return node.firstChild;
  }
  for (let at: SyntaxNodeLike | null = node; at; at = at.parent) {
    if (at.nextSibling) {
      return at.nextSibling;
    }
  }
  return null;
};
