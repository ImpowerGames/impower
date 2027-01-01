import { describe, expect, test } from "vitest";
import { ByteWriter } from "../../src/program/ByteWriter";
import { chunkPartsOf, recordChunkParts } from "../../src/program/chunkParts";
import { PackedProgramError } from "../../src/program/PackedProgramError";
import { loadProgram, loadProgramUpdate } from "../../src/program/loadProgram";
import { packProgram, packProgramUpdate } from "../../src/program/packProgram";
import type { PackedHeader, PackedProgram, PackedSections } from "../../src/program/packedProgram";
import { decodePacked, encodePacked, isPackedProgram } from "../../src/program/packedProgramCodec";
import {
  B_BREAK,
  B_RESUME,
  BLOCK_ROW_WORDS,
  EXPORT_ROW_WORDS,
  H_BLOCK_ROWS,
  H_CODE_WORDS,
  H_EXPORT_ROWS,
  H_FINGERPRINT,
  H_LINE_ROWS,
  H_REFERENCE_ROWS,
  HEADER_WORDS,
  LINE_ROW_WORDS,
  blockTableStart,
  chunkId,
  exportTableStart,
  lineTableStart,
  referenceTableStart,
} from "../../src/program/ProgramChunk";
import { ProgramRoot } from "../../src/program/ProgramRoot";
import { SymbolKind, UNDEFINED_KIND } from "../../src/program/ProgramSymbols";
import { replaceEdit } from "../incremental/incremental";
import { editingSession, firstDifference, scriptProject } from "./packedProgramHarness";

const STORY = `store hp = 100
define character.hero {
  name = "Hero"
}

scene start
  First line.
  label here
  if hp > 1 then
    Strong.
  end
  -> finale
end

scene finale
  The end.
end

function double(n)
  return n * 2
end
`;

const editing = () => editingSession(scriptProject("malformed", [["main.sd", STORY]]));

const compiled = () => {
  const root = editing().compile()!;
  const bytes = packProgram(root);
  const file = decodePacked(bytes);
  if (!isPackedProgram(file)) {
    throw new Error("A root packs as a program.");
  }
  return { root, bytes, file };
};

const refusal = (run: () => unknown): { problem: string; message: string } | null => {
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

const patched = (bytes: Uint8Array, at: number, value: number): Uint8Array => {
  const copy = bytes.slice();
  new DataView(copy.buffer).setUint32(at, value, true);
  return copy;
};

type Sections = { -readonly [K in keyof PackedSections]: PackedSections[K] };

const changed = (
  file: PackedProgram,
  change: (sections: Sections, header: PackedHeader) => Partial<PackedHeader> | void,
): Uint8Array => {
  const sections = structuredClone(file.sections) as Sections;
  const header = { ...file.header, ...change(sections, file.header) };
  return encodePacked({ header, sections });
};

const firstKey = (records: readonly { key: number }[]): number => records[0]!.key;

describe("a malformed packed program is refused with an error that names what is wrong", () => {
  test("bytes that are no packed program", () => {
    const { bytes } = compiled();
    expect(refusal(() => loadProgram(new Uint8Array(0)))).toMatchObject({
      problem: "not-a-packed-program",
      message: expect.stringContaining("SPARKPGM"),
    });
    expect(refusal(() => loadProgram(patched(bytes, 0, 0)))?.problem).toBe(
      "not-a-packed-program",
    );
  });

  test("a tag or directive that is not one the compiler writes", () => {
    const { file } = compiled();
    const withTag = (tag: unknown) =>
      changed(file, (sections) => {
        sections.tags = { ...sections.tags, items: [...sections.tags.items, tag as never] };
      });
    const withDirective = (directive: unknown) =>
      changed(file, (sections) => {
        sections.directives = { ...sections.directives, items: [...sections.directives.items, directive as never] };
      });
    for (const tag of [null, 42, {}, { name: 1 }, { name: "b", level: Infinity }, { closes: true, name: "b" }, { name: "b", extra: 1 }]) {
      expect(refusal(() => loadProgram(withTag(tag))), JSON.stringify(tag)).toMatchObject({
        problem: "malformed",
        message: expect.stringContaining("not a tag as the compiler writes one"),
      });
    }
    for (const directive of [
      null,
      {},
      { kind: "image" },
      { kind: "other", assets: [], clauses: {} },
      { kind: "image", assets: [1], clauses: {} },
      { kind: "image", assets: [], clauses: { over: Infinity } },
      { kind: "image", assets: [], clauses: {}, with: [{ name: "shake" }] },
      { kind: "image", assets: [], clauses: {}, with: [] },
      { assets: [], kind: "image", clauses: {} },
    ]) {
      expect(refusal(() => loadProgram(withDirective(directive))), JSON.stringify(directive)).toMatchObject({
        problem: "malformed",
        message: expect.stringContaining("not a directive as the compiler writes one"),
      });
    }
    expect(refusal(() => loadProgram(withTag({ name: "unread" })))).toBeNull();
    expect(
      refusal(() =>
        loadProgram(
          withDirective({ kind: "image", control: "show", target: "backdrop", assets: ["a"], clauses: { over: 0.5 }, with: [{ name: "shake", clauses: {} }] }),
        ),
      ),
    ).toBeNull();
  });

  test("a version the reader does not know", () => {
    const { bytes } = compiled();
    expect(new DataView(bytes.buffer).getUint32(8, true)).toBe(7);
    for (const version of [6, 8]) {
      expect(refusal(() => loadProgram(patched(bytes, 8, version)))).toEqual({
        problem: "unknown-version",
        message: `The packed program is written in version ${version} of the format, and this reader reads version 7.`,
      });
    }
  });

  test("a program cut short at any byte", () => {
    const { bytes } = compiled();
    const accepted: number[] = [];
    const problems = new Set<string>();
    for (let length = 0; length < bytes.length; length += 1) {
      const refused = refusal(() => loadProgram(bytes.subarray(0, length)));
      if (!refused) {
        accepted.push(length);
      } else {
        problems.add(refused.problem);
      }
    }
    expect(accepted).toEqual([]);
    expect([...problems].sort()).toEqual(["not-a-packed-program", "truncated"]);
    expect(refusal(() => loadProgram(bytes.subarray(0, bytes.length - 1)))?.message).toMatch(
      /structDefinitions section .* and \d+ are left|runs from byte \d+ to byte \d+, and the file ends at byte \d+/,
    );
  });

  test("bytes after the last section", () => {
    const { bytes } = compiled();
    const longer = new Uint8Array(bytes.length + 4);
    longer.set(bytes);
    expect(refusal(() => loadProgram(longer))).toMatchObject({
      problem: "malformed",
      message: expect.stringContaining("after its last field"),
    });
  });

  const withKind = (
    s: Sections,
    placed: (value: Sections["sequences"]["records"][number]["value"]) => boolean,
    kind: number,
  ): Sections["sequences"] => {
    const at = s.sequences.records.findIndex((record) => placed(record.value));
    return {
      removed: [],
      records: s.sequences.records.map((record, i) =>
        i === at ? { key: record.key, value: { ...record.value, kind } } : record,
      ),
    };
  };

  const OUT_OF_RANGE: [string, (sections: Sections, header: PackedHeader) => Partial<PackedHeader> | void, RegExp][] = [
    [
      "a flow that is no sequence",
      (s) => {
        s.flowOrder = [999, ...s.flowOrder.slice(1)];
      },
      /names sequence 999 as a flow, and the program holds no such sequence/,
    ],
    [
      "a sequence that lists a chunk the program does not hold",
      (s) => {
        const [first, ...rest] = s.sequences.records;
        s.sequences = {
          removed: [],
          records: [
            { key: first!.key, value: { ...first!.value, chunks: [99999], lineStarts: [0] } },
            ...rest,
          ],
        };
      },
      /lists chunk 99999 in sequence \d+, and the program holds no such chunk/,
    ],
    [
      "a sequence whose flow is no symbol",
      (s) => {
        const [first, ...rest] = s.sequences.records;
        s.sequences = {
          removed: [],
          records: [{ key: first!.key, value: { ...first!.value, flow: 999 } }, ...rest],
        };
      },
      /names symbol 999 as the flow of sequence \d+/,
    ],
    [
      "a sequence whose owner is no chunk",
      (s) => {
        const [first, ...rest] = s.sequences.records;
        s.sequences = {
          removed: [],
          records: [{ key: first!.key, value: { ...first!.value, owner: 99999 } }, ...rest],
        };
      },
      /names chunk 99999 as the owner of sequence \d+/,
    ],
    [
      "a body of a kind no symbol has",
      (s) => {
        s.sequences = withKind(s, (value) => value.owner !== -1, 9);
      },
      /gives sequence \d+ the kind 9, which is no kind of symbol/,
    ],
    [
      "a flow of a label's kind",
      (s) => {
        s.sequences = withKind(s, (value) => value.owner === -1 && value.flow !== -1, SymbolKind.Label);
      },
      /gives sequence \d+ the kind 4, and a flow is a scene, a branch or a function/,
    ],
    [
      "a flow of no kind",
      (s) => {
        s.sequences = withKind(s, (value) => value.owner === -1 && value.flow !== -1, UNDEFINED_KIND);
      },
      /gives sequence \d+ the kind -1, and a flow is a scene, a branch or a function/,
    ],
    [
      "a script's declarations of a scene's kind",
      (s) => {
        s.sequences = withKind(s, (value) => value.owner === -1 && value.flow === -1, SymbolKind.Scene);
      },
      /gives sequence \d+ the kind 1, and a script's declarations have no kind/,
    ],
    [
      "an initialization chunk the program does not hold",
      (s) => {
        s.initialization = [99999];
      },
      /initializes with chunk 99999/,
    ],
    [
      "a kind for a symbol past the symbol table",
      (s) => {
        s.kinds = { removed: [], records: [...s.kinds.records, { key: 999, value: 4 }] };
      },
      /gives a kind to symbol 999, and the program holds \d+ symbols/,
    ],
    ...[77, UNDEFINED_KIND, SymbolKind.Scene, SymbolKind.Branch].map(
      (kind): (typeof OUT_OF_RANGE)[number] => [
        `the kind ${kind} held for a symbol`,
        (s) => {
          const [first, ...rest] = s.kinds.records;
          s.kinds = { removed: [], records: [{ key: first!.key, value: kind }, ...rest] };
        },
        new RegExp(
          `gives symbol \\d+ the kind ${kind}, and the kind a program holds for a symbol is a function's, a label's, an alternator's or a choice's`,
        ),
      ],
    ),
    [
      "a kind removed that the program does not give",
      (s) => {
        const [first, ...rest] = s.kinds.records;
        s.kinds = { removed: [first!.key], records: rest };
      },
      /removes the kind of symbol \d+, which the program gives none/,
    ],
    [
      "a label for a symbol past the symbol table",
      (s) => {
        s.labels = { removed: [], records: [...s.labels.records, { key: 999, value: "x" }] };
      },
      /names symbol 999 as a labelled symbol/,
    ],
    [
      "a run file for a symbol past the symbol table",
      (s) => {
        s.runFiles = {
          removed: [],
          records: [{ key: 999, value: { uri: "inmemory:///run.sdm", label: "run" } }],
        };
      },
      /names symbol 999 as a run file's symbol/,
    ],
    [
      "a count id past the number of counted symbols",
      (s, header) => {
        s.countIds = { base: 0, items: [header.counted, ...s.countIds.items.slice(1)] };
      },
      /gives a symbol the count id \d+, and the next count id is 0/,
    ],
    [
      "two symbols given one count id",
      (s) => {
        s.countIds = { base: 0, items: [0, 0, ...s.countIds.items.slice(2)] };
      },
      /gives a symbol the count id 0, and the next count id is 1/,
    ],
    [
      "more symbols counted than have count ids",
      (_, header) => ({ counted: header.counted + 1 }),
      /counts \d+ symbols, and its count ids end at \d+/,
    ],
    [
      "a remap to a symbol the next generation does not hold",
      (s, header) => {
        s.symbolRemaps = [Int32Array.of(999)];
        return { generation: header.generation + 1 };
      },
      /maps a symbol of generation 0 to symbol 999, and generation 1 holds \d+ symbols/,
    ],
    [
      "a sequence placed in a block its owner does not have",
      (s) => {
        s.sequences = {
          removed: [],
          records: s.sequences.records.map((record) =>
            record.value.owner >= 0
              ? { key: record.key, value: { ...record.value, block: 9 } }
              : record,
          ),
        };
      },
      /names block 9 as the place of sequence \d+, and its owner has \d+ blocks/,
    ],
    [
      "a sequence placed in a block with no owner",
      (s) => {
        s.sequences = {
          removed: [],
          records: s.sequences.records.map((record) =>
            record.value.owner < 0
              ? { key: record.key, value: { ...record.value, block: 0 } }
              : record,
          ),
        };
      },
      /names block 0 as the place of sequence \d+, and its owner has 0 blocks/,
    ],
  ];

  test.each(OUT_OF_RANGE)("an index out of range: %s", (_name, change, message) => {
    const { file } = compiled();
    expect(refusal(() => loadProgram(changed(file, change)))).toMatchObject({
      problem: "out-of-range",
      message: expect.stringMatching(message),
    });
  });

  const MALFORMED: [string, (sections: Sections, header: PackedHeader) => Partial<PackedHeader> | void, RegExp][] = [
    [
      "a chunk listed by two sequences",
      (s) => {
        const [first, second, ...rest] = s.sequences.records;
        s.sequences = {
          removed: [],
          records: [
            first!,
            { key: second!.key, value: { ...second!.value, chunks: first!.value.chunks, lineStarts: first!.value.lineStarts } },
            ...rest,
          ],
        };
      },
      /places chunk \d+ in two sequences/,
    ],
    [
      "a chunk no sequence lists",
      (s) => {
        const [first, ...rest] = s.sequences.records;
        s.sequences = {
          removed: [],
          records: [{ key: first!.key, value: { ...first!.value, chunks: [], lineStarts: [] } }, ...rest],
        };
      },
      /holds chunk \d+, which no sequence lists/,
    ],
    [
      "a chunk held under another chunk's id",
      (s) => {
        const [first, second, ...rest] = s.chunks.records;
        s.chunks = {
          removed: [],
          records: [{ key: first!.key, value: second!.value }, second!, ...rest],
        };
      },
      /holds under chunk \d+ a chunk whose header names chunk \d+/,
    ],
    [
      "a chunk shorter than its header says",
      (s) => {
        const [first, ...rest] = s.chunks.records;
        s.chunks = {
          removed: [],
          records: [{ key: first!.key, value: first!.value.slice(0, first!.value.length - 1) }, ...rest],
        };
      },
      /holds chunk \d+ in \d+ words, and its header counts \d+/,
    ],
    [
      "a symbol with no count id",
      (s) => {
        s.countIds = { base: 0, items: s.countIds.items.slice(1) };
      },
      /adds \d+ symbols and \d+ count ids/,
    ],
    [
      "a list that does not start at its first entry",
      (s) => {
        s.strings = { base: 3, items: s.strings.items };
      },
      /starts its strings at entry 3, and a program's lists start at entry 0/,
    ],
    [
      "a string held twice",
      (s) => {
        s.strings = { base: 0, items: [...s.strings.items, s.strings.items[0]!] };
      },
      /holds ".*" twice among its strings, and a table holds an entry once/,
    ],
    [
      "a byte string held twice",
      (s) => {
        s.strings = {
          base: 0,
          items: [...s.strings.items, Uint8Array.of(0xff, 0x41), Uint8Array.of(0xff, 0x41)],
        };
      },
      /holds the byte string "ÿA" twice among its strings, and a table holds an entry once/,
    ],
    [
      "a byte string with no byte above 0x7F",
      (s) => {
        s.strings = { base: 0, items: [...s.strings.items, Uint8Array.of(0x41, 0x42)] };
      },
      /holds a byte string at byte \d+ with no byte above 0x7F, and such a string is written as a text/,
    ],
    [
      "a number held twice",
      (s) => {
        s.numbers = { base: 0, items: [0, -0, 1.5, -0] };
      },
      /holds -0 twice among its numbers, and a table holds an entry once/,
    ],
    [
      "a symbol named twice",
      (s) => {
        s.symbols = { base: 0, items: [...s.symbols.items, s.symbols.items[0]!] };
        s.countIds = { base: 0, items: [...s.countIds.items, -1] };
      },
      /holds "start" twice among its symbols, and a table holds an entry once/,
    ],
    [
      "a flow listed twice",
      (s) => {
        s.flowOrder = [s.flowOrder[0]!, ...s.flowOrder];
      },
      /lists sequence \d+ twice among its flows/,
    ],
    [
      "a constant named twice",
      (s) => {
        s.constantNames = ["LIMIT", "LIMIT"];
      },
      /names one constant twice/,
    ],
    [
      "story tables the header says the program lacks",
      () => ({ tables: false }),
      /header says the program has no story tables/,
    ],
    [
      "fewer symbol remaps than generations",
      (_, header) => ({ generation: header.generation + 1 }),
      /is of generation \d+ and holds \d+ symbol remaps/,
    ],
  ];

  test.each(MALFORMED)("a program at odds with itself: %s", (_name, change, message) => {
    const { file } = compiled();
    expect(refusal(() => loadProgram(changed(file, change)))).toEqual({
      problem: "malformed",
      message: expect.stringMatching(message),
    });
  });

  test("numbers that differ only in their sign bit are two entries, and a NaN is one", () => {
    const { file } = compiled();
    const numbers = [0, -0, NaN, 1.5];
    const loaded = loadProgram(
      changed(file, (s) => {
        s.numbers = { base: 0, items: numbers };
      }),
    );
    expect(loaded.table.numbers.map((n, i) => Object.is(n, numbers[i]))).toEqual([true, true, true, true]);
    expect(
      refusal(() =>
        loadProgram(
          changed(file, (s) => {
            s.numbers = { base: 0, items: [NaN, 2.5, NaN] };
          }),
        ),
      ),
    ).toEqual({
      problem: "malformed",
      message: "The packed program holds NaN twice among its numbers, and a table holds an entry once.",
    });
  });

  test("keys out of order, padding that is not zero, a misplaced section and an absent one", () => {
    const { bytes, file } = compiled();
    const swapped = changed(file, (s) => {
      s.labels = {
        removed: [],
        records: [
          { key: 2, value: "b" },
          { key: 1, value: "a" },
        ],
      };
    });
    expect(refusal(() => loadProgram(swapped))).toMatchObject({
      problem: "malformed",
      message: expect.stringContaining("lists the key 1 after 2"),
    });
    const view = new DataView(bytes.buffer);
    const directory = 36;
    const stringsAt = view.getUint32(directory, true);
    const numbersAt = view.getUint32(directory + 8, true);
    expect(stringsAt % 8).toBe(0);
    expect(stringsAt).toBeGreaterThan(directory + 17 * 8);
    const padded = bytes.slice();
    padded[stringsAt - 1] = 1;
    expect(refusal(() => loadProgram(padded))?.message).toContain(
      `a byte that is not zero in the padding at byte ${stringsAt - 1}`,
    );
    expect(refusal(() => loadProgram(patched(bytes, directory + 8, numbersAt + 8)))).toMatchObject({
      problem: "malformed",
      message: expect.stringContaining(`numbers section is placed at byte ${numbersAt + 8}`),
    });
    const absent = patched(patched(bytes, directory + 8, 0), directory + 12, 0);
    expect(refusal(() => loadProgram(absent))).toMatchObject({
      problem: "malformed",
      message: expect.stringContaining("holds no numbers section"),
    });
    expect(refusal(() => loadProgram(patched(bytes, 32, 8)))?.message).toContain(
      "holds the flags 8",
    );
  });

  test("an id past the largest an id may be, read from a file and written from a root", () => {
    const { bytes, file } = compiled();
    const flowOrderAt = new DataView(bytes.buffer).getUint32(36 + 10 * 8, true);
    expect(refusal(() => loadProgram(patched(bytes, flowOrderAt + 4, 0x80000000)))).toMatchObject({
      problem: "out-of-range",
      message: expect.stringMatching(/flowOrder section holds the id 2147483648 at byte \d+, and an id is at most 2147483647/),
    });
    expect(refusal(() => loadProgram(patched(bytes, 16, 0x80000000)))).toMatchObject({
      problem: "out-of-range",
      message: expect.stringContaining("header holds the id 2147483648 at byte 16"),
    });
    expect(
      refusal(() =>
        changed(file, (s) => {
          s.flowOrder = [2 ** 31];
        }),
      ),
    ).toEqual({
      problem: "unpackable",
      message: "A packed program writes an id from 0 to 2147483647, and the root holds 2147483648 for one.",
    });
    expect(refusal(() => changed(file, () => ({ id: 2 ** 31 })))?.problem).toBe("unpackable");
    expect(refusal(() => changed(file, () => ({ since: 2 ** 31 })))?.problem).toBe("unpackable");
  });

  test("a root named by an id below -1, read from a file and written from a root", () => {
    const { root, bytes, file } = compiled();
    const SINCE = 20;
    const BASE = 24;
    for (const at of [SINCE, BASE]) {
      expect(refusal(() => loadProgram(patched(bytes, at, 0xfffffffe)))).toEqual({
        problem: "out-of-range",
        message: `The packed program's header holds the id 4294967294 at byte ${at}, and an id is at most 2147483647, or -1 for none.`,
      });
    }
    const written = {
      problem: "unpackable",
      message:
        "A packed program writes an id, or -1 for none, from -1 to 2147483647, and the root holds -2 for one.",
    };
    expect(refusal(() => changed(file, () => ({ since: -2 })))).toEqual(written);
    const before = new ProgramRoot({ ...root.parts, since: -2 });
    expect(refusal(() => packProgram(before))).toEqual(written);
    expect(refusal(() => packProgramUpdate(new ProgramRoot({ ...before.parts, id: root.id + 1 }), root))).toEqual(written);
    expect(decodePacked(changed(file, () => ({ since: -1 }))).header.since).toBe(-1);
  });

  test("a record or a count that needs more bytes than its section holds is malformed, not truncated", () => {
    const bytes = changed(compiled().file, (s) => {
      s.labels = { removed: [], records: [{ key: 0, value: "a shown label" }] };
    });
    const view = new DataView(bytes.buffer);
    const labelsAt = view.getUint32(36 + 6 * 8, true);
    const records = view.getUint32(labelsAt + 4, true);
    expect(records).toBe(1);
    expect(refusal(() => loadProgram(patched(bytes, labelsAt + 8 + records * 8, 100)))).toMatchObject({
      problem: "malformed",
      message: expect.stringMatching(/labels section, entry \d+ needs 100 bytes at byte \d+, and \d+ are left/),
    });
    const flowOrderAt = view.getUint32(36 + 10 * 8, true);
    expect(refusal(() => loadProgram(patched(bytes, flowOrderAt, 1000000)))).toMatchObject({
      problem: "malformed",
      message: expect.stringMatching(/flowOrder section counts 1000000 entries/),
    });
  });

  test("a map whose whole-number keys are not first and ascending", () => {
    const { file } = compiled();
    const written = (map: Record<string, number>, first: string, second: string) => {
      const bytes = changed(file, (s) => {
        s.structDefinitions = { kind: { name: map } };
      });
      const view = new DataView(bytes.buffer);
      const from = view.getUint32(36 + 13 * 8, true);
      const keyAt = (key: string) => {
        const text = [1, 0, 0, 0, key.charCodeAt(0), 0, 0, 0];
        return bytes.findIndex((_, i) => i >= from && text.every((byte, k) => bytes[i + k] === byte)) + 4;
      };
      const swapped = bytes.slice();
      swapped[keyAt(first)] = second.charCodeAt(0);
      swapped[keyAt(second)] = first.charCodeAt(0);
      return { bytes, swapped };
    };
    const numbered = written({ 1: 7.5, 2: 8.5 }, "1", "2");
    expect(Object.keys(loadProgram(numbered.bytes).tables!.structDefinitions["kind"]!["name"])).toEqual(["1", "2"]);
    expect(refusal(() => loadProgram(numbered.swapped))).toMatchObject({
      problem: "malformed",
      message: expect.stringContaining('writes the key "1" out of order'),
    });
    const mixed = written({ 1: 7.5, b: 8.5 }, "1", "b");
    expect(Object.keys(loadProgram(mixed.bytes).tables!.structDefinitions["kind"]!["name"])).toEqual(["1", "b"]);
    expect(refusal(() => loadProgram(mixed.swapped))).toMatchObject({
      problem: "malformed",
      message: expect.stringContaining('writes the key "1" out of order'),
    });
  });

  test("a string that is not UTF-8 and a struct value of no kind", () => {
    const { bytes } = compiled();
    const view = new DataView(bytes.buffer);
    const stringsAt = view.getUint32(36, true);
    const firstText = stringsAt + 12;
    expect(view.getUint32(stringsAt + 8, true)).toBeGreaterThan(0);
    const invalid = bytes.slice();
    invalid[firstText] = 0xff;
    expect(refusal(() => loadProgram(invalid))).toMatchObject({
      problem: "malformed",
      message: expect.stringContaining("is not UTF-8"),
    });
    const structsAt = view.getUint32(36 + 13 * 8, true);
    const structsSize = view.getUint32(36 + 13 * 8 + 4, true);
    const kinds: number[] = [];
    for (let at = structsAt; at + 4 <= structsAt + structsSize; at += 4) {
      if (view.getUint32(at, true) === 4) {
        kinds.push(at);
      }
    }
    const refused = kinds
      .map((at) => refusal(() => loadProgram(patched(bytes, at, 99))))
      .filter((r) => r?.message.includes("holds a value of kind 99"));
    expect(refused.length).toBeGreaterThan(0);
  });
});

describe("a program whose stored orders and kinds do not fit its rows is refused", () => {
  const topLevel = (s: Sections, flow: boolean) =>
    s.sequences.records.find(
      (record) => record.value.owner === -1 && (record.value.flow !== -1) === flow,
    )!;

  const withSequence = (s: Sections, like: Sections["sequences"]["records"][number]): number => {
    const key = Math.max(...s.sequences.records.map((record) => record.key)) + 1;
    s.sequences = {
      removed: [],
      records: [...s.sequences.records, { key, value: { ...like.value, chunks: [], lineStarts: [] } }],
    };
    return key;
  };

  const withChunk = (s: Sections, key: number, value: Int32Array): Sections["chunks"] => ({
    removed: [],
    records: s.chunks.records.map((record) => (record.key === key ? { key, value } : record)),
  });

  const withExports = (chunk: Int32Array, rows: readonly number[]): Int32Array => {
    const at = exportTableStart(chunk);
    const held = chunk[H_EXPORT_ROWS]! * EXPORT_ROW_WORDS;
    const words = new Int32Array(chunk.length - held + rows.length);
    words.set(chunk.subarray(0, at));
    words.set(rows, at);
    words.set(chunk.subarray(at + held), at + rows.length);
    words[H_EXPORT_ROWS] = rows.length / EXPORT_ROW_WORDS;
    return words;
  };

  const UNFITTING: [string, (sections: Sections) => void, RegExp][] = [
    [
      "a flow left out of the order of the flows",
      (s) => {
        s.flowOrder = s.flowOrder.slice(1);
      },
      /holds sequence \d+ as the top-level sequence of flow \d+, and its flows do not list it/,
    ],
    [
      "a body listed among the flows",
      (s) => {
        const body = s.sequences.records.find((record) => record.value.owner !== -1)!;
        s.flowOrder = [...s.flowOrder, body.key];
      },
      /lists sequence \d+ among its flows, and that sequence is the body of block \d+ of chunk \d+/,
    ],
    [
      "a script's declarations listed among the flows",
      (s) => {
        s.flowOrder = [...s.flowOrder, topLevel(s, false).key];
      },
      /lists sequence \d+ among its flows, and that sequence is the declarations of \S+\.$/,
    ],
    [
      "two top-level sequences of one flow, both listed",
      (s) => {
        s.flowOrder = [...s.flowOrder, withSequence(s, topLevel(s, true))];
      },
      /holds sequences \d+ and \d+ as the top-level sequence of flow \d+, and a flow has one/,
    ],
    [
      "two top-level sequences of one flow, one listed",
      (s) => {
        withSequence(s, topLevel(s, true));
      },
      /holds sequences \d+ and \d+ as the top-level sequence of flow \d+, and a flow has one/,
    ],
    [
      "two declaration sequences of one script",
      (s) => {
        withSequence(s, topLevel(s, false));
      },
      /holds sequences \d+ and \d+ as the declarations of \S+, and a script has one/,
    ],
    [
      "a kind given to a symbol that is a flow",
      (s) => {
        s.kinds = {
          removed: [],
          records: [
            ...s.kinds.records,
            { key: topLevel(s, true).value.flow, value: SymbolKind.Function },
          ].sort((a, b) => a.key - b.key),
        };
      },
      /gives symbol \d+ the kind 3, and the symbol is a flow, whose kind its sequence gives/,
    ],
    [
      "an initialization that runs none of the declarations",
      (s) => {
        s.initialization = [];
      },
      /holds chunk \d+ in a script's declarations, and its initialization does not run it/,
    ],
    [
      "an initialization that leaves one declaration out",
      (s) => {
        s.initialization = s.initialization.slice(1);
      },
      /holds chunk \d+ in a script's declarations, and its initialization does not run it/,
    ],
    [
      "an initialization that runs a declaration twice",
      (s) => {
        s.initialization = [...s.initialization, s.initialization[0]!];
      },
      /initializes with chunk \d+ twice/,
    ],
    [
      "an initialization that runs a chunk of a flow",
      (s) => {
        s.initialization = [...s.initialization, topLevel(s, true).value.chunks[0]!];
      },
      /initializes with chunk \d+, which no script's declarations hold/,
    ],
    [
      "a label a chunk exports, and no kind for it",
      (s) => {
        s.kinds = { removed: [], records: [] };
      },
      /holds chunk \d+, which exports symbol \d+, and holds no kind for it; what a chunk exports is a function or a label/,
    ],
    [
      "a label a chunk exports, held as a choice",
      (s) => {
        s.kinds = {
          removed: [],
          records: s.kinds.records.map(({ key }) => ({ key, value: SymbolKind.Choice })),
        };
      },
      /holds chunk \d+, which exports symbol \d+, and holds the kind 6 for it; what a chunk exports is a function or a label/,
    ],
    [
      "a label's kind for a symbol no chunk exports",
      (s) => {
        const label = s.kinds.records[0]!.key;
        const exporting = s.chunks.records.find(
          ({ value }) => value[H_EXPORT_ROWS]! > 0 && value[exportTableStart(value)] === label,
        )!;
        s.chunks = withChunk(s, exporting.key, withExports(exporting.value, []));
      },
      /gives symbol \d+ the kind 4, a function's or a label's, and no chunk exports the symbol/,
    ],
    [
      "a flow given a function's kind that no chunk exports",
      (s) => {
        s.sequences = {
          removed: [],
          records: s.sequences.records.map((record) =>
            record.value.owner === -1 && record.value.kind === SymbolKind.Scene
              ? { key: record.key, value: { ...record.value, kind: SymbolKind.Function } }
              : record,
          ),
        };
      },
      /gives flow \d+ a function's kind, and no chunk exports the symbol, so a call has nowhere to enter/,
    ],
    [
      "a body given a first line of its own",
      (s) => {
        s.sequences = {
          removed: [],
          records: s.sequences.records.map((record) =>
            record.value.owner === -1
              ? record
              : { key: record.key, value: { ...record.value, firstLine: 777 } },
          ),
        };
      },
      /gives sequence \d+, the body of block \d+ of chunk \d+, the first line 777, and a body's first line is -1, since its owner says where it starts/,
    ],
    [
      "a label that repeats its symbol's name",
      (s) => {
        const key = s.symbols.items.indexOf("double");
        s.labels = {
          removed: [],
          records: [...s.labels.records, { key, value: "double" }].sort((a, b) => a.key - b.key),
        };
      },
      /gives symbol \d+ its own name as its label, and a label is held where it differs from the name/,
    ],
    [
      "a scene's flow that a chunk exports",
      (s) => {
        const scene = s.sequences.records.find(
          ({ value }) => value.owner === -1 && value.kind === SymbolKind.Scene,
        )!;
        const plain = s.chunks.records.find(({ value }) => value[H_EXPORT_ROWS] === 0)!;
        s.chunks = withChunk(s, plain.key, withExports(plain.value, [scene.value.flow, 0]));
      },
      /holds chunk \d+, which exports symbol \d+, and the symbol is a flow that is no function/,
    ],
  ];

  test.each(UNFITTING)("%s", (_name, change, message) => {
    const { file } = compiled();
    expect(refusal(() => loadProgram(changed(file, change)))).toEqual({
      problem: "malformed",
      message: expect.stringMatching(message),
    });
  });

  test("the program these are made from holds several flows, several declarations, a body and a kind", () => {
    const { file } = compiled();
    expect(file.sections.flowOrder).toHaveLength(3);
    expect(file.sections.initialization.length).toBeGreaterThan(1);
    expect(file.sections.sequences.records.some((record) => record.value.owner !== -1)).toBe(true);
    expect(file.sections.kinds.records.map((record) => record.value)).toEqual([SymbolKind.Label]);
  });

  test("the flows may stand in any order, and each script's flows are rebuilt by first line, flows of one line as the order has them", () => {
    const { root, file } = compiled();
    const [first, second, third] = file.sections.flowOrder as [number, number, number];
    const lineOf = (id: number) =>
      file.sections.sequences.records.find((record) => record.key === id)!.value.firstLine;
    expect([lineOf(first) < lineOf(second), lineOf(second) < lineOf(third)]).toEqual([true, true]);
    const [uri] = [...root.parts.scriptFlows.keys()];
    const loadedWith = (order: number[], onOneLine: boolean) =>
      loadProgram(
        changed(file, (s) => {
          s.flowOrder = order;
          s.sequences = {
            removed: [],
            records: s.sequences.records.map((record) =>
              onOneLine && record.key === second
                ? { key: record.key, value: { ...record.value, firstLine: lineOf(first) } }
                : record,
            ),
          };
        }),
      );
    const rebuilt = (order: number[], onOneLine: boolean) => {
      const loaded = loadedWith(order, onOneLine);
      return {
        flows: [...loaded.parts.flows.values()],
        script: [...loaded.parts.scriptFlows],
      };
    };
    expect(rebuilt([third, second, first], false)).toEqual({
      flows: [third, second, first],
      script: [[uri, [first, second, third]]],
    });
    expect(rebuilt([first, second, third], true).script).toEqual([[uri, [first, second, third]]]);
    expect(rebuilt([second, first, third], true).script).toEqual([[uri, [second, first, third]]]);
    expect(rebuilt([third, second, first], true).script).toEqual([[uri, [second, first, third]]]);
  });

  test("a sequence's first line is taken as written, below 0 too", () => {
    const { file } = compiled();
    const flows = new Set(file.sections.flowOrder);
    const shifted = changed(file, (s) => {
      s.sequences = {
        removed: [],
        records: s.sequences.records.map((record) =>
          flows.has(record.key)
            ? { key: record.key, value: { ...record.value, firstLine: record.value.firstLine - 1000 } }
            : record,
        ),
      };
    });
    const loaded = loadProgram(shifted);
    expect([...loaded.sequences()].filter((row) => flows.has(row.id)).map((row) => row.firstLine)).toEqual(
      file.sections.sequences.records
        .filter((record) => flows.has(record.key))
        .map((record) => record.value.firstLine - 1000),
    );
    expect(firstDifference(packProgram(loaded), shifted)).toBe(-1);
  });

  test("a body's own flow and kind are taken as written", () => {
    const { file } = compiled();
    const bodies = file.sections.sequences.records.filter((record) => record.value.owner !== -1);
    expect(bodies.length).toBeGreaterThan(0);
    const rewritten = changed(file, (s) => {
      s.sequences = {
        removed: [],
        records: s.sequences.records.map((record) =>
          record.value.owner === -1
            ? record
            : { key: record.key, value: { ...record.value, flow: -1, kind: SymbolKind.Choice } },
        ),
      };
    });
    const loaded = loadProgram(rewritten);
    expect(
      [...loaded.sequences()].filter((row) => row.owner !== -1).map((row) => [row.flow, row.kind]),
    ).toEqual(bodies.map(() => [-1, SymbolKind.Choice]));
    expect(firstDifference(packProgram(loaded), rewritten)).toBe(-1);
  });

  const TWICE_LABELLED = `scene start
  choose
    * label same
      Hi
      You said hi.
    * label same
      Again
      You said it again.
  end
end
`;

  test("a chunk that exports one symbol at two offsets defines it at the last of them", () => {
    const root = editingSession(scriptProject("labels", [["main.sd", TWICE_LABELLED]])).compile()!;
    const file = decodePacked(packProgram(root));
    if (!isPackedProgram(file)) {
      throw new Error("A root packs as a program.");
    }
    const exporting = file.sections.chunks.records.find(
      ({ value }) => value[H_EXPORT_ROWS] === 2,
    )!;
    const at = exportTableStart(exporting.value);
    const [symbol, first, again, last] = exporting.value.subarray(at, at + 2 * EXPORT_ROW_WORDS);
    expect(again).toBe(symbol);
    expect(first).not.toBe(last);
    const place = (program: ProgramRoot) => [
      program.parts.definitions.chunk[symbol!],
      program.parts.definitions.offset[symbol!],
    ];
    expect(place(root)).toEqual([exporting.key, last]);
    expect(place(loadProgram(encodePacked(file)))).toEqual([exporting.key, last]);
    const exchanged = changed(file, (s) => {
      const words = exporting.value.slice();
      words[at + 1] = last!;
      words[at + 3] = first!;
      s.chunks = {
        removed: [],
        records: s.chunks.records.map((record) =>
          record.key === exporting.key ? { key: record.key, value: words } : record,
        ),
      };
    });
    expect(place(loadProgram(exchanged))).toEqual([exporting.key, first]);
  });

  test("a symbol that two chunks export", () => {
    const { file } = compiled();
    const exporting = file.sections.chunks.records.find(({ value }) => value[H_EXPORT_ROWS]! > 0)!;
    const symbol = exporting.value[exportTableStart(exporting.value)]!;
    const other = file.sections.chunks.records.find(
      ({ key, value }) => key !== exporting.key && value[H_EXPORT_ROWS] === 0,
    )!;
    const bytes = changed(file, (s) => {
      s.chunks = withChunk(s, other.key, withExports(other.value, [symbol, 0]));
    });
    const refused = refusal(() => loadProgram(bytes));
    expect(refused?.problem).toBe("malformed");
    const named = /^The packed program holds chunks (\d+) and (\d+), which both export symbol (\d+), and one chunk defines a symbol\.$/.exec(
      refused!.message,
    )!;
    expect([Number(named[1]), Number(named[2])].sort((a, b) => a - b)).toEqual(
      [exporting.key, other.key].sort((a, b) => a - b),
    );
    expect(Number(named[3])).toBe(symbol);
  });

  test("a chunk that exports a symbol the program does not hold", () => {
    const { file } = compiled();
    const bytes = changed(file, (s) => {
      const exporting = s.chunks.records.find((record) => record.value[H_EXPORT_ROWS]! > 0)!;
      const words = exporting.value.slice();
      words[exportTableStart(words)] = 999;
      s.chunks = {
        removed: [],
        records: s.chunks.records.map((record) =>
          record === exporting ? { key: record.key, value: words } : record,
        ),
      };
    });
    expect(refusal(() => loadProgram(bytes))).toEqual({
      problem: "out-of-range",
      message: expect.stringMatching(
        /holds chunk \d+, which exports symbol 999, and the program holds \d+ symbols/,
      ),
    });
  });

  test("an update that empties the initialization of a program with declarations", () => {
    const { root, file } = compiled();
    const update = encodePacked({
      header: { ...file.header, id: root.id + 1, since: root.id, base: root.id },
      sections: { initialization: [] },
    });
    expect(refusal(() => loadProgramUpdate(loadProgram(packProgram(root)), update))).toEqual({
      problem: "malformed",
      message: expect.stringMatching(
        /^The program update holds chunk \d+ in a script's declarations, and its initialization does not run it\.$/,
      ),
    });
  });

  test("an update that leaves a function without the chunk row that exports it", () => {
    const { root, file } = compiled();
    const double = root.table.symbolIds.get("double")!;
    const exporting = file.sections.chunks.records.find(
      ({ value }) => value[H_EXPORT_ROWS]! > 0 && value[exportTableStart(value)] === double,
    )!;
    const update = encodePacked({
      header: { ...file.header, id: root.id + 1, since: root.id, base: root.id },
      sections: {
        chunks: {
          removed: [],
          records: [{ key: exporting.key, value: withExports(exporting.value, []) }],
        },
      },
    });
    expect(refusal(() => loadProgramUpdate(loadProgram(packProgram(root)), update))).toEqual({
      problem: "malformed",
      message: `The program update gives flow ${double} a function's kind, and no chunk exports the symbol, so a call has nowhere to enter.`,
    });
  });

  test("an update that removes a flow's sequence and keeps the order that lists it, and one that turns a labelled symbol's kind into a flow's", () => {
    const { root, file } = compiled();
    const loaded = () => loadProgram(packProgram(root));
    const header = { ...file.header, id: root.id + 1, since: root.id, base: root.id };
    const owners = new Set(file.sections.sequences.records.map((record) => record.value.owner));
    const gone = file.sections.sequences.records.find(
      (record) =>
        file.sections.flowOrder.includes(record.key) &&
        record.value.chunks.every((chunk) => !owners.has(chunk)),
    )!;
    const removing = encodePacked({
      header,
      sections: {
        sequences: { removed: [gone.key], records: [] },
        chunks: { removed: [...gone.value.chunks].sort((a, b) => a - b), records: [] },
      },
    });
    expect(refusal(() => loadProgramUpdate(loaded(), removing))).toEqual({
      problem: "out-of-range",
      message: `The program update names sequence ${gone.key} as a flow, and the program holds no such sequence.`,
    });
    const labelled = file.sections.kinds.records[0]!.key;
    const first = file.sections.sequences.records.find(
      (record) => record.key === file.sections.flowOrder[0],
    )!;
    const reflowed = encodePacked({
      header,
      sections: {
        sequences: {
          removed: [],
          records: [{ key: first.key, value: { ...first.value, flow: labelled } }],
        },
      },
    });
    expect(refusal(() => loadProgramUpdate(loaded(), reflowed))).toEqual({
      problem: "malformed",
      message: `The program update gives symbol ${labelled} the kind ${SymbolKind.Label}, and the symbol is a flow, whose kind its sequence gives.`,
    });
  });
});

describe("a chunk is refused unless its tables fit its code and name what the program holds", () => {
  const LOOPING = `store hp = 3

scene start
  First line.
  if hp > 2 then
    Strong.
  elseif hp > 1 then
    Weak.
  else
    Gone.
  end
  for i = 1, 3 do
    Pass {i}.
    if i == 2 then
      break
    end
  end
  label here
  -> finale
end

scene finale
  The end.
end
`;

  const looping = (): PackedProgram => {
    const root = editingSession(scriptProject("chunks", [["main.sd", LOOPING]])).compile()!;
    const file = decodePacked(packProgram(root));
    if (!isPackedProgram(file)) {
      throw new Error("A root packs as a program.");
    }
    return file;
  };

  const withChunk = (
    file: PackedProgram,
    holds: (words: Int32Array) => boolean,
    rewrite: (words: Int32Array) => Int32Array | void,
  ): Uint8Array =>
    changed(file, (s) => {
      const record = s.chunks.records.find(({ value }) => holds(value));
      if (!record) {
        throw new Error("The story compiles to no such chunk.");
      }
      const value = rewrite(record.value) ?? record.value;
      s.chunks = {
        removed: [],
        records: s.chunks.records.map((held) => (held === record ? { key: held.key, value } : held)),
      };
    });

  const withCode = (words: Int32Array, added: number): Int32Array => {
    const end = HEADER_WORDS + words[H_CODE_WORDS]!;
    const longer = new Int32Array(words.length + added);
    longer.set(words.subarray(0, end));
    longer.set(words.subarray(end), end + added);
    longer[H_CODE_WORDS] = words[H_CODE_WORDS]! + added;
    return longer;
  };

  const any = () => true;
  const withLineRows = (rows: number) => (words: Int32Array) => words[H_LINE_ROWS]! >= rows;
  const withTwoLineRowsApart = (words: Int32Array) =>
    words[H_LINE_ROWS]! >= 2 &&
    words[lineTableStart(words) + LINE_ROW_WORDS]! > words[lineTableStart(words)]!;
  const withExports = (words: Int32Array) => words[H_EXPORT_ROWS]! > 0;
  const withBlocks = (words: Int32Array) => words[H_BLOCK_ROWS]! > 0;
  const loopBlock = (words: Int32Array): number =>
    Array.from({ length: words[H_BLOCK_ROWS]! }, (_, block) => block).find(
      (block) => words[blockTableStart(words) + block * BLOCK_ROW_WORDS + B_BREAK]! !== -1,
    ) ?? -1;
  const withLoop = (words: Int32Array) => loopBlock(words) >= 0;
  const withReferences = (words: Int32Array) => words[H_REFERENCE_ROWS]! > 0;

  const UNFIT: [
    string,
    (words: Int32Array) => boolean,
    (words: Int32Array) => Int32Array | void,
    "malformed" | "out-of-range",
    RegExp,
  ][] = [
    [
      "code that ends half way through an instruction",
      any,
      (words) => withCode(words, 1),
      "malformed",
      /^The packed program holds chunk \d+ with \d+ words of code, and an instruction is two words\.$/,
    ],
    [
      "more code than an address reaches",
      any,
      (words) => withCode(words, 2 ** 21 - words[H_CODE_WORDS]!),
      "out-of-range",
      /^The packed program holds chunk \d+ with 2097152 words of code, and an address holds an offset below 2097152\.$/,
    ],
    [
      "a line row that starts inside an instruction",
      withLineRows(1),
      (words) => {
        words[lineTableStart(words)] = 1;
      },
      "out-of-range",
      /holds chunk \d+, whose line row 0 is at offset 1, and its code is \d+ instructions of two words/,
    ],
    [
      "a line row that starts past the code",
      withLineRows(1),
      (words) => {
        words[lineTableStart(words)] = words[H_CODE_WORDS]! + 2;
      },
      "out-of-range",
      /holds chunk \d+, whose line row 0 is at offset \d+, and its code is \d+ instructions of two words/,
    ],
    [
      "line rows out of the order of their offsets",
      withTwoLineRowsApart,
      (words) => {
        const first = lineTableStart(words);
        const second = first + LINE_ROW_WORDS;
        [words[first], words[second]] = [words[second]!, words[first]!];
      },
      "malformed",
      /holds chunk \d+, whose line row 1 is at offset \d+ after one at offset \d+, and line rows are sorted by offset/,
    ],
    [
      "a line row anchored to a block the chunk does not have",
      withLineRows(1),
      (words) => {
        words[lineTableStart(words) + 1] = words[H_BLOCK_ROWS]!;
      },
      "out-of-range",
      /holds chunk \d+, whose line row 0 is anchored to block \d+, and the chunk has \d+ blocks/,
    ],
    [
      "a line row anchored below the statement",
      withLineRows(1),
      (words) => {
        words[lineTableStart(words) + 1] = -2;
      },
      "out-of-range",
      /holds chunk \d+, whose line row 0 is anchored to block -2, and the chunk has \d+ blocks/,
    ],
    [
      "an export at an offset inside an instruction",
      withExports,
      (words) => {
        words[exportTableStart(words) + 1] = 1;
      },
      "out-of-range",
      /holds chunk \d+, whose export 0 is at offset 1, and its code is \d+ instructions of two words/,
    ],
    [
      "a block that resumes inside an instruction",
      withBlocks,
      (words) => {
        words[blockTableStart(words) + B_RESUME] = 1;
      },
      "out-of-range",
      /holds chunk \d+, whose resumption after block 0 is at offset 1, and its code is \d+ instructions of two words/,
    ],
    [
      "a block that resumes past the code",
      withBlocks,
      (words) => {
        words[blockTableStart(words) + B_RESUME] = words[H_CODE_WORDS]! + 2;
      },
      "out-of-range",
      /holds chunk \d+, whose resumption after block 0 is at offset \d+, and its code is \d+ instructions of two words/,
    ],
    [
      "a loop whose break lands inside an instruction",
      withLoop,
      (words) => {
        words[blockTableStart(words) + loopBlock(words) * BLOCK_ROW_WORDS + B_BREAK] = 1;
      },
      "out-of-range",
      /holds chunk \d+, whose break out of block \d+ is at offset 1, and its code is \d+ instructions of two words/,
    ],
    [
      "a reference to a symbol the program does not hold",
      withReferences,
      (words) => {
        words[referenceTableStart(words)] = 999;
      },
      "out-of-range",
      /holds chunk \d+, which refers to symbol 999, and the program holds \d+ symbols/,
    ],
    [
      "a reference to a symbol below the first",
      withReferences,
      (words) => {
        words[referenceTableStart(words)] = -1;
      },
      "out-of-range",
      /holds chunk \d+, which refers to symbol -1, and the program holds \d+ symbols/,
    ],
  ];

  test.each(UNFIT)("%s", (_name, holds, rewrite, problem, message) => {
    expect(refusal(() => loadProgram(withChunk(looping(), holds, rewrite)))).toEqual({
      problem,
      message: expect.stringMatching(message),
    });
  });

  test("an update is held to the same tables as a program", () => {
    const session = editingSession(scriptProject("chunks", [["main.sd", LOOPING]]));
    const first = session.compile()!;
    const second = session.edit([replaceEdit(session.text, "-> finale", "-> start")])!;
    const update = decodePacked(packProgramUpdate(second, first));
    const record = update.sections.chunks!.records.find(({ value }) => withReferences(value))!;
    const refused = (rewrite: (words: Int32Array) => Int32Array | void) => {
      const words = record.value.slice();
      const value = rewrite(words) ?? words;
      const bytes = encodePacked({
        header: update.header,
        sections: {
          ...update.sections,
          chunks: {
            removed: update.sections.chunks!.removed,
            records: update.sections.chunks!.records.map((held) =>
              held === record ? { key: held.key, value } : held,
            ),
          },
        },
      });
      return refusal(() => loadProgramUpdate(loadProgram(packProgram(first)), bytes));
    };
    expect(refused(() => {})).toBe(null);
    expect(refused((words) => withCode(words, 1))).toEqual({
      problem: "malformed",
      message: `The program update holds chunk ${chunkId(record.value)} with ${record.value[H_CODE_WORDS]! + 1} words of code, and an instruction is two words.`,
    });
    expect(
      refused((words) => {
        words[referenceTableStart(words)] = 999;
      }),
    ).toEqual({
      problem: "out-of-range",
      message: `The program update holds chunk ${chunkId(record.value)}, which refers to symbol 999, and the program holds ${second.table.extent.symbols} symbols.`,
    });
  });
});

describe("a block's body is refused unless the program holds it where the block names it", () => {
  const BRANCHING = `scene start
  if true then
    Yes.
  else
    No.
  end
  Done.
end
`;

  const branching = () => {
    const root = editingSession(scriptProject("blocks", [["main.sd", BRANCHING]])).compile()!;
    const file = decodePacked(packProgram(root));
    if (!isPackedProgram(file)) {
      throw new Error("A root packs as a program.");
    }
    const bodies = file.sections.sequences.records.filter((record) => record.value.owner >= 0);
    expect(bodies.map((body) => body.value.block).sort()).toEqual([0, 1]);
    expect(new Set(bodies.map((body) => body.value.owner)).size).toBe(1);
    return { root, file, bodies };
  };

  test("a block whose body the program does not hold, in a program and after an update", () => {
    const { root, file, bodies } = branching();
    const gone = bodies[0]!;
    const chunks = [...gone.value.chunks].sort((a, b) => a - b);
    const named = `names sequence ${gone.key} as the body of block ${gone.value.block} of chunk ${gone.value.owner}, and the program holds no such sequence.`;
    const without = changed(file, (s) => {
      s.sequences = {
        removed: [],
        records: s.sequences.records.filter((record) => record.key !== gone.key),
      };
      s.chunks = {
        removed: [],
        records: s.chunks.records.filter((record) => !chunks.includes(record.key)),
      };
    });
    expect(refusal(() => loadProgram(without))).toEqual({
      problem: "out-of-range",
      message: `The packed program ${named}`,
    });
    const update = encodePacked({
      header: { ...file.header, id: root.id + 1, since: root.id, base: root.id },
      sections: {
        sequences: { removed: [gone.key], records: [] },
        chunks: { removed: chunks, records: [] },
      },
    });
    expect(refusal(() => loadProgramUpdate(loadProgram(packProgram(root)), update))).toEqual({
      problem: "out-of-range",
      message: `The program update ${named}`,
    });
  });

  test("two bodies that each say they are the other's block", () => {
    const { file } = branching();
    const swapped = changed(file, (s) => {
      s.sequences = {
        removed: [],
        records: s.sequences.records.map((record) =>
          record.value.owner >= 0
            ? { key: record.key, value: { ...record.value, block: 1 - record.value.block } }
            : record,
        ),
      };
    });
    expect(refusal(() => loadProgram(swapped))).toEqual({
      problem: "malformed",
      message: expect.stringMatching(
        /names sequence \d+ as the body of block 0 of chunk \d+, and that sequence is placed in block 1 of chunk \d+/,
      ),
    });
  });

  test("a sequence placed in a block whose body is another sequence", () => {
    const { file, bodies } = branching();
    const key = Math.max(...file.sections.sequences.records.map((record) => record.key)) + 1;
    const extra = changed(file, (s) => {
      s.sequences = {
        removed: [],
        records: [
          ...s.sequences.records,
          { key, value: { ...bodies[0]!.value, chunks: [], lineStarts: [] } },
        ],
      };
    });
    expect(refusal(() => loadProgram(extra))).toEqual({
      problem: "malformed",
      message: `The packed program places sequence ${key} in block ${bodies[0]!.value.block} of chunk ${bodies[0]!.value.owner}, and no block that a top-level sequence reaches names it as its body.`,
    });
  });
});

describe("an update is refused where it does not apply", () => {
  const pair = () => {
    const session = editing();
    const first = session.compile()!;
    const second = session.edit([replaceEdit(session.text, "First line.", "Next line.")])!;
    const third = session.edit([replaceEdit(session.text, "Next line.", "Last line.")])!;
    return { first, second, third };
  };

  test("an update is no program", () => {
    const { first, second } = pair();
    expect(refusal(() => loadProgram(packProgramUpdate(second, first)))).toEqual({
      problem: "wrong-base",
      message: `The bytes are an update to root ${first.id}, and a program is loaded from a packed program.`,
    });
  });

  test("an update for another root", () => {
    const { first, second, third } = pair();
    const loaded = loadProgram(packProgram(first));
    expect(refusal(() => loadProgramUpdate(loaded, packProgramUpdate(third, second)))).toEqual({
      problem: "wrong-base",
      message: `The update applies to root ${second.id} of generation 0, and the program is root ${first.id} of generation 0.`,
    });
  });

  test("an update whose lists start past the program's", () => {
    const { first, second } = pair();
    const update = decodePacked(packProgramUpdate(second, first));
    const strings = update.sections.strings!;
    const shifted = encodePacked({
      header: update.header,
      sections: { ...update.sections, strings: { base: strings.base + 1, items: strings.items } },
    });
    expect(refusal(() => loadProgramUpdate(loadProgram(packProgram(first)), shifted))).toMatchObject({
      problem: "wrong-base",
      message: expect.stringMatching(/appends its strings to \d+ entries, and the program holds \d+/),
    });
  });

  test("an update that adds a string the program already holds", () => {
    const { first, second } = pair();
    const update = decodePacked(packProgramUpdate(second, first));
    const strings = update.sections.strings!;
    const held = first.table.strings[0]!;
    const repeated = encodePacked({
      header: update.header,
      sections: {
        ...update.sections,
        strings: { base: strings.base, items: [held, ...strings.items.slice(1)] },
      },
    });
    expect(refusal(() => loadProgramUpdate(loadProgram(packProgram(first)), repeated))).toEqual({
      problem: "malformed",
      message: `The program update holds ${JSON.stringify(held)} twice among its strings, and a table holds an entry once.`,
    });
  });

  test("an update that removes a chunk the kept initialization runs", () => {
    const session = editing();
    const first = session.compile()!;
    const second = session.edit([replaceEdit(session.text, "store hp = 100", "store hp = 250")])!;
    const update = decodePacked(packProgramUpdate(second, first));
    const { initialization, ...sections } = update.sections;
    expect(initialization === undefined).toBe(false);
    expect(
      refusal(() =>
        loadProgramUpdate(
          loadProgram(packProgram(first)),
          encodePacked({ header: update.header, sections }),
        ),
      ),
    ).toMatchObject({
      problem: "out-of-range",
      message: expect.stringMatching(/names chunk \d+ as an initialization chunk, and the program holds no such chunk/),
    });
  });

  test("a refused update leaves the program it was given as it was", () => {
    const { first, second } = pair();
    const loaded = loadProgram(packProgram(first));
    const update = decodePacked(packProgramUpdate(second, first));
    const strings = [...loaded.table.strings];
    const added = update.sections.strings!.items[0] as string;
    const refused = encodePacked({
      header: update.header,
      sections: { ...update.sections, flowOrder: [99999] },
    });
    expect(refusal(() => loadProgramUpdate(loaded, refused))?.problem).toBe("out-of-range");
    expect(loaded.table.strings).toEqual(strings);
    expect(loaded.table.stringIds.has(added)).toBe(false);
    const applied = loadProgramUpdate(loaded, packProgramUpdate(second, first));
    expect(applied.table.strings === loaded.table.strings).toBe(true);
    expect(firstDifference(packProgram(applied), packProgram(second))).toBe(-1);
  });

  test("an update that counts fewer symbols than its program", () => {
    const { first } = pair();
    const { header } = decodePacked(packProgram(first));
    const update = encodePacked({
      header: { ...header, id: header.id + 1, since: header.id, base: header.id, counted: 0 },
      sections: {},
    });
    expect(refusal(() => loadProgramUpdate(loadProgram(packProgram(first)), update))).toMatchObject({
      problem: "out-of-range",
      message: expect.stringMatching(/counts 0 symbols, and its count ids end at \d+/),
    });
  });

  test("an update that removes a key and sets it", () => {
    const { first, second } = pair();
    const update = decodePacked(packProgramUpdate(second, first));
    const key = firstKey(decodePacked(packProgram(first)).sections.kinds!.records);
    const bytes = encodePacked({
      header: update.header,
      sections: { ...update.sections, labels: { removed: [key], records: [{ key, value: "again" }] } },
    });
    expect(refusal(() => loadProgramUpdate(loadProgram(packProgram(first)), bytes))).toEqual({
      problem: "malformed",
      message: `The program update's labels section removes the key ${key} and holds a record for it.`,
    });
  });

  test("an update that removes a label no file holds is refused whichever root it is applied to, a compiler's or a loaded one", () => {
    const { root, file } = compiled();
    const double = root.table.symbolIds.get("double")!;
    expect(root.parts.labels.get(double)).toBe("double");
    expect(file.sections.labels.records.map((record) => record.key)).not.toContain(double);
    const update = encodePacked({
      header: { ...file.header, id: root.id + 1, since: root.id, base: root.id },
      sections: { labels: { removed: [double], records: [] } },
    });
    const refused = {
      problem: "out-of-range",
      message: `The program update removes symbol ${double} from its labels, which hold no such symbol.`,
    };
    expect(refusal(() => loadProgramUpdate(loadProgram(packProgram(root)), update))).toEqual(refused);
    expect(refusal(() => loadProgramUpdate(root, update))).toEqual(refused);
    const relabelled = encodePacked({
      header: { ...file.header, id: root.id + 1, since: root.id, base: root.id },
      sections: { labels: { removed: [], records: [{ key: double, value: "twice" }] } },
    });
    const onTheCompilers = loadProgramUpdate(root, relabelled);
    const onALoaded = loadProgramUpdate(loadProgram(packProgram(root)), relabelled);
    expect([onTheCompilers.labelOf(double), onALoaded.labelOf(double)]).toEqual(["twice", "twice"]);
    expect(firstDifference(packProgram(onTheCompilers), packProgram(onALoaded))).toBe(-1);
    const held = (program: ProgramRoot) => [...program.parts.labels].sort(([a], [b]) => a - b);
    expect(held(onTheCompilers)).toEqual(held(onALoaded));
  });

  test("an update that removes what the program does not hold, or drops a chunk it does not remove", () => {
    const { first, second } = pair();
    const update = decodePacked(packProgramUpdate(second, first));
    const loaded = () => loadProgram(packProgram(first));
    const withSections = (sections: Partial<PackedSections>) =>
      encodePacked({ header: update.header, sections: { ...update.sections, ...sections } });
    expect(
      refusal(() =>
        loadProgramUpdate(
          loaded(),
          withSections({ sequences: { removed: [999], records: update.sections.sequences!.records } }),
        ),
      ),
    ).toMatchObject({ problem: "out-of-range", message: expect.stringContaining("removes sequence 999") });
    expect(
      refusal(() =>
        loadProgramUpdate(
          loaded(),
          withSections({ chunks: { removed: [], records: update.sections.chunks!.records } }),
        ),
      ),
    ).toMatchObject({ problem: "malformed", message: expect.stringMatching(/drops chunk \d+ from its sequence and does not remove it/) });
    expect(
      refusal(() =>
        loadProgramUpdate(
          loaded(),
          withSections({
            chunks: {
              removed: [...update.sections.chunks!.removed, firstKey(update.sections.chunks!.records) + 100000].sort((a, b) => a - b),
              records: update.sections.chunks!.records,
            },
          }),
        ),
      ),
    ).toMatchObject({ problem: "out-of-range", message: expect.stringMatching(/removes chunk \d+, which the program does not hold/) });
    const kept = loaded().initialization[0]![5]!;
    expect(
      refusal(() =>
        loadProgramUpdate(
          loaded(),
          withSections({
            chunks: {
              removed: [...update.sections.chunks!.removed, kept].sort((a, b) => a - b),
              records: update.sections.chunks!.records,
            },
          }),
        ),
      ),
    ).toMatchObject({ problem: "malformed", message: `The program update removes chunk ${kept}, which a sequence still lists.` });
    expect(
      refusal(() =>
        loadProgramUpdate(
          loaded(),
          withSections({ labels: { removed: [999], records: [] } }),
        ),
      ),
    ).toMatchObject({ problem: "out-of-range", message: expect.stringContaining("removes symbol 999 from its labels") });
  });
});

describe("an update's records replace the program's by key, whatever else the update holds", () => {
  const replacing = (declaration: boolean) => {
    const { root, file } = compiled();
    const record = file.sections.chunks.records.find(
      ({ key }) => file.sections.initialization.includes(key) === declaration,
    )!;
    const words = record.value.slice();
    words[H_FINGERPRINT] = words[H_FINGERPRINT]! + 1;
    const header = { ...file.header, id: root.id + 1, since: root.id, base: root.id };
    const update = encodePacked({
      header,
      sections: { chunks: { removed: [], records: [{ key: record.key, value: words }] } },
    });
    const whole = changed(file, (s) => {
      s.chunks = {
        removed: [],
        records: s.chunks.records.map((held) =>
          held.key === record.key ? { key: held.key, value: words } : held,
        ),
      };
      return { id: header.id, since: header.since };
    });
    const loaded = loadProgram(packProgram(root));
    const applied = loadProgramUpdate(loaded, update);
    const held = (program: ProgramRoot) => {
      const place = program.position(record.key)!;
      return place.sequence.arrays.chunks[place.entry]!;
    };
    return { record, words, whole, loaded, applied, held };
  };

  test("a chunk's record alone replaces the chunk in the sequence that still lists it", () => {
    const { record, words, whole, loaded, applied, held } = replacing(false);
    expect([...held(applied)]).toEqual([...words]);
    expect([...held(loaded)]).toEqual([...record.value]);
    expect(firstDifference(packProgram(applied), whole)).toBe(-1);
    expect(firstDifference(packProgram(loadProgram(whole)), whole)).toBe(-1);
    const untouched = [...loaded.sequences()].filter((row) => row !== loaded.position(record.key)!.sequence);
    expect(untouched.length).toBeGreaterThan(0);
    expect(untouched.every((row) => applied.sequence(row.id) === row)).toBe(true);
    expect(applied.position(record.key)!.sequence).not.toBe(loaded.position(record.key)!.sequence);
    expect(Object.keys(decodePacked(packProgramUpdate(applied, loaded)).sections)).toEqual(["chunks"]);
  });

  test("a declaration chunk's record alone also replaces the chunk the initialization runs", () => {
    const { record, words, whole, loaded, applied, held } = replacing(true);
    const run = (program: ProgramRoot) =>
      program.initialization.find((chunk) => chunkId(chunk) === record.key)!;
    expect([...run(applied)]).toEqual([...words]);
    expect(run(applied)).toBe(held(applied));
    expect([...run(loaded)]).toEqual([...record.value]);
    expect(firstDifference(packProgram(applied), whole)).toBe(-1);
    expect(applied.initialization.map(chunkId)).toEqual(loaded.initialization.map(chunkId));
    const written = decodePacked(packProgramUpdate(applied, loaded));
    expect(written.header.base).toBe(loaded.id);
    expect(Object.keys(written.sections)).toEqual(["chunks"]);
    expect(written.sections.chunks!.records.map((held) => held.key)).toEqual([record.key]);
  });

  test("an update holds nothing for a row and its chunks held again as other objects of the same content", () => {
    const root = editing().compile()!;
    const held = [...root.sequences()].find(
      (row) => row.owner === -1 && row.flow !== -1 && row.arrays.chunks.length > 1,
    )!;
    const again = {
      ...held,
      arrays: {
        chunks: held.arrays.chunks.map((chunk) => {
          const copy = chunk.slice();
          const parts = chunkPartsOf(chunk);
          if (parts) {
            recordChunkParts(copy, parts);
          }
          return copy;
        }),
        lineStarts: [...held.arrays.lineStarts],
      },
    };
    const next = new ProgramRoot({
      ...root.parts,
      id: root.id + 1,
      since: root.id,
      sequences: new Map(
        [...root.parts.sequences].map(([id, row]) => [id, id === again.id ? again : row]),
      ),
    });
    expect(next.sequence(again.id)).not.toBe(held);
    expect(next.sequence(again.id)!.arrays.chunks[0]).not.toBe(held.arrays.chunks[0]);
    const update = packProgramUpdate(next, root);
    expect(decodePacked(update).header.base).toBe(root.id);
    expect(Object.keys(decodePacked(update).sections)).toEqual([]);
    const applied = loadProgramUpdate(loadProgram(packProgram(root)), update);
    expect(firstDifference(packProgram(applied), packProgram(next))).toBe(-1);
  });

  test("a list is its values in order, so a property an array holds beside them is neither written nor a difference", () => {
    const root = editing().compile()!;
    const holding = (entries: unknown[], id: number) =>
      new ProgramRoot({
        ...root.parts,
        id,
        since: root.id,
        tables: { ...root.tables!, structDefinitions: { example: { name: { entries } } } },
      });
    const base = holding([1, [2, 3]], root.id);
    const decorated = holding(
      Object.assign([1, Object.assign([2, 3], { note: "inner" })], { description: "the same list" }),
      root.id + 1,
    );
    const longer = holding([1, [2, 3, 4]], root.id + 1);
    const packed = (program: ProgramRoot) => decodePacked(packProgram(program)).sections.structDefinitions;
    expect(JSON.stringify(packed(decorated))).toBe(JSON.stringify(packed(base)));
    expect(Object.keys(decodePacked(packProgramUpdate(decorated, base)).sections)).toEqual([]);
    expect(Object.keys(decodePacked(packProgramUpdate(longer, base)).sections)).toEqual(["structDefinitions"]);
  });

  test("the struct definitions and the constant names are sent where their bytes differ from the earlier root's, whatever objects hold them", () => {
    const root = editing().compile()!;
    const first = { title: "one", tags: [1, 2] };
    const second = { title: "two" };
    const scalars = (zero: number, text: string, flag: boolean | null) => ({
      item: { first, second },
      empty: {},
      plain: { zero, text, flag, missing: Number.NaN },
    });
    const holding = (
      structDefinitions: Record<string, Record<string, unknown>>,
      id: number,
      constantNames: ReadonlySet<string> = root.tables!.constantNames,
    ) =>
      new ProgramRoot({
        ...root.parts,
        id,
        since: root.id,
        tables: { ...root.tables!, structDefinitions, constantNames },
      });
    const base = holding({ item: { first, second }, empty: {} }, root.id);
    const sent = (next: ProgramRoot, from = base): string[] => {
      const update = packProgramUpdate(next, from);
      const applied = loadProgramUpdate(loadProgram(packProgram(from)), update);
      expect(firstDifference(packProgram(applied), packProgram(next))).toBe(-1);
      return Object.keys(decodePacked(update).sections);
    };
    const next = root.id + 1;
    expect({
      theSameValuesInNewTables: sent(holding({ item: { first, second }, empty: {} }, next)),
      copiesOfTheValues: sent(holding({ item: { first: structuredClone(first), second: { title: "two" } }, empty: {} }, next)),
      theSameNamesInANewSet: sent(holding({ item: { first, second }, empty: {} }, next, new Set(root.tables!.constantNames))),
    }).toEqual({ theSameValuesInNewTables: [], copiesOfTheValues: [], theSameNamesInANewSet: [] });
    expect({
      aValueChanged: sent(holding({ item: { first: { ...first, tags: [1, 3] }, second }, empty: {} }, next)),
      twoDefinitionsExchanged: sent(holding({ item: { second, first }, empty: {} }, next)),
      aDefinitionRenamed: sent(holding({ item: { first, third: second }, empty: {} }, next)),
      twoValuesExchanged: sent(holding({ item: { first: second, second: first }, empty: {} }, next)),
      anEmptyTypeGone: sent(holding({ item: { first, second } }, next)),
      anEmptyTypeRenamed: sent(holding({ item: { first, second }, none: {} }, next)),
      aConstantNamed: sent(holding({ item: { first, second }, empty: {} }, next, new Set([...root.tables!.constantNames, "EXTRA"]))),
    }).toEqual({
      aValueChanged: ["structDefinitions"],
      twoDefinitionsExchanged: ["structDefinitions"],
      aDefinitionRenamed: ["structDefinitions"],
      twoValuesExchanged: ["structDefinitions"],
      anEmptyTypeGone: ["structDefinitions"],
      anEmptyTypeRenamed: ["structDefinitions"],
      aConstantNamed: ["constantNames"],
    });
    const plain = holding(scalars(0, "a", true), root.id);
    expect({
      theSameScalars: sent(holding(scalars(0, "a", true), next), plain),
      aZeroOfTheOtherSign: sent(holding(scalars(-0, "a", true), next), plain),
      aTextChanged: sent(holding(scalars(0, "b", true), next), plain),
      aFlagChanged: sent(holding(scalars(0, "a", false), next), plain),
      aFlagGone: sent(holding(scalars(0, "a", null), next), plain),
    }).toEqual({
      theSameScalars: [],
      aZeroOfTheOtherSign: ["structDefinitions"],
      aTextChanged: ["structDefinitions"],
      aFlagChanged: ["structDefinitions"],
      aFlagGone: ["structDefinitions"],
    });
  });

  test("a chunk's record for a chunk that no sequence of the result lists", () => {
    const { root, file } = compiled();
    const stray = file.sections.chunks.records[0]!.value.slice();
    stray[5] = 99999;
    const header = { ...file.header, id: root.id + 1, since: root.id, base: root.id };
    const update = encodePacked({
      header,
      sections: { chunks: { removed: [], records: [{ key: 99999, value: stray }] } },
    });
    expect(refusal(() => loadProgramUpdate(loadProgram(packProgram(root)), update))).toEqual({
      problem: "malformed",
      message: "The program update holds chunk 99999, which no sequence lists.",
    });
  });
});

describe("a root the packed form cannot hold is refused by the packer", () => {
  test("a root of a generation no count holds, in a program and in an update", () => {
    const root = editing().compile()!;
    const of = (generation: number) =>
      new ProgramRoot({ ...root.parts, id: root.id + 1, generation });
    const refused = refusal(() => packProgram(of(2 ** 32)));
    expect(refused).toEqual({
      problem: "unpackable",
      message: `A root's generation is a count from 0 to 4294967295, and root ${root.id + 1} is of generation 4294967296.`,
    });
    expect(refusal(() => packProgramUpdate(of(2 ** 32), root))).toEqual(refused);
    const sound = new ProgramRoot({ ...root.parts, id: root.id + 2 });
    expect(refusal(() => packProgramUpdate(sound, of(2 ** 32)))).toEqual(refused);
    expect(refusal(() => packProgramUpdate(sound, of(-1)))).toEqual({
      problem: "unpackable",
      message: `A root's generation is a count from 0 to 4294967295, and root ${root.id + 1} is of generation -1.`,
    });
    expect(refusal(() => packProgram(of(-1)))?.problem).toBe("unpackable");
    expect(refusal(() => packProgram(of(0.5)))?.problem).toBe("unpackable");
  });

  test("a struct definition that holds something other than plain data", () => {
    const root = editing().compile()!;
    const tables = {
      ...root.tables!,
      structDefinitions: { character: { hero: { name: "Hero", greet: () => "hi" } } },
    };
    expect(refusal(() => packProgram(new ProgramRoot({ ...root.parts, tables })))).toEqual({
      problem: "unpackable",
      message:
        "The struct definition character.hero.greet holds a function, which a packed program has no form for.",
    });
  });

  test("an update is held to the values a program is", () => {
    const root = editing().compile()!;
    const holding = (id: number, field: unknown) =>
      new ProgramRoot({
        ...root.parts,
        id,
        tables: { ...root.tables!, structDefinitions: { kind: { name: { field } } } },
      });
    const before = holding(root.id, {});
    const after = holding(root.id + 1, new Date(0));
    expect(firstDifference(packProgram(loadProgram(packProgram(before))), packProgram(before))).toBe(-1);
    expect(refusal(() => packProgram(after))).toEqual({
      problem: "unpackable",
      message:
        "The struct definition kind.name.field holds a Date, which a packed program has no form for.",
    });
    expect(refusal(() => packProgramUpdate(after, before))).toEqual(refusal(() => packProgram(after)));
  });

  const holding = (root: ProgramRoot, value: unknown) =>
    new ProgramRoot({
      ...root.parts,
      id: root.id + 1,
      tables: { ...root.tables!, structDefinitions: { kind: { name: value } } },
    });

  test("a struct definition that holds itself, in a program and in an update", () => {
    const root = editing().compile()!;
    const cycle: Record<string, unknown[]> = { inner: [] };
    cycle["inner"]!.push(cycle);
    const refused = refusal(() => packProgram(holding(root, cycle)));
    expect(refused).toEqual({
      problem: "unpackable",
      message:
        "The struct definition kind.name.inner.0 holds itself, which a packed program has no form for.",
    });
    expect(refusal(() => packProgramUpdate(holding(root, cycle), root))).toEqual(refused);
  });

  test("a struct definition that computes a field when it is read, in a map, in a list, as a definition and as a type, in a program and in an update", () => {
    const root = editing().compile()!;
    const computed = (path: string) => ({
      problem: "unpackable",
      message: `The struct definition ${path} is computed each time it is read, which a packed program has no form for.`,
    });
    const map = Object.freeze({
      get level() {
        return 3;
      },
    });
    expect(refusal(() => packProgram(holding(root, map)))).toEqual(computed("kind.name.level"));
    expect(refusal(() => packProgramUpdate(holding(root, map), root))).toEqual(computed("kind.name.level"));
    const list = Object.defineProperty([1, 2], 1, { get: () => 3, enumerable: true });
    expect(refusal(() => packProgram(holding(root, { levels: list })))).toEqual(
      computed("kind.name.levels.1"),
    );
    const tables = (structDefinitions: Record<string, Record<string, unknown>>) =>
      new ProgramRoot({ ...root.parts, tables: { ...root.tables!, structDefinitions } });
    const definition = {
      get name() {
        return { level: 3 };
      },
    };
    expect(refusal(() => packProgram(tables({ kind: definition })))).toEqual(computed("kind.name"));
    const type = {
      get kind() {
        return { name: { level: 3 } };
      },
    };
    expect(refusal(() => packProgram(tables(type)))).toEqual(computed("kind"));
    const plain = holding(root, { level: 3, levels: [1, 3] });
    expect(firstDifference(packProgram(loadProgram(packProgram(plain))), packProgram(plain))).toBe(-1);
  });

  test("a struct value held twice is no value that holds itself", () => {
    const root = editing().compile()!;
    const shared = { name: "Hero", tags: [1, 2] };
    const value = () => ({ first: shared, second: [shared, shared] });
    const twice = holding(root, value());
    const loaded = loadProgram(packProgram(twice));
    expect(JSON.stringify(loaded.tables!.structDefinitions["kind"]!["name"])).toBe(
      JSON.stringify(value()),
    );
    expect(firstDifference(packProgram(loaded), packProgram(twice))).toBe(-1);
    const copied = structuredClone(value());
    expect(copied.first).not.toBe(shared);
    expect(copied.second[1]).toBe(copied.first);
    const again = new ProgramRoot({
      ...twice.parts,
      id: twice.id + 1,
      tables: { ...twice.tables!, structDefinitions: { kind: { name: copied } } },
    });
    expect(decodePacked(packProgramUpdate(again, twice)).sections.structDefinitions).toBeUndefined();
    expect(
      decodePacked(packProgramUpdate(twice, again)).sections.structDefinitions,
    ).toBeUndefined();
  });

  test("a struct value nests as deep as it is written, deeper than a call stack, in a program and in an update", () => {
    const root = editing().compile()!;
    const DEPTH = 100_000;
    const nested = (innermost: unknown): unknown => {
      let value = innermost;
      for (let level = 0; level < DEPTH; level += 1) {
        value = level % 2 === 0 ? [value] : { inner: value };
      }
      return value;
    };
    const innermostOf = (value: unknown): [number, unknown] => {
      let depth = 0;
      while (typeof value === "object" && value !== null) {
        value = Array.isArray(value) ? value[0] : (value as { inner: unknown }).inner;
        depth += 1;
      }
      return [depth, value];
    };
    const deep = holding(root, nested(1234.5));
    const packed = packProgram(deep);
    const loaded = loadProgram(packed);
    expect(innermostOf(loaded.tables!.structDefinitions["kind"]!["name"])).toEqual([DEPTH, 1234.5]);
    expect(firstDifference(packProgram(loaded), packed)).toBe(-1);
    const after = (innermost: unknown) =>
      new ProgramRoot({
        ...deep.parts,
        id: deep.id + 1,
        tables: { ...deep.tables!, structDefinitions: { kind: { name: nested(innermost) } } },
      });
    expect(
      decodePacked(packProgramUpdate(after(1234.5), deep)).sections.structDefinitions,
    ).toBeUndefined();
    const changed = after(-1234.5);
    const applied = loadProgramUpdate(loaded, packProgramUpdate(changed, deep));
    expect(innermostOf(applied.tables!.structDefinitions["kind"]!["name"])).toEqual([DEPTH, -1234.5]);
    expect(firstDifference(packProgram(applied), packProgram(changed))).toBe(-1);
  });

  test("a chunk that stands in two sequences, in a program and in an update", () => {
    const root = editing().compile()!;
    const [held] = root.sequences();
    const twice = { ...held!, id: Math.max(...root.parts.sequences.keys()) + 1 };
    const next = new ProgramRoot({
      ...root.parts,
      id: root.id + 1,
      sequences: new Map([...root.parts.sequences, [twice.id, twice]]),
    });
    const refused = refusal(() => packProgram(next));
    expect(refused).toEqual({
      problem: "unpackable",
      message: expect.stringMatching(
        /^Chunk \d+ stands in two sequences of root \d+, and a packed program holds a chunk once\.$/,
      ),
    });
    expect(refused?.message).toContain(`of root ${next.id},`);
    expect(refusal(() => packProgramUpdate(next, root))).toEqual(refused);
  });

  test("a sequence the root keys by another id than its own, in a program and in an update", () => {
    const root = editing().compile()!;
    const [held] = root.sequences();
    const key = Math.max(...root.parts.sequences.keys()) + 1;
    const next = new ProgramRoot({
      ...root.parts,
      id: root.id + 1,
      sequences: new Map([...root.parts.sequences, [key, held!]]),
    });
    const refused = refusal(() => packProgram(next));
    expect(refused).toEqual({
      problem: "unpackable",
      message: `Root ${next.id} holds sequence ${held!.id} under the key ${key}, and a packed program keys a sequence by its id.`,
    });
    expect(refusal(() => packProgramUpdate(next, root))).toEqual(refused);
  });

  test("a size or an offset past what its field holds", () => {
    const writer = new ByteWriter();
    writer.u32(0);
    writer.setU32(0, 0xffffffff);
    expect([...writer.finish()]).toEqual([255, 255, 255, 255]);
    expect(refusal(() => writer.setU32(0, 2 ** 32))).toEqual({
      problem: "unpackable",
      message:
        "A packed program writes an unsigned 32-bit count, size or offset from 0 to 4294967295, and the root holds 4294967296 for one.",
    });
    expect([...writer.finish()]).toEqual([255, 255, 255, 255]);
  });

  test("an initialization chunk no sequence holds, in a program and in an update", () => {
    const root = editing().compile()!;
    const stray = root.initialization[0]!.slice();
    stray[5] = 99999;
    const parts = { ...root.parts, id: root.id + 1, initialization: [stray] };
    const refused = refusal(() => packProgram(new ProgramRoot(parts)));
    expect(refused).toEqual({
      problem: "unpackable",
      message: `Root ${root.id + 1} initializes with chunk 99999, which none of its sequences holds.`,
    });
    expect(refusal(() => packProgramUpdate(new ProgramRoot(parts), root))).toEqual(refused);
    const sound = new ProgramRoot({ ...root.parts, id: root.id + 2 });
    expect(refusal(() => packProgramUpdate(sound, new ProgramRoot(parts)))).toEqual(refused);
  });

  test("an initialization left holding the chunk a sequence replaced, in a program and in an update", () => {
    const root = editing().compile()!;
    const replaced = root.initialization[0]!;
    const row = root.position(chunkId(replaced))!.sequence;
    const chunks = row.arrays.chunks.map((chunk) => (chunk === replaced ? chunk.slice() : chunk));
    const next = new ProgramRoot({
      ...root.parts,
      id: root.id + 1,
      sequences: new Map(root.parts.sequences).set(row.id, {
        ...row,
        arrays: { ...row.arrays, chunks },
      }),
    });
    expect(next.initialization).toBe(root.initialization);
    const refused = refusal(() => packProgram(next));
    expect(refused).toEqual({
      problem: "unpackable",
      message: `Root ${next.id} initializes with chunk ${chunkId(replaced)}, which none of its sequences holds.`,
    });
    expect(refusal(() => packProgramUpdate(next, root))).toEqual(refused);
  });

  test("an update from a root whose id is no id", () => {
    const root = editing().compile()!;
    const next = new ProgramRoot({ ...root.parts, id: root.id + 1 });
    const from = (id: number) =>
      refusal(() => packProgramUpdate(next, new ProgramRoot({ ...root.parts, id })));
    expect(from(root.id)).toBe(null);
    expect(from(-1)).toEqual({
      problem: "unpackable",
      message: "An update names the root it applies to by an id from 0 to 2147483647, and that root's id is -1.",
    });
    expect(from(2 ** 31)?.problem).toBe("unpackable");
    expect(from(1.5)?.problem).toBe("unpackable");
    expect(refusal(() => packProgram(new ProgramRoot({ ...root.parts, id: -1 })))?.problem).toBe(
      "unpackable",
    );
  });
});

describe("a file the reader accepts has one form", () => {
  const WORDS = [0, 1, 2, 0x7fffffff, 0x80000000, 0xffffffff];
  const CHANGES = 6000;

  const changedWords = function* (bytes: Uint8Array, seed: number) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let state = seed;
    const next = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state >>> 8;
    };
    for (let i = 0; i < CHANGES; i += 1) {
      const at = (next() % (bytes.length / 4)) * 4;
      const was = view.getUint32(at, true);
      const pick = next() % (WORDS.length + 2);
      const word = pick < WORDS.length ? WORDS[pick]! : was + (pick === WORDS.length ? 1 : -1);
      yield { name: `word ${at / 4} set to ${word >>> 0}`, file: patched(bytes, at, word >>> 0) };
    }
  };

  const accepted = <T>(load: () => T): T | undefined => {
    try {
      return load();
    } catch (error) {
      if (error instanceof PackedProgramError && error.problem !== "unpackable") {
        return undefined;
      }
      throw error;
    }
  };

  test("a program with any one word changed is refused or is the program the writer writes", () => {
    const { bytes } = compiled();
    const rewritten: string[] = [];
    let programs = 0;
    for (const { name, file } of changedWords(bytes, 3015)) {
      const loaded = accepted(() => loadProgram(file));
      if (loaded) {
        programs += 1;
        if (firstDifference(packProgram(loaded), file) >= 0) {
          rewritten.push(name);
        }
      }
    }
    expect(rewritten).toEqual([]);
    expect(programs).toBeGreaterThan(CHANGES / 10);
    expect(programs).toBeLessThan(CHANGES);
  });

  test("an update with any one word changed is refused or gives a program the reader accepts", () => {
    const session = editing();
    const first = session.compile()!;
    const second = session.edit([
      replaceEdit(
        session.text,
        "function double(n)",
        "scene extra\n  Extra line.\n  label here\nend\n\nfunction double(n)",
      ),
      replaceEdit(session.text, "store hp = 100", "store hp = 250"),
      replaceEdit(session.text, 'name = "Hero"', 'name = "Heroine"'),
    ])!;
    const update = packProgramUpdate(second, first);
    expect(Object.keys(decodePacked(update).sections).length).toBeGreaterThan(8);
    const before = packProgram(first);
    const unread: string[] = [];
    let programs = 0;
    let base = loadProgram(before);
    for (const { name, file } of changedWords(update, 3011)) {
      const loaded = accepted(() => loadProgramUpdate(base, file));
      if (loaded) {
        programs += 1;
        const whole = packProgram(loaded);
        if (firstDifference(packProgram(loadProgram(whole)), whole) >= 0) {
          unread.push(name);
        }
        if (firstDifference(packProgram(base), before) >= 0) {
          unread.push(`${name} changed its base`);
        }
        base = loadProgram(before);
      }
    }
    expect(unread).toEqual([]);
    expect(programs).toBeGreaterThan(CHANGES / 10);
    expect(programs).toBeLessThan(CHANGES);
  });
});
