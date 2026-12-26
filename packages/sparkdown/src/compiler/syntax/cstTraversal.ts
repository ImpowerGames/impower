import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import type { SyntaxNode, SyntaxNodeRef, Tree } from "@lezer/common";
import { followingNode } from "@impower/textmate-grammar-tree/src/tree/utils/followingNode";

export const traverse = <T>(
  obj: T,
  process: (fieldPath: string, fieldValue: any) => void,
  shouldProcess?: (fieldPath: string, fieldValue: any) => boolean,
  fieldPath: string = "",
) => {
  if (obj) {
    for (const [k, v] of Object.entries(obj)) {
      const path = fieldPath ? `${fieldPath}.${k}` : k;
      if (typeof v === "object" && v && !("$type" in v) && !("$name" in v)) {
        if (Array.isArray(v)) {
          process(path, v);
          traverse(v, process, shouldProcess, path);
        } else if (v && Object.keys(v).length === 0) {
          process(path, v);
        } else if (shouldProcess?.(path, v)) {
          process(path, v);
        } else {
          traverse(v, process, shouldProcess, path);
        }
      } else {
        process(path, v);
      }
    }
  }
};

const ERROR_NODES: ReadonlySet<string> = new Set(["ERROR_UNRECOGNIZED", "ERROR_INCOMPLETE"]);

export const isErrorNode = (node: Pick<SyntaxNodeLike, "name">): boolean => ERROR_NODES.has(node.name);

export function ancestorMatching(
  node: { parent?: any } | undefined,
  names: ReadonlySet<string>,
  max = 10,
): any {
  let cur = node?.parent;
  for (let depth = 0; depth < max && cur; depth++) {
    if (names.has(cur.name)) return cur;
    cur = cur.parent;
  }
  return null;
}

export function hasAncestorNamed(node: SyntaxNodeLike, names: ReadonlySet<string>): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (names.has(parent.name)) return true;
  }
  return false;
}

export function findChildByName<N extends SyntaxNodeLike>(parent: N, name: string): NodeOf<N> | null {
  let child = (parent as unknown as LinkedNode).firstChild;
  while (child) {
    if (child.name === name) return child as NodeOf<N>;
    child = child.nextSibling;
  }
  return null;
}

type NodeSpan = Pick<SyntaxNodeLike, "name" | "from" | "to">;

export function findFrom<N extends SyntaxNodeLike>(node: N, matches: (node: NodeSpan) => boolean): NodeOf<N> | null {
  const cursor = (node as Partial<SyntaxNode>).cursor?.();
  if (cursor) {
    do {
      if (matches(cursor)) return cursor.node as NodeOf<N>;
    } while (cursor.next() && cursor.from < node.to);
    return null;
  }
  let at: SyntaxNodeLike | null = node;
  do {
    if (matches(at)) return at as NodeOf<N>;
    at = followingNode(at);
  } while (at && at.from < node.to);
  return null;
}

export const firstDescendant = <N extends SyntaxNodeLike>(
  node: N,
  names: ReadonlySet<string>,
): NodeOf<N> | null => findFrom(node, (n) => names.has(n.name));

export function nodeAt(within: SyntaxNodeLike, offset: number, side: -1 | 1): SyntaxNodeLike | null {
  const covers = (node: SyntaxNodeLike) =>
    side > 0 ? node.from <= offset && node.to > offset : node.from < offset && node.to >= offset;
  if (!covers(within)) return null;
  let node = within;
  for (;;) {
    let inner: SyntaxNodeLike | null = null;
    for (let child = node.firstChild; child && child.from <= offset; child = child.nextSibling) {
      if (covers(child)) {
        inner = child;
        break;
      }
    }
    if (!inner) return node;
    node = inner;
  }
}

export function eachNodeTouching(
  tree: Tree,
  from: number,
  to: number,
  enter: (nodeRef: SyntaxNodeRef) => boolean | void,
  leave?: (nodeRef: SyntaxNodeRef) => void,
): void {
  if (tree.length < from) return;
  const cursor = tree.cursor();
  for (;;) {
    let entered = cursor.from <= to && enter(cursor) !== false;
    if (entered && cursor.childAfter(from - 1)) continue;
    for (;;) {
      if (entered) leave?.(cursor);
      if (cursor.from <= to && cursor.nextSibling()) break;
      if (!cursor.parent()) return;
      entered = true;
    }
  }
}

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

export const firstEndingAtOrAfter = (nodes: readonly Pick<SyntaxNode, "to">[], at: number): number => {
  let lo = 0;
  let hi = nodes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (nodes[mid]!.to < at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

const childLists = new WeakMap<SyntaxNode, readonly SyntaxNode[]>();

export const childrenOf = (node: SyntaxNode): readonly SyntaxNode[] => {
  let children = childLists.get(node);
  if (!children) {
    const found: SyntaxNode[] = [];
    for (let child = node.firstChild; child; child = child.nextSibling) found.push(child);
    children = found;
    childLists.set(node, children);
  }
  return children;
};

export const innermostNodeAt = (tree: Tree, offset: number): SyntaxNode => {
  let node = tree.topNode;
  let children = topLevelNodes(tree);
  for (;;) {
    const child = children[firstEndingAtOrAfter(children, offset + 1)];
    if (!child || child.from > offset) return node;
    node = child;
    children = childrenOf(child);
  }
};

export const isStatement = (node: SyntaxNodeLike): boolean =>
  (node.parent as Partial<SyntaxNode> | null)?.type?.isTop === true;

export const isTopLevelNode = (node: SyntaxNodeLike): boolean => node.parent === null || isStatement(node);

export const parentInStatement = <N extends SyntaxNodeLike>(node: N): NodeOf<N> | null =>
  isTopLevelNode(node) ? null : (node.parent as NodeOf<N>);

export const statementHolding = (node: SyntaxNode): SyntaxNode | null => {
  let at = node;
  while (!isTopLevelNode(at)) at = at.parent!;
  return at.parent ? at : null;
};

const treeOf = (node: SyntaxNode): Tree => {
  let root = node;
  while (root.parent) root = root.parent;
  return root.tree!;
};

export const statementPlace = (statement: SyntaxNode): { nodes: readonly SyntaxNode[]; index: number } => {
  const nodes = topLevelNodes(treeOf(statement));
  const { name, from, to } = statement;
  for (let index = firstEndingAtOrAfter(nodes, to); nodes[index]?.to === to; index++) {
    if (nodes[index]!.from === from && nodes[index]!.name === name) return { nodes, index };
  }
  throw new Error(`${name} at ${from}:${to} is not a statement of its script`);
};

export const nodeAfter = <N extends SyntaxNodeLike>(node: N): NodeOf<N> | null => node.nextSibling as NodeOf<N> | null;

export const nodeBefore = <N extends SyntaxNodeLike>(node: N): NodeOf<N> | null => node.prevSibling as NodeOf<N> | null;

export function* statementsFrom(tree: Tree, at: number): Generator<SyntaxNode, void> {
  for (let node = tree.topNode.childAfter(at - 1); node; node = nodeAfter(node)) yield node;
}

export const statementStartingAt = (tree: Tree, from: number, name: string): SyntaxNode | null => {
  const node = tree.topNode.childAfter(from);
  return node?.from === from && node.name === name ? node : null;
};

export function nodePast<N extends SyntaxNodeLike>(node: N): NodeOf<N> | null {
  for (let at: SyntaxNodeLike | null = node; at; at = parentInStatement(at)) {
    const next = nodeAfter(at);
    if (next) return next as NodeOf<N>;
  }
  return null;
}

export const nodesBeside = (node: SyntaxNode): readonly SyntaxNode[] => {
  if (isStatement(node)) return topLevelNodes(treeOf(node));
  return node.parent ? childrenOf(node.parent) : [node];
};

export const readSkipping = (
  node: SyntaxNode,
  read: (from: number, to: number) => string,
  skipped: (descendant: SyntaxNode) => boolean,
  replaced?: (descendant: SyntaxNode) => string,
): string => {
  let text = "";
  let pos = node.from;
  const visit = (parent: SyntaxNode) => {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (skipped(child)) {
        text += read(pos, child.from);
        text += replaced?.(child) ?? "";
        pos = child.to;
      } else {
        visit(child);
      }
    }
  };
  visit(node);
  return text + read(pos, node.to);
};
