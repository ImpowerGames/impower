import { type GrammarSyntaxNode } from "../types/GrammarSyntaxNode";
import { nextWithin } from "./nextWithin";

export const getDescendentInsideParent = <
  N extends string,
  T extends N = N,
  P extends N = N,
>(
  descendentTypeName: T | T[],
  parentTypeName: P | P[],
  stack: GrammarSyntaxNode<N>[],
): GrammarSyntaxNode<N, T> | undefined => {
  const parentTypeNameArray =
    typeof parentTypeName === "string" ? [parentTypeName] : parentTypeName;
  for (const parentName of parentTypeNameArray) {
    const parent = stack.find((n) => n.name === parentName);
    if (parent) {
      const cur = parent?.node.cursor();
      let depth = 0;
      do {
        if (
          typeof descendentTypeName === "string"
            ? descendentTypeName === cur.name
            : descendentTypeName.includes(cur.name as T)
        ) {
          return cur.node as GrammarSyntaxNode<N, T>;
        }
        depth = nextWithin(cur, depth);
      } while (depth > 0);
    }
  }
  return undefined;
};
