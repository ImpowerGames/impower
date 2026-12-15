import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";

export function findChildByName<N extends SyntaxNodeLike>(parent: N, name: string): NodeOf<N> | null {
  let child = (parent as unknown as LinkedNode).firstChild;
  while (child) {
    if (child.name === name) return child as NodeOf<N>;
    child = child.nextSibling;
  }
  return null;
}
