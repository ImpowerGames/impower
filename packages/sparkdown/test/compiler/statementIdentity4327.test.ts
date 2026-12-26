import { NodeSet, NodeType, Tree, TreeBuffer } from "@lezer/common";
import { describe, expect, test } from "vitest";
import { statementIdentity } from "../../src/compiler/syntax/statementIdentity";

const TYPES = Array.from({ length: 30 }, (_, id) => NodeType.define({ id, name: `n${id}` }));
const NODES = new NodeSet(TYPES);

const TEXT = "a statement of the script";

const leaf = (id: number, length: number) => new Tree(TYPES[id]!, [], [], length);

const buffer = (id: number, to: number) => new TreeBuffer(Uint16Array.of(id, 0, to, 4), to, NODES);

const statement = (children: (Tree | TreeBuffer)[], positions: number[]) => new Tree(TYPES[0]!, children, positions, TEXT.length);

const identityOf = (tree: Tree, text = TEXT) => statementIdentity(tree.topNode, (from, to) => text.slice(from, to));

describe("the identity a statement's results are kept under", () => {
  test.each([
    ["a place and a type that read the same when joined", [leaf(23, 2)], [1], [leaf(3, 2)], [12]],
    ["two nodes and one inside the other", [leaf(1, 1), leaf(2, 1)], [0, 1], [new Tree(TYPES[1]!, [leaf(2, 1)], [1], 1)], [0]],
  ] as const)("tells apart %s", (_what, children, positions, others, places) => {
    expect(identityOf(statement([...children], [...positions]))).not.toBe(identityOf(statement([...others], [...places])));
  });

  test("is the same for a tree built again without a buffer in it", () => {
    const build = () => statement([leaf(4, 3), leaf(5, 2)], [0, 3]);
    expect(identityOf(build())).toBe(identityOf(build()));
  });

  test("follows a tree built again around the same buffers, and ends where a buffer or the text changes", () => {
    const kept = buffer(4, 3);
    const later = buffer(5, 6);
    const first = identityOf(statement([kept, later], [0, 3]));
    expect(identityOf(statement([kept, later], [0, 3]))).toBe(first);
    const changed = identityOf(statement([kept, buffer(6, 6)], [0, 3]));
    expect(changed).not.toBe(first);
    expect(identityOf(statement([kept, buffer(6, 6)], [0, 3]), TEXT.toUpperCase())).not.toBe(changed);
  });
});
