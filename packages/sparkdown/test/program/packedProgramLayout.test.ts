import { describe, expect, test } from "vitest";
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
const SECTIONS = 16;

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
const TABLES = 1;
const NIL = 0;
const FALSE = 1;
const TRUE = 2;
const NUMBER = 3;
const TEXT = 4;
const LIST = 5;
const MAP = 6;

const MAIN = "file:///main.sd";
const CHUNK = { codeWords: 2, lineRows: 0, exportRows: 0, blockRows: 0, referenceRows: 0, id: 3 };
const CHUNK_WORDS = [...Object.values(CHUNK), 0x1111, 0x2222, 0x3333, 0x4444, 0x55, 0x66];

const PROGRAM = file(
  joined(
    ascii("SPARKPGM"),
    u32(1),
    u32(0),
    u32(7),
    u32(NONE),
    u32(NONE),
    u32(1),
    u32(TABLES),
  ),
  [
    joined(u32(0, 1), text("hi")),
    joined(u32(0, 1), f64(1.5)),
    joined(u32(0, 1), text("start")),
    u32(0, 1, 0),
    u32(0),
    keyed([], [{ key: 0, body: u32(NONE, NONE, 0, SCENE, NONE) }]),
    keyed([], [{ key: 0, body: text("Start") }]),
    keyed([], [{ key: 0, body: joined(text("file:///run.luau"), text("run")) }]),
    keyed(
      [],
      [{ key: 0, body: joined(u32(0, SCENE, NONE, NONE, 0, 1), text(MAIN), u32(1), u32(3, 0)) }],
    ),
    keyed([], [{ key: 3, body: u32(...CHUNK_WORDS) }]),
    u32(1, 0, 0),
    joined(u32(1), text(MAIN), u32(1, 0)),
    u32(0),
    u32(0),
    joined(u32(1), text("LIMIT")),
    joined(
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
  ],
);

const UPDATE = file(
  joined(ascii("SPARKPGM"), u32(1), u32(0), u32(8), u32(7), u32(7), u32(1), u32(TABLES)),
  [
    joined(u32(1, 1), text("yo")),
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    keyed([0], []),
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    joined(u32(2), text("LIMIT"), text("FLOOR")),
    undefined,
  ],
);

describe("a packed program written out by hand from section 11 of the format's description", () => {
  test("loads as the program its bytes spell out", () => {
    expect(PROGRAM).toHaveLength(684);
    const root = loadProgram(PROGRAM);
    const { parts } = root;
    expect({
      id: root.id,
      since: root.since,
      generation: root.generation,
      strings: parts.table.strings,
      numbers: parts.table.numbers,
      symbols: parts.table.symbols,
      countIds: parts.table.countIds,
      counted: parts.table.counted,
      remaps: parts.symbolRemaps,
      flows: [...parts.flows],
      scriptFlows: [...parts.scriptFlows],
      declarations: [...parts.declarations],
      initialization: parts.initialization,
      labels: [...parts.labels],
      runFiles: [...parts.runFiles],
      constantNames: [...parts.tables!.constantNames],
      luauEntry: parts.tables!.luauEntry,
      structDefinitions: JSON.stringify(parts.tables!.structDefinitions),
    }).toEqual({
      id: 7,
      since: -1,
      generation: 0,
      strings: ["hi"],
      numbers: [1.5],
      symbols: ["start"],
      countIds: [0],
      counted: 1,
      remaps: [],
      flows: [[0, 0]],
      scriptFlows: [[MAIN, [0]]],
      declarations: [],
      initialization: [],
      labels: [[0, "Start"]],
      runFiles: [[0, { uri: "file:///run.luau", label: "run" }]],
      constantNames: ["LIMIT"],
      luauEntry: false,
      structDefinitions: '{"character":{"hero":{"name":"Hero","tags":[null,true,false,2.5]}}}',
    });
    const row = root.sequence(0)!;
    expect({ ...row, arrays: undefined }).toEqual({
      id: 0,
      arrays: undefined,
      flow: 0,
      kind: SCENE,
      owner: NONE,
      block: NONE,
      uri: MAIN,
      firstLine: 0,
      span: 1,
    });
    expect(row.arrays.chunks.map((chunk) => [...chunk])).toEqual([CHUNK_WORDS]);
    expect([...row.arrays.lineStarts]).toEqual([0]);
    expect(
      Object.fromEntries(
        Object.entries(parts.definitions).map(([field, column]) => [field, [...column]]),
      ),
    ).toEqual({ chunk: [NONE], offset: [NONE], sequence: [0], kind: [SCENE], parent: [NONE] });
  });

  test("is what the packer writes for that program", () => {
    expect(firstDifference(packProgram(loadProgram(PROGRAM)), PROGRAM)).toBe(-1);
  });

  test("takes an update written out the same way, which is what the packer writes between the two", () => {
    const base = loadProgram(PROGRAM);
    const next = loadProgramUpdate(base, UPDATE);
    expect({
      id: next.id,
      since: next.since,
      strings: next.table.strings.slice(0, next.table.extent.strings),
      labels: [...next.parts.labels],
      constantNames: [...next.parts.tables!.constantNames],
      runFiles: [...next.parts.runFiles],
    }).toEqual({
      id: 8,
      since: 7,
      strings: ["hi", "yo"],
      labels: [],
      constantNames: ["LIMIT", "FLOOR"],
      runFiles: [[0, { uri: "file:///run.luau", label: "run" }]],
    });
    expect(firstDifference(packProgramUpdate(next, base), UPDATE)).toBe(-1);
    expect(next.sequence(0)).toBe(base.sequence(0));
  });
});
