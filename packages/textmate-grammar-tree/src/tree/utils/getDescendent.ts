import { type GrammarSyntaxNode } from "../types/GrammarSyntaxNode";
import { type SyntaxNodeLike } from "../types/SyntaxNodeLike";

const following = (node: SyntaxNodeLike): SyntaxNodeLike | null => {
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
    while (cur.from <= parent.to) {
      if (matches(cur.name)) {
        return cur.node;
      }
      if (!cur.next()) {
        break;
      }
    }
    return undefined;
  }
  for (let cur: SyntaxNodeLike | null = parent; cur && cur.from <= parent.to; cur = following(cur)) {
    if (matches(cur.name)) {
      return cur;
    }
  }
  return undefined;
}
