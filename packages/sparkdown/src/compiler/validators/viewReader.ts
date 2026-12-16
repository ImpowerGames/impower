import type { NodeView } from "./contracts";

export function viewReader(node: NodeView): (from: number, to: number) => string {
  const text = node.text();
  return (from, to) => text.slice(from - node.from, to - node.from);
}

export function statementReader(node: NodeView): (from: number, to: number) => string {
  let root = node;
  while (root.parent) root = root.parent;
  return viewReader(root);
}
