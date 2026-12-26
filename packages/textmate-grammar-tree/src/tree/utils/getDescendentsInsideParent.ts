import { type GrammarSyntaxNode } from "../types/GrammarSyntaxNode";
import { nextWithin } from "./nextWithin";

export const getDescendentsInsideParent = <
  N extends string,
  T extends N = N,
  P extends N = N,
>(
  descendentTypeName: T,
  parentTypeName: P,
  stack: GrammarSyntaxNode<N>[],
): GrammarSyntaxNode<N, T>[] => {
  const parent = stack.find((n) => n.name === parentTypeName);
  const result: GrammarSyntaxNode<N, T>[] = [];
  if (parent) {
    const cur = parent?.node.cursor();
    let depth = 0;
    do {
      if (cur.name === descendentTypeName) {
        result.push(cur.node as GrammarSyntaxNode<N, T>);
      }
      depth = nextWithin(cur, depth);
    } while (depth > 0);
  }
  return result;
};
