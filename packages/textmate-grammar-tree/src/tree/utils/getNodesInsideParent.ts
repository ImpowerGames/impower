import { type GrammarSyntaxNode } from "../types/GrammarSyntaxNode";
import { nextWithin } from "./nextWithin";

export const getNodesInsideParent = <
  N extends string,
  T extends N = N,
  P extends N = N,
>(
  targetTypeName: T | T[],
  parentTypeName: P | P[],
  stack: GrammarSyntaxNode<N>[],
): GrammarSyntaxNode<N, T>[] => {
  const matches: GrammarSyntaxNode<N, T>[] = [];
  const parent = stack.find((n) =>
    typeof parentTypeName === "string"
      ? n.name === parentTypeName
      : parentTypeName.includes(n.name as P),
  );
  if (parent) {
    const cur = parent?.node.cursor();
    let depth = 0;
    do {
      if (
        typeof targetTypeName === "string"
          ? targetTypeName === cur.name
          : targetTypeName.includes(cur.name as T)
      ) {
        matches.push(cur.node as GrammarSyntaxNode<N, T>);
      }
      depth = nextWithin(cur, depth);
    } while (depth > 0);
  }
  return matches;
};
