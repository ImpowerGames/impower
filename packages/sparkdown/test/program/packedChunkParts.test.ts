import { describe, expect, test } from "vitest";
import { chunkPartsOf, recordChunkParts, type ChunkParts } from "../../src/program/chunkParts";
import { loadProgram, loadProgramUpdate } from "../../src/program/loadProgram";
import { PackedProgramError } from "../../src/program/PackedProgramError";
import { packProgram, packProgramUpdate } from "../../src/program/packProgram";
import type { PackedSections } from "../../src/program/packedProgram";
import { decodePacked, encodeFile, encodePacked, encodeSection, isPackedProgram } from "../../src/program/packedProgramCodec";
import {
  B_SEQUENCE,
  H_CHUNK_ID,
  H_FINGERPRINT,
  blockCount,
  blockField,
  chunkId,
  type ProgramChunk,
} from "../../src/program/ProgramChunk";
import { ProgramRoot, chunkIn, type SequenceRow } from "../../src/program/ProgramRoot";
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

  test("keeps the parts across an update that emits the chunk holding them again under a new id, and across one that leaves it alone", () => {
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

  test("drops the parts of a chunk an update removes, and is refused when it removes the chunk and leaves its parts", () => {
    const session = programSession(SCRIPT);
    const first = session.root;
    const loaded = loadProgram(packProgram(first));
    const plain = session.edit(
      '  Hello {cycle|"a"|"b"}.\n  choose\n    * [Left]\n      Went left.\n    * [Right]\n      Went right.\n  end\n',
      "  Hello.\n",
    );
    const update = packProgramUpdate(plain, first);
    const file = decodePacked(update);
    const removed = file.sections.chunkParts?.removed ?? [];
    expect(removed.length).toBeGreaterThan(0);
    const kept = encodePacked({ header: file.header, sections: { ...file.sections, chunkParts: undefined } });
    expect(refusal(() => loadProgramUpdate(loaded, kept))).toEqual({
      problem: "malformed",
      message: `The program update removes chunk ${removed[0]} and leaves its parts in the program.`,
    });
    const next = loadProgramUpdate(loaded, update);
    expect(firstDifference(packProgram(next), packProgram(plain))).toBe(-1);
  });
});

describe("an update that keeps a chunk's id", () => {
  const NO_PARTS: ChunkParts = { functions: [], alternators: [], choices: [], heads: [] };

  const withChunk = (root: ProgramRoot, replacement: ProgramChunk): ProgramRoot => {
    const id = chunkId(replacement);
    const swap = (chunk: ProgramChunk) => (chunkId(chunk) === id ? replacement : chunk);
    const sequences = new Map<number, SequenceRow>(
      [...root.parts.sequences].map(([key, row]): [number, SequenceRow] => [
        key,
        row.arrays.chunks.some((chunk) => chunkId(chunk) === id)
          ? { ...row, arrays: { chunks: row.arrays.chunks.map(swap), lineStarts: row.arrays.lineStarts } }
          : row,
      ]),
    );
    return new ProgramRoot({
      ...root.parts,
      id: root.id + 1,
      since: root.id,
      sequences,
      initialization: root.initialization.map(swap),
    });
  };

  const choiceChunkOf = (root: ProgramRoot): ProgramChunk =>
    chunksOf(root).find((chunk) => (chunkPartsOf(chunk)?.choices.length ?? 0) > 0)!;

  const copyOf = (chunk: ProgramChunk, parts: ChunkParts | undefined): ProgramChunk => {
    const copy = chunk.slice();
    if (parts) {
      recordChunkParts(copy, parts);
    }
    return copy;
  };

  const applied = (root: ProgramRoot, next: ProgramRoot) => {
    const update = packProgramUpdate(next, root);
    const result = loadProgramUpdate(loadProgram(packProgram(root)), update);
    expect(firstDifference(packProgram(result), packProgram(next))).toBe(-1);
    return { sections: decodePacked(update).sections, result };
  };

  test("holds the chunk and its new parts when only its parts change", () => {
    const root = programSession(SCRIPT).root;
    const chunk = choiceChunkOf(root);
    const parts = chunkPartsOf(chunk)!;
    const renamed = { ...parts, choices: parts.choices.map((part) => ({ ...part, fingerprint: `${part.fingerprint}!` })) };
    const { sections, result } = applied(root, withChunk(root, copyOf(chunk, renamed)));
    expect(sections.chunks?.records.map(({ key }) => key)).toEqual([chunkId(chunk)]);
    expect(sections.chunkParts?.records.map(({ key }) => key)).toEqual([chunkId(chunk)]);
    expect(chunkPartsOf(chunkIn(result, chunkId(chunk))!)).toEqual(renamed);
  });

  test("holds the chunk and removes its parts when a chunk of the same words has none", () => {
    const root = programSession(SCRIPT).root;
    const chunk = choiceChunkOf(root);
    const { sections, result } = applied(root, withChunk(root, copyOf(chunk, undefined)));
    expect(sections.chunks?.records.map(({ key }) => key)).toEqual([chunkId(chunk)]);
    expect(sections.chunkParts).toEqual({ removed: [chunkId(chunk)], records: [] });
    expect(chunkPartsOf(chunkIn(result, chunkId(chunk))!)).toBeUndefined();
  });

  test("holds the chunk alone when its words change and its parts do not, and the loaded chunk keeps its parts", () => {
    const root = programSession(SCRIPT).root;
    const chunk = choiceChunkOf(root);
    const reworded = copyOf(chunk, chunkPartsOf(chunk));
    reworded[H_FINGERPRINT] = reworded[H_FINGERPRINT]! ^ 1;
    const { sections, result } = applied(root, withChunk(root, reworded));
    expect(sections.chunks?.records.map(({ key }) => key)).toEqual([chunkId(chunk)]);
    expect(sections.chunkParts).toBeUndefined();
    expect(chunkPartsOf(chunkIn(result, chunkId(chunk))!)).toEqual(chunkPartsOf(chunk));
  });

  test("is refused when the parts a replaced chunk keeps name a block the replacement does not have", () => {
    const root = programSession(SCRIPT).root;
    const base = loadProgram(packProgram(root));
    const file = decodePacked(packProgram(root));
    const choice = choiceChunkOf(base);
    const id = chunkId(choice);
    const plain = chunksOf(base).find(
      (chunk) => blockCount(chunk) === 0 && !chunkPartsOf(chunk) && !base.initialization.includes(chunk),
    )!;
    const bodies = Array.from({ length: blockCount(choice) }, (_, block) => blockField(choice, block, B_SEQUENCE));
    const bodyChunks = bodies.flatMap((body) => base.sequence(body)!.arrays.chunks.map(chunkId));
    const replacement = plain.slice();
    replacement[H_CHUNK_ID] = id;
    const update = encodePacked({
      header: { ...file.header, id: base.id + 1, since: base.id, base: base.id },
      sections: {
        sequences: { removed: [...bodies].sort((a, b) => a - b), records: [] },
        chunks: { removed: [...bodyChunks].sort((a, b) => a - b), records: [{ key: id, value: replacement }] },
      },
    });
    expect(refusal(() => loadProgramUpdate(base, update))).toEqual({
      problem: "out-of-range",
      message: `The program update keeps part 0 of the choices of chunk ${id} block 0, and the chunk has 0 blocks.`,
    });
  });

  test("is refused, as a program is, when it holds a record of parts that names no part", () => {
    const root = programSession(SCRIPT).root;
    const file = decodePacked(packProgram(root));
    if (!isPackedProgram(file)) {
      throw new Error("A root packs as a program.");
    }
    const partless = file.sections.chunks.records.find(
      ({ key }) => !file.sections.chunkParts.records.some((record) => record.key === key),
    )!.key;
    const records = [...file.sections.chunkParts.records, { key: partless, value: NO_PARTS }].sort((a, b) => a.key - b.key);
    const program = encodePacked({ header: file.header, sections: { ...file.sections, chunkParts: { removed: [], records } } });
    expect(refusal(() => loadProgram(program))).toEqual({
      problem: "malformed",
      message: `The packed program holds a record of parts for chunk ${partless} that names no part, and a chunk with no part has no record.`,
    });
    const choice = choiceChunkOf(root);
    const update = encodePacked({
      header: { ...file.header, id: root.id + 1, since: root.id, base: root.id },
      sections: {
        chunks: { removed: [], records: [{ key: chunkId(choice), value: choice.slice() }] },
        chunkParts: { removed: [], records: [{ key: chunkId(choice), value: NO_PARTS }] },
      },
    });
    expect(refusal(() => loadProgramUpdate(loadProgram(packProgram(root)), update))?.message).toBe(
      `The program update holds a record of parts for chunk ${chunkId(choice)} that names no part, and a chunk with no part has no record.`,
    );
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
