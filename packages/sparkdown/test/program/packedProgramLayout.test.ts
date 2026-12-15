import { describe, expect, test } from "vitest";
import { chunkPartsOf } from "../../src/program/chunkParts";
import { loadProgram, loadProgramUpdate } from "../../src/program/loadProgram";
import { packProgram, packProgramUpdate } from "../../src/program/packProgram";
import { firstDifference } from "./packedProgramHarness";

const joined = (...parts: Uint8Array[]): Uint8Array => {
  const bytes = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
};

const u32 = (...values: number[]): Uint8Array => {
  const bytes = new Uint8Array(values.length * 4);
  const view = new DataView(bytes.buffer);
  values.forEach((value, i) => view.setUint32(i * 4, value >>> 0, true));
  return bytes;
};

const f64 = (value: number): Uint8Array => {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setFloat64(0, value, true);
  return bytes;
};

const zeros = (from: number, multiple: number): Uint8Array =>
  new Uint8Array((multiple - (from % multiple)) % multiple);

const ascii = (text: string): Uint8Array => Uint8Array.from(text, (unit) => unit.charCodeAt(0));

const text = (value: string): Uint8Array =>
  joined(u32(value.length), ascii(value), zeros(value.length, 4));

const byteString = (...bytes: number[]): Uint8Array =>
  joined(u32(bytes.length + 0x80000000), Uint8Array.from(bytes), zeros(bytes.length, 4));

interface KeyedEntry {
  key: number;
  body: Uint8Array;
}

const keyed = (removed: number[], records: KeyedEntry[]): Uint8Array =>
  joined(
    u32(removed.length, records.length, ...removed),
    ...records.map(({ key, body }) => u32(key, body.length)),
    ...records.flatMap(({ body }) => [body, zeros(body.length, 4)]),
  );

const HEADER_BYTES = 36;
const SECTIONS = 17;

const file = (header: Uint8Array, sections: (Uint8Array | undefined)[]): Uint8Array => {
  expect(header).toHaveLength(HEADER_BYTES);
  expect(sections).toHaveLength(SECTIONS);
  const directory: number[] = [];
  const bodies: Uint8Array[] = [];
  let end = HEADER_BYTES + SECTIONS * 8;
  for (const section of sections) {
    if (!section) {
      directory.push(0, 0);
      continue;
    }
    const padding = zeros(end, 8);
    directory.push(end + padding.length, section.length);
    bodies.push(padding, section);
    end += padding.length + section.length;
  }
  return joined(header, u32(...directory), ...bodies);
};

const NONE = -1;
const SCENE = 1;
const BRANCH = 2;
const LABEL = 4;
const ALTERNATOR = 5;
const CHOICE = 6;
const NO_TABLES = 0;
const TABLES = 1;
const LUAU_ENTRY = 2;
const TABLES_AND_LUAU_ENTRY = 3;
const NIL = 0;
const FALSE = 1;
const TRUE = 2;
const NUMBER = 3;
const TEXT = 4;
const LIST = 5;
const MAP = 6;

const MAIN = "file:///main.sd";

const VERSION = 5;
const GENERATION = 1;
const ROOT = 9;
const SINCE = 5;
const COUNTED = 4;

const SPARE = 0;
const HERE = 1;
const OTHER = 2;
const START = 3;
const SIDE = 4;

const DECLARATIONS = 2;
const SIDE_SEQUENCE = 3;
const START_SEQUENCE = 4;
const BODY_SEQUENCE = 7;

const DECLARATION_CHUNK = [2, 0, 0, 0, 0, 5, 0x51, 0x52, 0x53, 0x54, 0x0101, 11];

const OWNER_HEADER = [4, 2, 1, 1, 1, 6, 0x61, 0x62, 0x63, 0x64];
const OWNER_CODE = [0x0201, 21, 0x0302, 22];
const OWNER_LINE_ROWS = [0, NONE, 0, 2, 0, 14, 2, 0, 1, 4, 1, 9];
const OWNER_EXPORT_ROW = [HERE, 2];
const OWNER_BLOCK_ROW = [BODY_SEQUENCE, 4, NONE, 256, 1];
const OWNER_REFERENCE_ROW = [START, 0x7777];
const OWNER_CHUNK = [
  ...OWNER_HEADER,
  ...OWNER_CODE,
  ...OWNER_LINE_ROWS,
  ...OWNER_EXPORT_ROW,
  ...OWNER_BLOCK_ROW,
  ...OWNER_REFERENCE_ROW,
];

const LAST_CHUNK = [2, 1, 0, 0, 0, 8, 0x81, 0x82, 0x83, 0x84, 0x0401, 31, 0, NONE, 0, 2, 0, 7];

const BODY_CHUNK = [2, 0, 0, 0, 0, 9, 0x91, 0x92, 0x93, 0x94, 0x0501, 41];

const BOLD = { name: "b", argument: "1", level: 1, look: { "text-weight": "700" } };
const BOLD_CLOSE = { name: "b", closes: true };
const BACKDROP = {
  kind: "image",
  control: "show",
  target: "backdrop",
  assets: ["beach"],
  clauses: { over: 0.5 },
};

const json = (value: unknown): Uint8Array => text(JSON.stringify(value));

const program = (flags: number): Uint8Array =>
  file(
    joined(
      ascii("SPARKPGM"),
      u32(VERSION),
      u32(GENERATION),
      u32(ROOT),
      u32(SINCE),
      u32(NONE),
      u32(COUNTED),
      u32(flags),
    ),
    [
      joined(u32(0, 3), text("hi"), text("there"), byteString(0xff, 0xe9)),
      joined(u32(0, 1), f64(1.5)),
      joined(
        u32(0, 5),
        text("spare"),
        text("start.here"),
        text("other"),
        text("start"),
        text("start.side"),
      ),
      u32(0, 5, NONE, 0, 1, 2, 3),
      u32(1, 3, 1, NONE, 0),
      keyed(
        [],
        [
          { key: HERE, body: u32(LABEL) },
          { key: OTHER, body: u32(CHOICE) },
        ],
      ),
      keyed([], [{ key: START, body: text("Start") }]),
      keyed([], [{ key: SIDE, body: joined(text("file:///run.luau"), text("run")) }]),
      keyed(
        [],
        [
          {
            key: DECLARATIONS,
            body: joined(u32(NONE, NONE, NONE, NONE, 0, 1), text(MAIN), u32(1), u32(5, 0)),
          },
          {
            key: SIDE_SEQUENCE,
            body: joined(u32(SIDE, BRANCH, NONE, NONE, 12, 1), text(MAIN), u32(0)),
          },
          {
            key: START_SEQUENCE,
            body: joined(u32(START, SCENE, NONE, NONE, 5, 7), text(MAIN), u32(2), u32(6, 1, 8, 4)),
          },
          {
            key: BODY_SEQUENCE,
            body: joined(u32(START, SCENE, 6, 0, NONE, 2), text(MAIN), u32(1), u32(9, 0)),
          },
        ],
      ),
      keyed(
        [],
        [
          { key: 5, body: u32(...DECLARATION_CHUNK) },
          { key: 6, body: u32(...OWNER_CHUNK) },
          { key: 8, body: u32(...LAST_CHUNK) },
          { key: 9, body: u32(...BODY_CHUNK) },
        ],
      ),
      u32(2, START_SEQUENCE, SIDE_SEQUENCE),
      u32(1, 5),
      (flags & TABLES) === 0 ? u32(0) : joined(u32(1), text("LIMIT")),
      (flags & TABLES) === 0
        ? u32(0)
        : joined(
            u32(1),
            text("character"),
            u32(1),
            text("hero"),
            u32(MAP, 2),
            text("name"),
            u32(TEXT),
            text("Hero"),
            text("tags"),
            u32(LIST, 4, NIL, TRUE, FALSE, NUMBER),
            f64(2.5),
          ),
      keyed([], [{ key: 6, body: joined(u32(0, 0, 1), text("c1"), u32(OTHER, 0, 0)) }]),
      joined(u32(0, 1), json(BOLD)),
      joined(u32(0, 1), json(BACKDROP)),
    ],
  );

const PROGRAM = program(TABLES_AND_LUAU_ENTRY);

const NEXT_ROOT = 12;
const NEXT_SINCE = 11;

const UPDATE = file(
  joined(
    ascii("SPARKPGM"),
    u32(VERSION),
    u32(GENERATION),
    u32(NEXT_ROOT),
    u32(NEXT_SINCE),
    u32(ROOT),
    u32(COUNTED),
    u32(TABLES_AND_LUAU_ENTRY),
  ),
  [
    joined(u32(3, 1), text("yo")),
    undefined,
    undefined,
    undefined,
    undefined,
    keyed([OTHER], [{ key: SPARE, body: u32(ALTERNATOR) }]),
    keyed([START], [{ key: HERE, body: text("Here") }]),
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    joined(u32(2), text("LIMIT"), text("FLOOR")),
    undefined,
    undefined,
    joined(u32(1, 1), json(BOLD_CLOSE)),
    undefined,
  ],
);

const definitionsOf = (root: ReturnType<typeof loadProgram>) =>
  Object.fromEntries(
    Object.entries(root.parts.definitions).map(([field, column]) => [field, [...column]]),
  );

describe("a packed program written out by hand from section 11 of the format's description", () => {
  test("loads as the program its bytes spell out, with the parts the file does not hold rebuilt from its rows and chunks", () => {
    expect(PROGRAM).toHaveLength(1476);
    const root = loadProgram(PROGRAM);
    const { parts } = root;
    expect({
      id: root.id,
      since: root.since,
      generation: root.generation,
      strings: parts.table.strings,
      byteStrings: [...parts.table.byteStrings],
      numbers: parts.table.numbers,
      symbols: parts.table.symbols,
      countIds: parts.table.countIds,
      counted: parts.table.counted,
      remaps: parts.symbolRemaps.map((remap) => [...remap]),
      flows: [...parts.flows],
      scriptFlows: [...parts.scriptFlows],
      declarations: [...parts.declarations],
      initialization: parts.initialization.map((chunk) => [...chunk]),
      labels: [...parts.labels],
      runFiles: [...parts.runFiles],
      constantNames: [...parts.tables!.constantNames],
      luauEntry: parts.tables!.luauEntry,
      structDefinitions: JSON.stringify(parts.tables!.structDefinitions),
      tags: parts.table.tags,
      directives: parts.table.directives,
    }).toEqual({
      id: ROOT,
      since: SINCE,
      generation: GENERATION,
      strings: ["hi", "there", "\u00ff\u00e9"],
      byteStrings: [[2, Uint8Array.from([0xff, 0xe9])]],
      numbers: [1.5],
      symbols: ["spare", "start.here", "other", "start", "start.side"],
      countIds: [NONE, 0, 1, 2, 3],
      counted: COUNTED,
      remaps: [[1, NONE, 0]],
      flows: [
        [START, START_SEQUENCE],
        [SIDE, SIDE_SEQUENCE],
      ],
      scriptFlows: [[MAIN, [START_SEQUENCE, SIDE_SEQUENCE]]],
      declarations: [[MAIN, DECLARATIONS]],
      initialization: [DECLARATION_CHUNK],
      labels: [[START, "Start"]],
      runFiles: [[SIDE, { uri: "file:///run.luau", label: "run" }]],
      constantNames: ["LIMIT"],
      luauEntry: true,
      structDefinitions: '{"character":{"hero":{"name":"Hero","tags":[null,true,false,2.5]}}}',
      tags: [BOLD],
      directives: [BACKDROP],
    });
    expect(
      [...root.sequences()].map((row) => ({
        ...row,
        arrays: {
          chunks: row.arrays.chunks.map((chunk) => [...chunk]),
          lineStarts: [...row.arrays.lineStarts],
        },
      })),
    ).toEqual([
      {
        id: DECLARATIONS,
        arrays: { chunks: [DECLARATION_CHUNK], lineStarts: [0] },
        flow: NONE,
        kind: NONE,
        owner: NONE,
        block: NONE,
        uri: MAIN,
        firstLine: 0,
        span: 1,
      },
      {
        id: SIDE_SEQUENCE,
        arrays: { chunks: [], lineStarts: [] },
        flow: SIDE,
        kind: BRANCH,
        owner: NONE,
        block: NONE,
        uri: MAIN,
        firstLine: 12,
        span: 1,
      },
      {
        id: START_SEQUENCE,
        arrays: { chunks: [OWNER_CHUNK, LAST_CHUNK], lineStarts: [1, 4] },
        flow: START,
        kind: SCENE,
        owner: NONE,
        block: NONE,
        uri: MAIN,
        firstLine: 5,
        span: 7,
      },
      {
        id: BODY_SEQUENCE,
        arrays: { chunks: [BODY_CHUNK], lineStarts: [0] },
        flow: START,
        kind: SCENE,
        owner: 6,
        block: 0,
        uri: MAIN,
        firstLine: NONE,
        span: 2,
      },
    ]);
    expect(root.initialization[0]).toBe(root.sequence(DECLARATIONS)!.arrays.chunks[0]);
    expect(root.sequence(START_SEQUENCE)!.arrays.chunks.map((chunk) => chunkPartsOf(chunk))).toEqual([
      {
        functions: [],
        alternators: [],
        choices: [{ fingerprint: "c1", symbol: OTHER, block: 0 }],
        heads: [],
      },
      undefined,
    ]);
    expect(definitionsOf(root)).toEqual({
      chunk: [NONE, 6, NONE, NONE, NONE],
      offset: [NONE, 2, NONE, NONE, NONE],
      sequence: [NONE, NONE, NONE, START_SEQUENCE, SIDE_SEQUENCE],
      kind: [NONE, LABEL, CHOICE, SCENE, BRANCH],
      parent: [NONE, NONE, NONE, NONE, START],
    });
  });

  test("tells the header's two flags apart: story tables alone, neither, and never the entry kind without the tables", () => {
    const tablesAlone = loadProgram(program(TABLES));
    expect([tablesAlone.tables === null, tablesAlone.tables?.luauEntry]).toEqual([false, false]);
    expect([...tablesAlone.tables!.constantNames]).toEqual(["LIMIT"]);
    expect(firstDifference(packProgram(tablesAlone), program(TABLES))).toBe(-1);
    const neither = loadProgram(program(NO_TABLES));
    expect(neither.tables).toBe(null);
    expect(firstDifference(packProgram(neither), program(NO_TABLES))).toBe(-1);
    expect(() => loadProgram(program(LUAU_ENTRY))).toThrow(
      "The packed program's header holds the flags 2, which this version does not define.",
    );
  });

  test("is what the packer writes for that program", () => {
    expect(firstDifference(packProgram(loadProgram(PROGRAM)), PROGRAM)).toBe(-1);
  });

  test("takes an update written out the same way, which is what the packer writes between the two", () => {
    expect(UPDATE).toHaveLength(320);
    const base = loadProgram(PROGRAM);
    const next = loadProgramUpdate(base, UPDATE);
    expect({
      id: next.id,
      since: next.since,
      generation: next.generation,
      strings: next.table.strings.slice(0, next.table.extent.strings),
      labels: [...next.parts.labels],
      constantNames: [...next.parts.tables!.constantNames],
      runFiles: [...next.parts.runFiles],
      kinds: definitionsOf(next)["kind"],
      flows: [...next.parts.flows],
      tags: next.table.tags.slice(0, next.table.extent.tags),
      directives: next.table.directives.slice(0, next.table.extent.directives),
    }).toEqual({
      id: NEXT_ROOT,
      since: NEXT_SINCE,
      generation: GENERATION,
      strings: ["hi", "there", "\u00ff\u00e9", "yo"],
      labels: [[HERE, "Here"]],
      constantNames: ["LIMIT", "FLOOR"],
      runFiles: [[SIDE, { uri: "file:///run.luau", label: "run" }]],
      kinds: [ALTERNATOR, LABEL, NONE, SCENE, BRANCH],
      flows: [
        [START, START_SEQUENCE],
        [SIDE, SIDE_SEQUENCE],
      ],
      tags: [BOLD, BOLD_CLOSE],
      directives: [BACKDROP],
    });
    expect(firstDifference(packProgramUpdate(next, base), UPDATE)).toBe(-1);
    expect(next.sequence(START_SEQUENCE)).toBe(base.sequence(START_SEQUENCE));
  });
});
