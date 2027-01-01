import { describe, expect, it } from "vitest";
import type { RewrittenChunk } from "../../src/compiler/types/programTypes";
import { rootChanges } from "../../src/program/rootChanges";
import {
  HEADER_WORDS,
  chunkId,
  chunkOfAddress,
  codeWords,
  offsetOfAddress,
} from "../../src/program/ProgramChunk";
import { Op, opOf } from "../../src/program/ProgramInstructions";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { MAIN_URI, programCompiler } from "./programHarness";

const SOURCE = `store open = true

scene start
  HERO:
    The first box. >
    The second box. >
    The third box.

  if open then
    HERO:
      An inner box. >
      Another inner box.
  end
  The closing line.
end
`;

const lineIn = (text: string, find: string) =>
  text.split("\n").findIndex((line) => line.includes(find));

function edited(changes: readonly [string, string][], source = SOURCE) {
  const c = programCompiler({ [MAIN_URI]: source }, { seedBuiltinsIntoStory: true });
  const before = c.compile().program.chunks!;
  let text = source;
  for (const [find, replace] of changes) {
    expect(text).toContain(find);
    text = text.replace(find, () => replace);
  }
  c.compiler.updateDocument({
    textDocument: { uri: MAIN_URI, version: 2 },
    contentChanges: [{ text }],
  });
  const { program } = c.compile();
  return { before, after: program.chunks!, changes: program.changes!.chunks!, text };
}

const beatAt = (root: ProgramRoot, text: string, find: string) => {
  const address = root.addressAt(MAIN_URI, lineIn(text, find))!;
  return { chunk: chunkOfAddress(address), offset: offsetOfAddress(address) };
};

const held = (
  rewritten: readonly RewrittenChunk[],
  at: { chunk: number; offset: number },
): RewrittenChunk | undefined =>
  rewritten.find((r) => r.to === at.chunk && at.offset < r.sharedWords);

describe("how far a rewritten statement runs as the one it replaces (I-3496)", () => {
  it("shares the beats before the edited one, and not what the edit wrote", () => {
    const { before, after, changes, text } = edited([["The third box.", "The third box, edited."]]);
    const first = beatAt(after, text, "The first box.");
    const second = beatAt(after, text, "The second box.");
    const third = beatAt(after, text, "The third box");
    expect(first.chunk).toBe(third.chunk);
    expect(changes.rewritten).toHaveLength(1);
    const [{ from, to, sharedWords }] = changes.rewritten as [RewrittenChunk];
    expect(from).toBe(beatAt(before, SOURCE, "The first box.").chunk);
    expect(to).toBe(third.chunk);
    expect(from).not.toBe(to);
    expect(sharedWords).toBeGreaterThan(second.offset);
    expect(sharedWords).toBeGreaterThanOrEqual(third.offset);
    const at = after.position(to)!;
    expect(sharedWords).toBeLessThan(codeWords(at.sequence.arrays.chunks[at.entry]!));
  });

  it("shares nothing from an edited beat on", () => {
    const { after, changes, text } = edited([
      ["The second box.", "The second box, edited."],
      ["The third box.", "The third box, edited."],
    ]);
    const third = beatAt(after, text, "The third box");
    expect(held(changes.rewritten, beatAt(after, text, "The first box."))).toBeDefined();
    expect(held(changes.rewritten, third)).toBeUndefined();
  });

  it("pairs each rewritten statement with the one that stood in its place, in a scene and in a body", () => {
    const { before, after, changes, text } = edited([
      ["The third box.", "The third box, edited."],
      ["Another inner box.", "Another inner box, edited."],
    ]);
    for (const [was, now] of [
      ["The first box.", "The first box."],
      ["An inner box.", "An inner box."],
    ] as const) {
      const at = beatAt(after, text, now);
      expect(held(changes.rewritten, at)?.from).toBe(beatAt(before, SOURCE, was).chunk);
    }
    expect(changes.rewritten.map((r) => r.to)).toEqual(
      changes.rewritten.map((r) => r.to).sort((a, b) => a - b),
    );
  });

  it("reports the same for the whole-root comparison, and nothing for a first compile", () => {
    const { before, after, changes } = edited([["The third box.", "The third box, edited."]]);
    expect(rootChanges(before, after).rewritten).toEqual(changes.rewritten);
    expect(rootChanges(undefined, after).rewritten).toEqual([]);
    expect(rootChanges(after, after).rewritten).toEqual([]);
  });

  const PICKING = `store a = true
store b = false

scene start
  choose
    * label one
      The first option
      HERO: One.
    * label two
      The second option
      HERO: Two.
  end
  repeat
    HERO: Again.
  until a
end
`;

  const offsetsOf = (root: ProgramRoot, id: number, op: number) => {
    const at = root.position(id)!;
    const chunk = at.sequence.arrays.chunks[at.entry]!;
    const offsets: number[] = [];
    for (let offset = 0; offset < codeWords(chunk); offset += 2) {
      if (opOf(chunk[HEADER_WORDS + offset]!) === op) {
        offsets.push(offset);
      }
    }
    return offsets;
  };

  it("ends at a once-only choice that counts another label", () => {
    const { after, changes } = edited([["* label two", "* label other"]], PICKING);
    expect(changes.rewritten).toHaveLength(1);
    const [{ to, sharedWords }] = changes.rewritten as [RewrittenChunk];
    const [first, second] = offsetsOf(after, to, Op.Choice) as [number, number];
    expect(sharedWords).toBeGreaterThan(first);
    expect(sharedWords).toBe(second);
  });

  it("ends at the start of a block whose parts differ, and runs on into one whose parts match", () => {
    const longer = edited([["until a", "until a and b"]], PICKING);
    const grown = longer.changes.emitted.find(
      (id) => offsetsOf(longer.after, id, Op.EnterBlock).length > 0,
    )!;
    const [entered] = offsetsOf(longer.after, grown, Op.EnterBlock) as [number];
    const ended = longer.changes.rewritten.find((r) => r.to === grown);
    expect(ended?.sharedWords ?? 0).toBe(entered);

    const { changes } = edited([["until a", "until b"]], PICKING);
    expect(changes.rewritten).toHaveLength(1);
    expect(changes.rewritten[0]!.sharedWords).toBeGreaterThan(entered);
  });

  it("names no statement that begins another way, and none across a renumbered program table", () => {
    const source = SOURCE.replace("  The closing line.", "  open = true");
    const other = edited([["  open = true", "  The closing line."]], source);
    expect(other.changes.emitted).toHaveLength(1);
    expect(other.changes.rewritten).toEqual([]);

    const c = programCompiler({ [MAIN_URI]: SOURCE }, { seedBuiltinsIntoStory: true });
    const before = c.compile().program.chunks!;
    c.compiler.chunkStore!.reseed();
    c.compiler.updateDocument({
      textDocument: { uri: MAIN_URI, version: 2 },
      contentChanges: [{ text: SOURCE.replace("The third box.", "The third box, edited.") }],
    });
    const { program } = c.compile();
    expect(program.chunks!.generation).not.toBe(before.generation);
    expect(program.changes!.chunks!.rewritten).toEqual([]);
  });

  it("names only statements the compile dropped and wrote", () => {
    const { before, after, changes } = edited([
      ["  The closing line.", "  An added line.\n  The closing line, edited."],
      ["The second box.", "The second box, edited."],
    ]);
    for (const { from, to } of changes.rewritten) {
      expect(changes.dropped).toContain(from);
      expect(changes.emitted).toContain(to);
      expect(before.position(from)).toBeDefined();
      const at = after.position(to)!;
      expect(chunkId(at.sequence.arrays.chunks[at.entry]!)).toBe(to);
    }
    expect(changes.rewritten.length).toBeGreaterThan(0);
  });
});
