import { describe, expect, test } from "vitest";
import { NodeSet, NodeType, Tree } from "@lezer/common";
import { Chunk } from "@impower/textmate-grammar-tree/src/compiler/classes/Chunk";
import { FlatBufferCursor } from "@impower/textmate-grammar-tree/src/compiler/classes/FlatBufferCursor";
import type { IReusedRecords } from "@impower/textmate-grammar-tree/src/compiler/types/IReusedRecords";
import { runRecords } from "@impower/textmate-grammar-tree/src/compiler/utils/runRecords";

const MAX_BUFFER_LENGTH = 100;

const ROOT = 1;
const SCOPE = 2;
const TOKEN = 3;

const nodeSet = new NodeSet([
  NodeType.none,
  NodeType.define({ id: ROOT, name: "Root" }),
  NodeType.define({ id: SCOPE, name: "Scope" }),
  NodeType.define({ id: TOKEN, name: "Token" }),
]);

function run(members: Chunk[], previous?: IReusedRecords): IReusedRecords {
  const first = members[0]!;
  const starts = new Int32Array(members.length + 1);
  members.forEach((chunk, k) => {
    starts[k + 1] = starts[k]! + chunk.nodeCount;
  });
  return {
    members,
    offsets: Int32Array.from(members, (chunk) => chunk.from - first.from),
    contents: Int32Array.from(members, (chunk) => chunk.contentVersion),
    starts,
    length: members[members.length - 1]!.to - first.from,
    previous,
  };
}

function build(of: IReusedRecords) {
  const { records, reused } = runRecords(of, MAX_BUFFER_LENGTH);
  const built = Tree.build({
    topID: 0,
    buffer: new FlatBufferCursor(records, records.length),
    nodeSet,
    reused: reused as unknown as readonly Tree[],
    start: 0,
    length: of.length,
    maxBufferLength: MAX_BUFFER_LENGTH,
  });
  of.tree = new Tree(NodeType.none, built.children, built.positions, of.length);
  of.maxBufferLength = MAX_BUFFER_LENGTH;
  return { tree: of.tree, reused };
}

function outline(tree: Tree) {
  const lines: string[] = [];
  let depth = 0;
  tree.iterate({
    enter: (node) => {
      lines.push(`${"  ".repeat(depth++)}${node.name} ${node.from}-${node.to}`);
    },
    leave: () => {
      depth--;
    },
  });
  return lines.join("\n");
}

function widenClose(chunk: Chunk, from: number) {
  const close = chunk.inheritedCloseRecords![0]!;
  chunk.compiled[close.offset + 1] = from - chunk.from;
  chunk.compiled[close.offset + 3]! += 4;
  chunk.version++;
}

describe("records of a run built from its previous tree (impower-internal#3479)", () => {
  test("a node that opens before the unchanged tail, at the tail's first position, is packed again", () => {
    const opening = new Chunk(0, true);
    opening.add([TOKEN, 0, 60, [ROOT], undefined]);
    opening.add([null, 60, 60, [SCOPE], undefined]);
    const closing = new Chunk(60, true);
    closing.inheritFrom(opening);
    closing.add([TOKEN, 60, 70, undefined, undefined]);
    closing.add([TOKEN, 70, 120, undefined, [SCOPE]]);
    const last = new Chunk(120, true);
    last.inheritFrom(closing);
    for (let i = 0; i < 28; i++) {
      last.add([TOKEN, 120 + i * 7, 127 + i * 7, undefined, i === 27 ? [ROOT] : undefined]);
    }
    const previous = run([opening, closing, last]);
    build(previous);

    const inserted = new Chunk(60, true);
    inserted.inheritFrom(opening);
    inserted.add([TOKEN, 60, 65, undefined, undefined]);
    closing.start += 5;
    last.start += 5;
    widenClose(closing, 60);
    widenClose(last, 0);
    const members = [opening, inserted, closing, last];

    const incremental = build(run(members, previous));
    const cold = build(run(members));
    expect(outline(cold.tree)).toContain("Scope 60-125");
    expect(outline(incremental.tree)).toBe(outline(cold.tree));
    expect(incremental.reused.length).toBeGreaterThan(0);
  });
});
