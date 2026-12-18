import type { SyntaxNode, Tree } from "@lezer/common";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";

const listed = new WeakMap<Tree, readonly SyntaxNode[]>();
const bounded = new WeakMap<Tree, Int32Array>();

export const TOP_LEVEL_BOUND = 3;

const list = (tree: Tree): void => {
  const found: SyntaxNode[] = [];
  const bounds: number[] = [];
  const cursor = tree.cursor();
  if (cursor.firstChild()) {
    do {
      found.push(cursor.node);
      bounds.push(cursor.from, cursor.to, cursor.type.id);
    } while (cursor.nextSibling());
  }
  listed.set(tree, found);
  bounded.set(tree, Int32Array.from(bounds));
};

export const topLevelNodes = (tree: Tree): readonly SyntaxNode[] => {
  if (!listed.has(tree)) list(tree);
  return listed.get(tree)!;
};

export const topLevelBounds = (tree: Tree): Int32Array => {
  if (!bounded.has(tree)) list(tree);
  return bounded.get(tree)!;
};

export const isTopLevelNode = (node: SyntaxNodeLike): boolean =>
  node.parent === null || (node.parent as Partial<SyntaxNode>).type?.isTop === true;
