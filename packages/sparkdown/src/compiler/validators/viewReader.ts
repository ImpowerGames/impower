import type { NodeView, ScriptPlace } from "./contracts";

export function viewReader(node: NodeView): (from: number, to: number) => string {
  let text: string | undefined;
  return (from, to) => (text ??= node.text()).slice(from - node.from, to - node.from);
}

export function statementReader(node: NodeView): (from: number, to: number) => string {
  let root = node;
  while (root.parent) root = root.parent;
  return viewReader(root);
}

export function documentOrStatementReader(node: NodeView, place: ScriptPlace): (from: number, to: number) => string {
  let root = node;
  while (root.parent) root = root.parent;
  if (root.from === 0) return viewReader(root);
  let text: string | undefined;
  return (from, to) => (text ??= place.documentText()).slice(from, to);
}
