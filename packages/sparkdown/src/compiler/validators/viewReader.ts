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

const scriptTexts = new WeakMap<readonly NodeView[], string>();

export function scriptReader(statements: readonly NodeView[]): (from: number, to: number) => string {
  let text = scriptTexts.get(statements);
  if (text === undefined) {
    const parts: string[] = [];
    let at = 0;
    for (const statement of statements) {
      if (statement.from > at) parts.push(" ".repeat(statement.from - at));
      parts.push(statement.text());
      at = statement.to;
    }
    text = parts.join("");
    scriptTexts.set(statements, text);
  }
  const whole = text;
  return (from, to) => whole.slice(from, to);
}
