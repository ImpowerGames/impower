import type { SyntaxNode, Tree } from "@lezer/common";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";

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

export const isTopLevelNode = (node: SyntaxNodeLike): boolean =>
  node.parent === null || (node.parent as Partial<SyntaxNode>).type?.isTop === true;
