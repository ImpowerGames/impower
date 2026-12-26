import { type SyntaxNode, Tree, TreeBuffer } from "@lezer/common";
import { nextWithin } from "@impower/textmate-grammar-tree/src/tree/utils/nextWithin";

const sameBuffer = (a: TreeBuffer, b: TreeBuffer): boolean =>
  a.set === b.set && a.buffer.length === b.buffer.length && a.buffer.every((value, i) => value === b.buffer[i]);

export const sameTree = (a: Tree | TreeBuffer, b: Tree | TreeBuffer): boolean => {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  if (a instanceof TreeBuffer || b instanceof TreeBuffer) {
    return a instanceof TreeBuffer && b instanceof TreeBuffer && sameBuffer(a, b);
  }
  return (
    a.type === b.type &&
    a.children.length === b.children.length &&
    a.children.every((child, i) => a.positions[i] === b.positions[i] && sameTree(child, b.children[i]!))
  );
};

export const sameNodes = (a: SyntaxNode, b: SyntaxNode, shift = 0): boolean => {
  if (a.from + shift !== b.from) return false;
  if (a.tree && b.tree) return sameTree(a.tree, b.tree);
  const left = a.cursor();
  const right = b.cursor();
  let depth = 0;
  do {
    if (left.type !== right.type || left.from + shift !== right.from || left.to + shift !== right.to) return false;
    const next = nextWithin(left, depth);
    if (next !== nextWithin(right, depth)) return false;
    depth = next;
  } while (depth > 0);
  return true;
};
