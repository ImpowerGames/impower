import { type SyntaxNode, type Tree, TreeBuffer } from "@lezer/common";
import { sameTree } from "./sameNodes";

type ReadText = (from: number, to: number) => string;

const bufferedStatements = new WeakMap<object, Map<number, string>>();

const structureOf = (nodes: Uint16Array, at: number): string => {
  const from = nodes[at + 1]!;
  let structure = "";
  for (let i = at; i < nodes[at + 3]!; i += 4) {
    structure += String.fromCharCode(
      nodes[i]!,
      nodes[i + 1]! - from,
      nodes[i + 2]! - from,
      nodes[i + 3]! - at,
    );
  }
  return structure;
};

const bufferedIdentity = (node: SyntaxNode, read: ReadText): string | undefined => {
  const internals = node as unknown as {
    context?: { buffer?: { buffer: Uint16Array } };
    index?: unknown;
  };
  const buffer = internals.context?.buffer;
  const index = internals.index;
  if (!buffer || typeof index !== "number") return undefined;
  let statements = bufferedStatements.get(buffer);
  if (!statements) {
    statements = new Map();
    bufferedStatements.set(buffer, statements);
  }
  let identity = statements.get(index);
  if (identity === undefined) {
    identity = structureOf(buffer.buffer, index) + read(node.from, node.to);
    statements.set(index, identity);
  }
  return identity;
};

interface KnownTree {
  readonly tree: Tree;
  readonly text: string;
  readonly identity: object;
}

const treeIdentities = new WeakMap<Tree, object>();

const lastTreeFrom = new WeakMap<TreeBuffer, KnownTree>();

const firstBufferOf = (tree: Tree): TreeBuffer | undefined => {
  for (const child of tree.children) {
    const found = child instanceof TreeBuffer ? child : firstBufferOf(child);
    if (found) return found;
  }
  return undefined;
};

const shapeOf = (tree: Tree): string =>
  `${tree.type.id}:${tree.length}(${tree.children.map((child, i) => `${tree.positions[i]}@${shapeOf(child as Tree)}`).join(",")})`;

const treeIdentity = (tree: Tree, from: number, read: ReadText): object | string => {
  const kept = treeIdentities.get(tree);
  if (kept) return kept;
  const first = firstBufferOf(tree);
  const text = read(from, from + tree.length);
  if (!first) return shapeOf(tree) + text;
  const last = lastTreeFrom.get(first);
  const identity = last && last.text === text && sameTree(tree, last.tree) ? last.identity : {};
  treeIdentities.set(tree, identity);
  lastTreeFrom.set(first, { tree, text, identity });
  return identity;
};

export const statementIdentity = (node: SyntaxNode, read: ReadText): object | string | undefined =>
  node.tree ? treeIdentity(node.tree, node.from, read) : bufferedIdentity(node, read);
