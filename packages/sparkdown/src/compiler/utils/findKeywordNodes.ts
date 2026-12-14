import type { SyntaxNode, Tree } from "@lezer/common";

export function findKeywordNodes(
  tree: Tree,
  text: string,
  keywords: readonly string[],
  matches: (node: SyntaxNode) => boolean,
): SyntaxNode[] {
  const found = new Map<number, SyntaxNode>();
  for (const keyword of keywords) {
    if (!keyword) continue;
    for (let at = text.indexOf(keyword); at >= 0; at = text.indexOf(keyword, at + 1)) {
      let outermost: SyntaxNode | undefined;
      for (let node: SyntaxNode | null = tree.resolve(at, 1); node; node = node.parent) {
        if (matches(node)) outermost = node;
      }
      if (outermost && !found.has(outermost.from)) found.set(outermost.from, outermost);
    }
  }
  return [...found.values()].sort((a, b) => a.from - b.from);
}
