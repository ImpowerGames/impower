import { type GrammarSyntaxNode } from "../types/GrammarSyntaxNode";
import { nextWithin } from "./nextWithin";

export const getDescendents = <N extends string, T extends N = N>(
  descendentTypeName: T | T[],
  parent: GrammarSyntaxNode<N>,
): GrammarSyntaxNode<N, T>[] => {
  const descendents = [];
  if (parent) {
    const cur = parent?.node.cursor();
    let depth = 0;
    do {
      if (
        typeof descendentTypeName === "string"
          ? cur.name === descendentTypeName
          : descendentTypeName.includes(cur.name as T)
      ) {
        descendents.push(cur.node as GrammarSyntaxNode<N, T>);
      }
      depth = nextWithin(cur, depth);
    } while (depth > 0);
  }
  return descendents;
};
