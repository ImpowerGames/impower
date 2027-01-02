import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import type { SyntaxNode, SyntaxNodeRef, Tree, TreeCursor } from "@lezer/common";
import { followingNode } from "@impower/textmate-grammar-tree/src/tree/utils/followingNode";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";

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

const closerOf = <N extends SyntaxNodeLike>(node: N, name: string): NodeOf<N> | null => {
  const endNode = findChildByName(node as unknown as LinkedNode, `${node.name}_end`);
  if (!endNode || endNode.from === endNode.to) return null;
  return (getDescendent([name, "TextAfterKeyword"], endNode) as NodeOf<N> | undefined) ?? null;
};

export const untilKeywordOf = <N extends SyntaxNodeLike>(repeat: N): NodeOf<N> | null => closerOf(repeat, "LuauUntilKeyword");

export const endKeywordOf = <N extends SyntaxNodeLike>(block: N): NodeOf<N> | null => closerOf(block, "LuauEndKeyword");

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

const FLOW_BLOCKS: ReadonlySet<string> = new Set(["SceneBlock", "BranchBlock"]);

const FLOW_BLOCK_PARTS: ReadonlySet<string> = new Set(
  [...FLOW_BLOCKS].flatMap((block) => ["", "_begin", "_content", "_end", ...[1, 2, 3, 4, 5].map((group) => `_end_c${group}`)].map((part) => `${block}${part}`)),
);

export const isFlowBlockPart = (node: Pick<SyntaxNodeLike, "name">): boolean => FLOW_BLOCK_PARTS.has(node.name);

const eachStatementUnder = (cursor: TreeCursor, each: (statement: TreeCursor) => void): void => {
  if (!cursor.firstChild()) return;
  let depth = 0;
  for (;;) {
    if (!isFlowBlockPart(cursor)) each(cursor);
    else if (cursor.firstChild()) {
      depth += 1;
      continue;
    }
    while (!cursor.nextSibling()) {
      if (depth === 0) return;
      cursor.parent();
      depth -= 1;
    }
  }
};

export const flowBlockHolding = <N extends SyntaxNodeLike>(node: N): NodeOf<N> | null => {
  for (let at: SyntaxNodeLike | null = node; at; at = at.parent) {
    if (FLOW_BLOCKS.has(at.name)) return at as NodeOf<N>;
  }
  return null;
};

export const flowBlocksAround = (node: SyntaxNode): SyntaxNode[] => {
  const blocks: SyntaxNode[] = [];
  for (let block = flowBlockHolding(node); block; block = block.parent && flowBlockHolding(block.parent)) blocks.push(block);
  return blocks;
};

export const flowBlockAround = (statement: SyntaxNode): SyntaxNode | null => {
  const holding = flowBlockHolding(statement);
  const outer = holding?.name === `${statement.name}Block` ? holding.parent : holding;
  return outer && flowBlockHolding(outer);
};

export const flowBlockHeader = (block: SyntaxNode): SyntaxNode =>
  findChildByName(block, `${block.name}_content`)!.firstChild!;

export const flowPathOf = (blocks: readonly SyntaxNode[], read: (from: number, to: number) => string): string[] =>
  blocks.toReversed().flatMap((block) => {
    const name = getDescendent(["SceneDeclarationName", "BranchDeclarationName"], flowBlockHeader(block));
    return name ? [read(name.from, name.to)] : [];
  });

export const flowBlockStatements = (block: SyntaxNode): readonly SyntaxNode[] => {
  const statements: SyntaxNode[] = [];
  eachStatementUnder(findChildByName(block, `${block.name}_content`)!.cursor(), (statement) => statements.push(statement.node));
  return statements.slice(1);
};

const listed = new WeakMap<Tree, readonly SyntaxNode[]>();
const bounded = new WeakMap<Tree, Int32Array>();

export const TOP_LEVEL_BOUND = 3;

const list = (tree: Tree): void => {
  const found: SyntaxNode[] = [];
  const bounds: number[] = [];
  eachStatementUnder(tree.cursor(), (statement) => {
    found.push(statement.node);
    bounds.push(statement.from, statement.to, statement.type.id);
  });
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

export const flowBlocksAt = (tree: Tree, offset: number): SyntaxNode[] => {
  const statements = topLevelNodes(tree);
  const statement = statements[firstEndingAtOrAfter(statements, offset + 1)];
  return statement && statement.from <= offset ? flowBlocksAround(statement) : [];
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

export const isStatement = (node: SyntaxNodeLike): boolean => {
  const parent = node.parent as (SyntaxNodeLike & Partial<SyntaxNode>) | null;
  return parent !== null && (parent.type?.isTop === true || isFlowBlockPart(parent)) && !isFlowBlockPart(node);
};

export const isTopLevelNode = (node: SyntaxNodeLike): boolean =>
  node.parent === null || isFlowBlockPart(node) || isStatement(node);

export const parentInStatement = <N extends SyntaxNodeLike>(node: N): NodeOf<N> | null =>
  isTopLevelNode(node) ? null : (node.parent as NodeOf<N>);

export const statementHolding = (node: SyntaxNode): SyntaxNode | null => {
  let at = node;
  while (!isTopLevelNode(at)) at = at.parent!;
  return isStatement(at) ? at : null;
};

export const treeOf = (node: SyntaxNode): Tree => {
  let root = node;
  while (root.parent) root = root.parent;
  return root.tree!;
};

const besideInFlow = (
  node: SyntaxNodeLike,
  beside: "nextSibling" | "prevSibling",
  inside: "firstChild" | "lastChild",
): SyntaxNodeLike | null => {
  let at = node;
  for (;;) {
    let next = at[beside];
    while (!next) {
      const { parent }: SyntaxNodeLike = at;
      if (!parent || !isFlowBlockPart(parent)) return null;
      at = parent;
      next = at[beside];
    }
    while (next && isFlowBlockPart(next)) {
      at = next;
      next = at[inside];
    }
    if (next) return next;
  }
};

export const nodeAfter = <N extends SyntaxNodeLike>(node: N): NodeOf<N> | null =>
  isFlowBlockPart(node) ? null : (besideInFlow(node, "nextSibling", "firstChild") as NodeOf<N> | null);

export const nodeBefore = <N extends SyntaxNodeLike>(node: N): NodeOf<N> | null =>
  isFlowBlockPart(node) ? null : (besideInFlow(node, "prevSibling", "lastChild") as NodeOf<N> | null);

const statementEndingPast = (tree: Tree, pos: number): SyntaxNode | null => {
  let at = tree.topNode.childAfter(pos);
  while (at && isFlowBlockPart(at)) {
    const inner = at.childAfter(pos);
    if (!inner) return besideInFlow(at, "nextSibling", "firstChild") as SyntaxNode | null;
    at = inner;
  }
  return at;
};

export function* statementsFrom(tree: Tree, at: number): Generator<SyntaxNode, void> {
  for (let node = statementEndingPast(tree, at - 1); node; node = nodeAfter(node)) yield node;
}

export const statementStartingAt = (tree: Tree, from: number, name: string): SyntaxNode | null => {
  const node = statementEndingPast(tree, from);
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
  return isTopLevelNode(node) ? [node] : childrenOf(node.parent!);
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
