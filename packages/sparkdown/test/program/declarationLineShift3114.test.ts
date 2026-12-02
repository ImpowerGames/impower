import { describe, expect, it } from "vitest";
import { ChunkStore } from "../../src/program/ChunkStore";
import type { ProgramChunk } from "../../src/program/ProgramChunk";
import type { SequenceRow } from "../../src/program/ProgramRoot";
import { type Edit, insertEdit, replaceEdit } from "../incremental/incremental";
import { editingSession, scriptProject } from "./packedProgramHarness";

const SOURCE = `---
title: Shift
---

store hp = 100
const LIMIT = 3
define hero as character with
  name = "Hero"
end

scene start
  First line.
  Second line.
end
`;

const lineStartsOf = (root: ReturnType<ReturnType<typeof editingSession>["compile"]>, uri: string) =>
  root && Array.from(root.declarations(uri)?.arrays.lineStarts ?? []);

const incrementalAndColdLines = (changes: readonly Edit[]) => {
  const project = scriptProject("shift", [["main.sd", SOURCE]]);
  const editing = editingSession(project);
  editing.compile();
  const incremental = lineStartsOf(editing.edit(changes), project.mainUri);
  const cold = editingSession(scriptProject("shift", [["main.sd", editing.text]])).compile();
  return { incremental, cold: lineStartsOf(cold, project.mainUri) };
};

class DeclarationRowStore extends ChunkStore {
  keepsUnchangedRow(before: SequenceRow, lineOf: ReadonlyMap<ProgramChunk, number>) {
    return this.keptDeclarations(before.arrays.chunks.length, undefined, [], lineOf, before, before.span);
  }
}

describe("an incremental compile places declarations at their lines after a line changes outside every changed block (I-3114)", () => {
  it("shifts the declarations a front matter line moves while a scene line is also edited", () => {
    const { incremental, cold } = incrementalAndColdLines([
      insertEdit(SOURCE, "title: Shift\n", "author: Someone\n"),
      replaceEdit(SOURCE, "Second line.", "Second line, changed."),
    ]);
    expect(incremental).toBeDefined();
    expect(incremental).toEqual(cold);
  });

  it("keeps a declaration row with no changed lines only when each of its declarations is still at its line", () => {
    const store = new DeclarationRowStore();
    const chunks = [{}, {}, {}] as unknown as ProgramChunk[];
    const before: SequenceRow = {
      id: 0,
      arrays: { chunks, lineStarts: [4, 5, 6] },
      flow: -1,
      kind: 0 as SequenceRow["kind"],
      owner: -1,
      block: -1,
      uri: "inmemory://shift/main.sd",
      firstLine: 0,
      span: 16,
    };
    const at = (lines: number[]) => new Map(chunks.map((chunk, i) => [chunk, lines[i]!]));
    expect(store.keepsUnchangedRow(before, at([4, 5, 6]))?.arrays).toBe(before.arrays);
    expect(store.keepsUnchangedRow(before, at([5, 6, 7]))).toBeUndefined();
  });
});
