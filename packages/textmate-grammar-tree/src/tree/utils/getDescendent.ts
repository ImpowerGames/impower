import { type GrammarSyntaxNode } from "../types/GrammarSyntaxNode";
import { type SyntaxNodeLike } from "../types/SyntaxNodeLike";
import { nextWithin } from "./nextWithin";

export function getDescendent<N extends string, T extends N = N>(
  descendentTypeName: T | T[],
  parent: GrammarSyntaxNode<N>,
): GrammarSyntaxNode<N, T> | undefined;
export function getDescendent<V extends SyntaxNodeLike & { readonly cursor?: never }>(
  descendentTypeName: string | string[],
  parent: V,
): V | undefined;
export function getDescendent(
  descendentTypeName: string | string[],
  parent: SyntaxNodeLike,
): SyntaxNodeLike | undefined {
  const matches = (name: string) =>
    typeof descendentTypeName === "string"
      ? name === descendentTypeName
      : descendentTypeName.includes(name);
  if (!parent) {
    return undefined;
  }
  const syntax = parent as Partial<GrammarSyntaxNode<string>>;
  if (typeof syntax.cursor === "function") {
    const cur = syntax.cursor();
    let depth = 0;
    do {
      if (matches(cur.name)) {
        return cur.node;
      }
      depth = nextWithin(cur, depth);
    } while (depth > 0);
    return undefined;
  }
  let node = parent;
  let depth = 0;
  for (;;) {
    if (matches(node.name)) {
      return node;
    }
    let next = node.firstChild;
    if (next) {
      depth++;
    }
    while (!next && depth > 0) {
      next = node.nextSibling;
      if (!next) {
        node = node.parent!;
        depth--;
      }
    }
    if (!next) {
      return undefined;
    }
    node = next;
  }
}
