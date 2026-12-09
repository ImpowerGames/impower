import { describe, expect, it } from "vitest";
import { BinaryProgramReader } from "../../src/program/BinaryProgramReader";
import { describeInstruction } from "../../src/program/BinaryProgramWriter";
import { HEADER_WORDS } from "../../src/program/ProgramChunk";
import { Op, opOf } from "../../src/program/ProgramInstructions";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { ProgramStory } from "../../src/program/ProgramStory";
import { loadProgram } from "../../src/program/loadProgram";
import { packProgram } from "../../src/program/packProgram";
import { decodePacked } from "../../src/program/packedProgramCodec";
import { firstDifference } from "./packedProgramHarness";
import { compileScript, errorsOf, storyBeats } from "./programHarness";

const compiled = (text: string): ProgramRoot => {
  const { program } = compileScript(text);
  expect(errorsOf(program)).toEqual([]);
  expect(program.chunks).toBeDefined();
  return program.chunks!;
};

const scene = (body: string, declarations = ""): string =>
  `${declarations}scene start\n${body.replace(/^(?=.)/gm, "  ")}end\n`;

const statements = (root: ProgramRoot): string[][] =>
  root
    .flowNamed("start")!
    .arrays.chunks.slice(0, -1)
    .map((chunk) =>
      [...new BinaryProgramReader(root).instructions(chunk)].map(({ offset }) =>
        describeInstruction(chunk, offset, root.table),
      ),
    );

const everyInstruction = (root: ProgramRoot): string[] => {
  const reader = new BinaryProgramReader(root);
  const out: string[] = [];
  for (const sequence of root.sequences()) {
    for (const chunk of sequence.arrays.chunks) {
      for (const { offset } of reader.instructions(chunk)) {
        out.push(describeInstruction(chunk, offset, root.table));
      }
    }
  }
  return out;
};

const shown = (root: ProgramRoot): string[] =>
  storyBeats(new ProgramStory(root)).beats.map((beat) => beat.text);

describe("table constructors carry typed keys (I-3220)", () => {
  it("emits a list position, a numeric bracket key and a hexadecimal one as numbers, and a string bracket key as a string", () => {
    const [table] = statements(
      compiled(scene('local t = { "a", [1] = "b", ["1"] = "c", [0x10] = "d" }\n')),
    );
    expect(table).toEqual([
      "Int 1",
      'Str "a"',
      "Int 1",
      'Str "b"',
      'Str "1"',
      'Str "c"',
      "Int 16",
      'Str "d"',
      "MakeTable 4",
      "SetVar t flags 1",
    ]);
  });

  it("marks a spread of the last value only when the constructor ends with an unkeyed entry", () => {
    const declarations = "function two()\n  return 1, 2\nend\n";
    const makes = statements(
      compiled(
        scene(
          [
            "local a = { two() }",
            "local b = { [1] = two() }",
            '{ ["1"] = two() }',
            "local c = { two(), x = 1 }",
            "local d = { x = 1, two() }",
          ]
            .map((line, i) => (line.startsWith("{") ? `local e${i} = ${line}` : line))
            .join("\n") + "\n",
          declarations,
        ),
      ),
    ).map((code) => code.find((line) => line.startsWith("MakeTable")));
    expect(makes).toEqual([
      "MakeTable 1 spread",
      "MakeTable 1",
      "MakeTable 1",
      "MakeTable 2",
      "MakeTable 2 spread",
    ]);
  });

  it("stores a hexadecimal and a float bracket key under the number it spells", () => {
    expect(
      shown(
        compiled(
          scene(
            'local t = { [0x10] = "hex", [2.0] = "two" }\nKeys {t[16]} {t[2]} {#{ "a", "b", [3] = "c" }}.\n',
          ),
        ),
      ),
    ).toEqual(["Keys hex two 3.\n"]);
  });

  it("spreads every value of a final unkeyed call, and only the first of a keyed one", () => {
    expect(
      shown(
        compiled(
          scene(
            'local a = { two() }\nlocal b = { [1] = two() }\nlocal c = { ["1"] = two() }\nCounts {#a} {#b} {b[2]} {c["2"]}.\n',
            "function two()\n  return 1, 2\nend\n",
          ),
        ),
      ),
    ).toEqual(["Counts 2 1 nil nil.\n"]);
  });
});

const packedBytes = (root: ProgramRoot): Uint8Array[] => {
  const items = decodePacked(packProgram(root)).sections.strings!.items as readonly (
    | string
    | Uint8Array
  )[];
  return items.map((item) =>
    typeof item === "string" ? new TextEncoder().encode(item) : item,
  );
};

const strArg = (root: ProgramRoot, statement: number): number => {
  const chunk = root.flowNamed("start")!.arrays.chunks[statement]!;
  expect(opOf(chunk[HEADER_WORDS]!)).toBe(Op.Str);
  return chunk[HEADER_WORDS + 1]!;
};

describe("a Luau string constant packs as its exact bytes (I-3220)", () => {
  const source = scene(
    [
      'local ff = "\\xff"',
      'local e9 = "\\xe9"',
      'local accented = "é"',
      'local escaped = "\\xC3\\xA9"',
      'local decimal = "\\255\\233"',
      'local mixed = "é\\xff"',
    ].join("\n") + "\n",
  );

  it("writes a byte escape as one byte, a source character as its UTF-8 bytes, and two escapes that spell UTF-8 as that character", () => {
    const root = compiled(source);
    const bytes = packedBytes(root);
    const [ff, e9, accented, escaped, decimal, mixed] = [0, 1, 2, 3, 4, 5].map((s) =>
      strArg(root, s),
    ) as [number, number, number, number, number, number];
    expect([...bytes[ff]!]).toEqual([0xff]);
    expect([...bytes[e9]!]).toEqual([0xe9]);
    expect([...bytes[accented]!]).toEqual([0xc3, 0xa9]);
    expect([...bytes[escaped]!]).toEqual([0xc3, 0xa9]);
    expect([...bytes[decimal]!]).toEqual([0xff, 0xe9]);
    expect([...bytes[mixed]!]).toEqual([0xc3, 0xa9, 0xff]);
    expect(e9).not.toBe(accented);
    expect(escaped).toBe(accented);
  });

  it("loads the bytes back and packs the loaded program to the same file", () => {
    const root = compiled(source);
    const packed = packProgram(root);
    const loaded = loadProgram(packed);
    expect(firstDifference(packProgram(loaded), packed)).toBe(-1);
    const bytes = packedBytes(loaded);
    expect([...bytes[strArg(loaded, 0)]!]).toEqual([0xff]);
    expect([...bytes[strArg(loaded, 1)]!]).toEqual([0xe9]);
    expect(strArg(loaded, 1)).not.toBe(strArg(loaded, 2));
  });
});

describe("a function value is made by MakeClosure (I-3220)", () => {
  const text = [
    "define counter with",
    "  count = 0",
    "  function bump(by)",
    "    self.count = self.count + by",
    "    return self.count",
    "  end",
    "end",
    "",
    "store r = \"\"",
    "scene start",
    "  r = run(3)",
    "  The result is {r}.",
    "  done",
    "end",
    "",
    "function run(n)",
    "  local total = 0",
    "  local add = function(x) total = total + x end",
    "  local function twice(v) return v * 2 end",
    "  local constant = function() return 7 end",
    "  for i = 1, n do",
    "    add(i)",
    "  end",
    "  counter:bump(total)",
    "  return string.format(\"%d/%d/%d/%d\", total, counter.count, twice(total), constant())",
    "end",
  ].join("\n");

  it("emits MakeClosure for functions and define methods, with and without captures, and builds no closure table", () => {
    const root = compiled(text);
    const code = everyInstruction(root);
    expect(code.filter((line) => line.startsWith("MakeClosure")).length).toBeGreaterThanOrEqual(4);
    expect(code.filter((line) => line.includes("__closure_"))).toEqual([]);
    expect(shown(root)).toEqual(["The result is 6/6/12/7.\n"]);
  });
});
