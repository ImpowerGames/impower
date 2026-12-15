import type { SyntaxNode, Tree } from "@lezer/common";

const patterns = new WeakMap<readonly string[], RegExp>();

const wordsOf = (keywords: readonly string[]): RegExp => {
  let pattern = patterns.get(keywords);
  if (!pattern) {
    pattern = new RegExp(`\\b(?:${keywords.join("|")})\\b`, "g");
    patterns.set(keywords, pattern);
  }
  return pattern;
};

export function findKeywordNodes(
  tree: Tree,
  text: string,
  keywords: readonly string[],
  matches: (node: SyntaxNode) => boolean,
): SyntaxNode[] {
  const found = new Map<number, SyntaxNode>();
  for (const { index } of text.matchAll(wordsOf(keywords))) {
    let outermost: SyntaxNode | undefined;
    for (let node: SyntaxNode | null = tree.resolve(index, 1); node; node = node.parent) {
      if (matches(node)) outermost = node;
    }
    if (outermost && !found.has(outermost.from)) found.set(outermost.from, outermost);
  }
  return [...found.values()].sort((a, b) => a.from - b.from);
}
