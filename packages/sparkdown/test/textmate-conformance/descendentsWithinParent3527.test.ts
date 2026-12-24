import { type GrammarSyntaxNode } from "@impower/textmate-grammar-tree/src/tree/types/GrammarSyntaxNode";
import { type LinkedNode } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { getDescendentInsideParent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendentInsideParent";
import { getDescendents } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendents";
import { getDescendentsInsideParent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendentsInsideParent";
import { getNodesInsideParent } from "@impower/textmate-grammar-tree/src/tree/utils/getNodesInsideParent";
import { NodeSet, NodeType, type SyntaxNode, Tree, TreeBuffer } from "@lezer/common";
import { describe, expect, test } from "vitest";

interface Shape {
  name: string;
  from: number;
  to: number;
  children?: Shape[];
}

const SHAPE: Shape = {
  name: "Top",
  from: 0,
  to: 12,
  children: [
    { name: "Before", from: 0, to: 2, children: [{ name: "BeforeChild", from: 0, to: 2 }] },
    { name: "EmptyBefore", from: 2, to: 2 },
    {
      name: "Parent",
      from: 2,
      to: 7,
      children: [
        { name: "EmptyFirst", from: 2, to: 2 },
        { name: "Inner", from: 2, to: 5, children: [{ name: "Item", from: 2, to: 3 }] },
        { name: "Last", from: 5, to: 7, children: [{ name: "Item", from: 6, to: 7 }, { name: "EmptyLast", from: 7, to: 7 }] },
      ],
    },
    { name: "EmptyAfter", from: 7, to: 7 },
    {
      name: "Sib",
      from: 7,
      to: 12,
      children: [
        { name: "SibChild", from: 7, to: 9 },
        { name: "Item", from: 9, to: 10 },
      ],
    },
  ],
};

const OUTSIDE = ["Top", "Before", "BeforeChild", "EmptyBefore", "EmptyAfter", "Sib", "SibChild"];
const INSIDE = [
  ["EmptyFirst", 2, 2],
  ["Inner", 2, 5],
  ["Last", 5, 7],
  ["EmptyLast", 7, 7],
] as const;

const namesOf = (shape: Shape): string[] => [shape.name, ...(shape.children ?? []).flatMap(namesOf)];
const PARENT = "Parent";
const LEAF = "EmptyBefore";
const NAMES = [...new Set(namesOf(SHAPE))];
const TYPES = NAMES.map((name, id) => NodeType.define({ id, name }));
const idOf = (name: string) => NAMES.indexOf(name);

const treeOf = (shape: Shape): Tree =>
  new Tree(
    TYPES[idOf(shape.name)]!,
    (shape.children ?? []).map(treeOf),
    (shape.children ?? []).map((child) => child.from - shape.from),
    shape.to - shape.from,
  );

const bufferedTreeOf = (shape: Shape): Tree => {
  const entries: number[] = [];
  const write = (at: Shape) => {
    const start = entries.length;
    entries.push(idOf(at.name), at.from, at.to, 0);
    at.children?.forEach(write);
    entries[start + 3] = entries.length;
  };
  shape.children?.forEach(write);
  const buffer = new TreeBuffer(new Uint16Array(entries), shape.to - shape.from, new NodeSet(TYPES));
  return new Tree(TYPES[idOf(shape.name)]!, [buffer], [0], shape.to - shape.from);
};

const linked = (node: SyntaxNode | null): LinkedNode | null =>
  node && {
    name: node.name,
    from: node.from,
    to: node.to,
    get parent() {
      return linked(node.parent);
    },
    get firstChild() {
      return linked(node.firstChild);
    },
    get lastChild() {
      return linked(node.lastChild);
    },
    get nextSibling() {
      return linked(node.nextSibling);
    },
    get prevSibling() {
      return linked(node.prevSibling);
    },
  };

const span = (node: { name: string; from: number; to: number } | undefined) =>
  node && [node.name, node.from, node.to];

const parentIn = (tree: Tree) => tree.topNode.getChild(PARENT) as GrammarSyntaxNode<string>;

const single: Record<string, (tree: Tree, name: string) => unknown> = {
  "getDescendent on a syntax node": (tree, name) => span(getDescendent(name, parentIn(tree))),
  "getDescendent on a linked node": (tree, name) => span(getDescendent(name, linked(parentIn(tree))!)),
  getDescendentInsideParent: (tree, name) => span(getDescendentInsideParent(name, PARENT, [parentIn(tree)])),
};

const every: Record<string, (tree: Tree, name: string) => unknown[]> = {
  getDescendents: (tree, name) => getDescendents(name, parentIn(tree)).map(span),
  getDescendentsInsideParent: (tree, name) => getDescendentsInsideParent(name, PARENT, [parentIn(tree)]).map(span),
  getNodesInsideParent: (tree, name) => getNodesInsideParent(name, PARENT, [parentIn(tree)]).map(span),
};

describe.each([
  ["nodes", treeOf(SHAPE)],
  ["a buffer", bufferedTreeOf(SHAPE)],
])("a search among the descendants of a parent held in %s", (_storage, tree) => {
  describe.each(Object.entries(single))("%s", (_helper, find) => {
    test.each(OUTSIDE)("does not return %s, which is outside the parent", (name) => {
      expect(find(tree, name)).toBeUndefined();
    });

    test.each(INSIDE)("returns %s at %i-%i", (name, from, to) => {
      expect(find(tree, name)).toEqual([name, from, to]);
    });

    test("returns the first of several matches", () => {
      expect(find(tree, "Item")).toEqual(["Item", 2, 3]);
    });
  });

  describe.each(Object.entries(every))("%s", (_helper, find) => {
    test.each(OUTSIDE)("does not collect %s, which is outside the parent", (name) => {
      expect(find(tree, name)).toEqual([]);
    });

    test.each(INSIDE)("collects %s at %i-%i", (name, from, to) => {
      expect(find(tree, name)).toEqual([[name, from, to]]);
    });

    test("collects every match in document order", () => {
      expect(find(tree, "Item")).toEqual([
        ["Item", 2, 3],
        ["Item", 6, 7],
      ]);
    });
  });

  test("a parent with no children has no descendants", () => {
    const leaf = tree.topNode.getChild(LEAF) as GrammarSyntaxNode<string>;
    expect(getDescendent(PARENT, leaf)).toBeUndefined();
    expect(getDescendent(PARENT, linked(leaf)!)).toBeUndefined();
    expect(getDescendents(PARENT, leaf)).toEqual([]);
  });
});
