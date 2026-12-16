import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";

export function nodeAt(within: SyntaxNodeLike, offset: number, side: -1 | 1): SyntaxNodeLike | null {
  const covers = (node: SyntaxNodeLike) =>
    side > 0 ? node.from <= offset && node.to > offset : node.from < offset && node.to >= offset;
  if (!covers(within)) return null;
  let node = within;
  for (;;) {
    let inner: SyntaxNodeLike | null = null;
    for (let child = node.firstChild; child && child.from <= offset; child = child.nextSibling) {
      if (covers(child)) {
        inner = child;
        break;
      }
    }
    if (!inner) return node;
    node = inner;
  }
}
