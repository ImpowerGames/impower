import type { SyntaxNode } from "@lezer/common";
import type { NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { followingNode } from "@impower/textmate-grammar-tree/src/tree/utils/followingNode";

type NodeSpan = Pick<SyntaxNodeLike, "name" | "from" | "to">;

export function findFrom<N extends SyntaxNodeLike>(node: N, matches: (node: NodeSpan) => boolean): NodeOf<N> | null {
  const cursor = (node as Partial<SyntaxNode>).cursor?.();
  if (cursor) {
    do {
      if (matches(cursor)) return cursor.node as NodeOf<N>;
    } while (cursor.next() && cursor.from < node.to);
    return null;
  }
  let at: SyntaxNodeLike | null = node;
  do {
    if (matches(at)) return at as NodeOf<N>;
    at = followingNode(at);
  } while (at && at.from < node.to);
  return null;
}
