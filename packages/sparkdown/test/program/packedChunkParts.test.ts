import { describe, expect, test } from "vitest";
import { chunkPartsOf } from "../../src/program/chunkParts";
import { loadProgram, loadProgramUpdate } from "../../src/program/loadProgram";
import { PackedProgramError } from "../../src/program/PackedProgramError";
import { packProgram, packProgramUpdate } from "../../src/program/packProgram";
import type { PackedSections } from "../../src/program/packedProgram";
import { decodePacked, encodeFile, encodePacked, encodeSection, isPackedProgram } from "../../src/program/packedProgramCodec";
import { chunkId } from "../../src/program/ProgramChunk";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { createStoryVm } from "../../src/program/storyVm/StoryVm";
import { CORPUS_HOST } from "../corpus/CasePlayer";
import { firstDifference } from "./packedProgramHarness";
import { programSession } from "./programHarness";

const SCRIPT = [
  "store n = 0",
  "",
  "scene start",
  '  Hello {cycle|"a"|"b"}.',
  "  choose",
  "    * [Left]",
  "      Went left.",
  "    * [Right]",
  "      Went right.",
  "  end",
  "  -> start",
  "end",
  "",
].join("\n");

const CHOICE_KEY = "place:0:5:inmemory:///main.sd";
const CYCLE_KEY = "place:0:3:inmemory:///main.sd";

const playedPastAChoice = (root: ProgramRoot) => {
  const { vm } = createStoryVm(root, CORPUS_HOST, {});
  vm.run();
  vm.run();
  expect(vm.choose(0).ok).toBe(true);
  vm.run();
  vm.run();
  return vm;
};

const counts = (root: ProgramRoot) => {
  const vm = playedPastAChoice(root);
  const saved = vm.toSave("");
  const choice = vm.savedKey(CHOICE_KEY);
  const cycle = vm.savedKey(CYCLE_KEY);
  return {
    saved: saved.ok,
    placed: [choice && vm.placeSavedKey(choice), cycle && vm.placeSavedKey(cycle)],
  };
};

const refusal = (run: () => unknown) => {
  try {
    run();
    return null;
  } catch (error) {
    if (error instanceof PackedProgramError) {
      return { problem: error.problem, message: error.message };
    }
    throw error;
  }
};

describe("a program loaded from its packed form", () => {
  test("saves, and names its once-only choice's count and its alternator's count by their saved forms, as the compiled program does", () => {
    const compiled = programSession(SCRIPT).root;
    const expected = { saved: true, placed: [CHOICE_KEY, CYCLE_KEY] };
    expect(counts(compiled)).toEqual(expected);
    expect(counts(loadProgram(packProgram(compiled)))).toEqual(expected);
  });

  test("keeps each chunk's parts, and packs to the bytes it was loaded from", () => {
    const compiled = programSession(SCRIPT).root;
    const packed = packProgram(compiled);
    const loaded = loadProgram(packed);
    const partsOf = (root: ProgramRoot) =>
      chunksOf(root)
        .filter((chunk) => hasAnyParts(root, chunkId(chunk)))
        .map((chunk) => [chunkId(chunk), chunkPartsOf(chunk)] as const)
        .sort(([a], [b]) => a - b);
    expect(partsOf(loaded)).toEqual(partsOf(compiled));
    expect(partsOf(loaded).some(([, parts]) => parts !== undefined && parts.choices.length > 0)).toBe(true);
    expect(firstDifference(packProgram(loaded), packed)).toBe(-1);
  });

  test("keeps the parts across an update that replaces the chunk holding them, and across one that leaves it alone", () => {
    const session = programSession(SCRIPT);
    const first = session.root;
    let loaded = loadProgram(packProgram(first));
    const choiceEdited = session.edit("* [Right]", "* [Rightward]");
    loaded = loadProgramUpdate(loaded, packProgramUpdate(choiceEdited, first));
    expect(counts(loaded)).toEqual({ saved: true, placed: [CHOICE_KEY, CYCLE_KEY] });
    expect(firstDifference(packProgram(loaded), packProgram(choiceEdited))).toBe(-1);
    const elsewhere = session.edit("store n = 0", "store n = 1");
    loaded = loadProgramUpdate(loaded, packProgramUpdate(elsewhere, choiceEdited));
    expect(counts(loaded)).toEqual({ saved: true, placed: [CHOICE_KEY, CYCLE_KEY] });
    expect(firstDifference(packProgram(loaded), packProgram(elsewhere))).toBe(-1);
  });

  test("drops the parts of a chunk an update removes, or replaces with one that has none", () => {
    const session = programSession(SCRIPT);
    const first = session.root;
    const loaded = loadProgram(packProgram(first));
    const plain = session.edit(
      '  Hello {cycle|"a"|"b"}.\n  choose\n    * [Left]\n      Went left.\n    * [Right]\n      Went right.\n  end\n',
      "  Hello.\n",
    );
    const update = packProgramUpdate(plain, first);
    const file = decodePacked(update);
    expect(file.sections.chunkParts?.removed.length).toBeGreaterThan(0);
    const next = loadProgramUpdate(loaded, update);
    expect(firstDifference(packProgram(next), packProgram(plain))).toBe(-1);
  });
});

describe("the chunk parts a reader refuses", () => {
  const program = () => {
    const root = programSession(SCRIPT).root;
    const file = decodePacked(packProgram(root));
    if (!isPackedProgram(file)) {
      throw new Error("A root packs as a program.");
    }
    const record = file.sections.chunkParts.records.find(({ value }) => value.choices.length > 0)!;
    expect(record).toBeDefined();
    return { root, file, record };
  };

  const withParts = (
    file: ReturnType<typeof program>["file"],
    chunkParts: PackedSections["chunkParts"],
  ): Uint8Array => encodePacked({ header: file.header, sections: { ...file.sections, chunkParts } });

  test("a part naming a symbol or a block the program does not hold", () => {
    const { file, record } = program();
    const symbols = file.sections.symbols.items.length;
    const choice = record.value.choices[0]!;
    const badSymbol = { ...record.value, choices: [{ ...choice, symbol: symbols }] };
    expect(refusal(() => loadProgram(withParts(file, { removed: [], records: [{ key: record.key, value: badSymbol }] })))).toEqual({
      problem: "out-of-range",
      message: `The packed program gives part 0 of the choices of chunk ${record.key} symbol ${symbols}, and the program holds ${symbols} symbols.`,
    });
    const badBlock = { ...record.value, choices: [{ ...choice, block: 99 }] };
    expect(refusal(() => loadProgram(withParts(file, { removed: [], records: [{ key: record.key, value: badBlock }] })))).toMatchObject({
      problem: "out-of-range",
      message: expect.stringContaining(`gives part 0 of the choices of chunk ${record.key} block 99`),
    });
  });

  test("parts of a chunk the file does not hold", () => {
    const { file, record } = program();
    const missing = Math.max(...file.sections.chunks.records.map(({ key }) => key)) + 1;
    expect(refusal(() => loadProgram(withParts(file, { removed: [], records: [{ key: missing, value: record.value }] })))).toEqual({
      problem: "malformed",
      message: `The packed program holds the parts of chunk ${missing} without the chunk, and a chunk's parts travel with it.`,
    });
  });

  test("an update that changes a chunk's parts without the chunk, or removes parts the program does not hold", () => {
    const { root, record } = program();
    const base = loadProgram(packProgram(root));
    const unchanged = decodePacked(packProgramUpdate(root, root));
    const update = (chunkParts: PackedSections["chunkParts"]) =>
      encodeFile(unchanged.header, {
        ...Object.fromEntries(Object.keys(unchanged.sections).map((name) => [name, undefined])),
        chunkParts: encodeSection("chunkParts", chunkParts),
      } as never);
    expect(refusal(() => loadProgramUpdate(base, update({ removed: [], records: [record] })))?.message).toBe(
      `The program update holds the parts of chunk ${record.key} without the chunk, and a chunk's parts travel with it.`,
    );
    expect(refusal(() => loadProgramUpdate(base, update({ removed: [record.key], records: [] })))?.message).toBe(
      `The program update removes the parts of chunk ${record.key} and leaves the chunk as it was.`,
    );
    const partless = chunksOf(base).map(chunkId).find((id) => !hasAnyParts(base, id));
    expect(partless).toBeDefined();
    expect(refusal(() => loadProgramUpdate(base, update({ removed: [partless!], records: [] })))).toEqual({
      problem: "out-of-range",
      message: `The program update removes the parts of chunk ${partless}, and the program holds no parts for it.`,
    });
  });
});

const chunksOf = (root: ProgramRoot) => [...root.sequences()].flatMap((row) => row.arrays.chunks);

const hasAnyParts = (root: ProgramRoot, id: number): boolean => {
  const chunk = chunksOf(root).find((held) => chunkId(held) === id);
  const parts = chunk && chunkPartsOf(chunk);
  return parts !== undefined && Object.values(parts).some((list) => list.length > 0);
};
