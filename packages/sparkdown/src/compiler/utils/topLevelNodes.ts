import type { SyntaxNode, Tree } from "@lezer/common";

const listed = new WeakMap<Tree, readonly SyntaxNode[]>();

export const topLevelNodes = (tree: Tree): readonly SyntaxNode[] => {
  let nodes = listed.get(tree);
  if (!nodes) {
    const found: SyntaxNode[] = [];
    const cursor = tree.cursor();
    if (cursor.firstChild()) {
      do {
        found.push(cursor.node);
      } while (cursor.nextSibling());
    }
    nodes = found;
    listed.set(tree, nodes);
  }
  return nodes;
};
