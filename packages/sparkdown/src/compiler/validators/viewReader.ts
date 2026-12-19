import { findFrom } from "../syntax/cstTraversal";
import { configDefineBodyKindAround } from "../syntax/defineSyntax";
import { isExplicitRuleName } from "../syntax/ruleNames";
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

export function childNamed(node: NodeView, name: string): NodeView | null {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (isExplicitRuleName(child.name, name)) return child;
  }
  return null;
}

export const firstDescendant = (node: NodeView, names: ReadonlySet<string>): NodeView | null =>
  findFrom(node, (n) => names.has(n.name));

export function hasAncestorNamed(node: NodeView, names: ReadonlySet<string>): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (names.has(parent.name)) return true;
  }
  return false;
}

export function inPlainDefineParenKey(node: NodeView): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.name === "LuauDefineParenKeyText") {
      return !configDefineBodyKindAround(parent, statementReader(node));
    }
  }
  return false;
}
