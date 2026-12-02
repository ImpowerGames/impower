import { describe, expect, it } from "vitest";
import { ChunkStore } from "../../src/program/ChunkStore";
import type { ProgramChunk } from "../../src/program/ProgramChunk";
import type { SequenceRow } from "../../src/program/ProgramRoot";
import type { Edit } from "../incremental/incremental";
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

const insertAt = (anchor: string, insert: string): Edit => {
  const at = SOURCE.indexOf(anchor);
  return { from: at, to: at, insert };
};

const replace = (text: string, insert: string): Edit => {
  const at = SOURCE.indexOf(text);
  return { from: at, to: at + text.length, insert };
};

const edited = (changes: readonly Edit[]): string =>
  [...changes]
    .sort((a, b) => b.from - a.from)
    .reduce((text, change) => text.slice(0, change.from) + change.insert + text.slice(change.to), SOURCE);

const declarationLines = (text: string, changes?: readonly Edit[]) => {
  const project = scriptProject("shift", [["main.sd", text]]);
  const editing = editingSession(project);
  const cold = editing.compile();
  const root = changes ? editing.edit(changes) : cold;
  return root?.declarations(project.mainUri)?.arrays.lineStarts;
};

interface KeptDeclarations {
  keptDeclarations(
    count: number,
    window: { lo: number; hi: number } | undefined,
    inWindow: readonly unknown[],
    lineOf: ReadonlyMap<ProgramChunk, number>,
    before: SequenceRow,
    lineCount: number,
  ): { arrays: SequenceRow["arrays"] } | undefined;
}

const declarationRow = (chunks: ProgramChunk[], lineStarts: number[], span: number): SequenceRow => ({
  id: 0,
  arrays: { chunks, lineStarts },
  flow: -1,
  kind: 0 as SequenceRow["kind"],
  owner: -1,
  block: -1,
  uri: "inmemory://shift/main.sd",
  firstLine: 0,
  span,
});

describe("an incremental compile places declarations at their lines after a line changes outside every changed block (I-3114)", () => {
  it("shifts the declarations a front matter line moves while a scene line is also edited", () => {
    const changes = [
      insertAt("---\n\n", "author: Someone\n"),
      replace("Second line.", "Second line, changed."),
    ];
    const incremental = declarationLines(SOURCE, changes);
    expect(incremental).toBeDefined();
    expect(Array.from(incremental!)).toEqual(Array.from(declarationLines(edited(changes))!));
  });

  it("keeps a declaration row with no changed lines only when each of its declarations is still at its line", () => {
    const store = new ChunkStore() as unknown as KeptDeclarations;
    const chunks = [{}, {}, {}] as unknown as ProgramChunk[];
    const before = declarationRow(chunks, [4, 5, 6], 16);
    const at = (lines: number[]) => new Map(chunks.map((chunk, i) => [chunk, lines[i]!]));
    expect(store.keptDeclarations(3, undefined, [], at([4, 5, 6]), before, 16)?.arrays).toBe(before.arrays);
    expect(store.keptDeclarations(3, undefined, [], at([5, 6, 7]), before, 16)).toBeUndefined();
  });
});
