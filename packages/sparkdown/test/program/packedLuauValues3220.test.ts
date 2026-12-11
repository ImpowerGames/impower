import { describe, expect, it } from "vitest";
import { BinaryProgramReader } from "../../src/program/BinaryProgramReader";
import { describeInstruction } from "../../src/program/BinaryProgramWriter";
import { HEADER_WORDS } from "../../src/program/ProgramChunk";
import { Op, opOf } from "../../src/program/ProgramInstructions";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { loadProgram } from "../../src/program/loadProgram";
import { packProgram } from "../../src/program/packProgram";
import { decodePacked } from "../../src/program/packedProgramCodec";
import { firstDifference } from "./packedProgramHarness";
import { compileScript, errorsOf, recordedScript, storyBeats, type RecordingContext } from "./programHarness";
import { luauEscapedBytes } from "../../src/compiler/utils/stringLiteralValue";
import { StringExpression } from "../../src/inkjs/compiler/Parser/ParsedHierarchy/Expression/StringExpression";
import { Text } from "../../src/inkjs/compiler/Parser/ParsedHierarchy/Text";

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

const shown = (text: string, context: RecordingContext): string[] => {
  compiled(text);
  return storyBeats(recordedScript(text, context)).beats.map((beat) => beat.text);
};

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

  it("stores a hexadecimal and a float bracket key under the number it spells", (context) => {
    expect(
      shown(
        scene(
          'local t = { [0x10] = "hex", [2.0] = "two" }\nKeys {t[16]} {t[2]} {#{ "a", "b", [3] = "c" }}.\n',
        ),
        context,
      ),
    ).toEqual(["Keys hex two 3.\n"]);
  });

  it("spreads every value of a final unkeyed call, and only the first of a keyed one", (context) => {
    expect(
      shown(
        scene(
          'local a = { two() }\nlocal b = { [1] = two() }\nlocal c = { ["1"] = two() }\nCounts {#a} {#b} {b[2]} {c["2"]}.\n',
          "function two()\n  return 1, 2\nend\n",
        ),
        context,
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

  it("writes a byte escape as one byte and a source character as its UTF-8 bytes", () => {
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
  });

  it("gives a byte string the text whose characters up to U+00FF are its bytes", (context) => {
    const root = compiled(source);
    const [ff, accented, escaped, decimal] = [0, 2, 3, 4].map((s) => strArg(root, s)) as [
      number,
      number,
      number,
      number,
    ];
    expect(root.table.strings[ff]).toBe("ÿ");
    expect(root.table.strings[accented]).toBe("é");
    expect(root.table.strings[escaped]).toBe("Ã©");
    expect(root.table.strings[decimal]).toBe("ÿé");
    expect(
      shown(
        scene(
          'Lengths {#"\\xC3\\xA9"} {utf8.len("\\xC3\\xA9")} {utf8.len("\\xC3\\xA9B€")} {utf8.codepoint("\\xE2\\x82\\xAC")}.\n',
        ),
        context,
      ),
    ).toEqual(["Lengths 2 1 3 8364.\n"]);
    expect(
      shown(
        scene(
          'Bytes {#"\\xE2\\x82\\xAC"} {string.byte("\\xE2\\x82\\xAC", 3)} {#"\\xED\\xA0\\x80\\xED\\xB0\\x80"} {utf8.len("\\xED\\xA0\\x80\\xED\\xB0\\x80")} {#"\\xF0\\x9F\\x98\\x80"}.\n',
        ),
        context,
      ),
    ).toEqual(["Bytes 3 172 6 nil 4.\n"]);
  });

  it("reads a character after a backslash that starts no escape whole", () => {
    expect(luauEscapedBytes("\\\u{1F600}")).toEqual({
      bytes: Uint8Array.of(0xf0, 0x9f, 0x98, 0x80),
      raw: false,
    });
  });

  it("packs a library constant as its bytes", (context) => {
    const text = scene("local p = utf8.charpattern\nPattern {#p}.\n");
    const root = compiled(text);
    const bytes = packedBytes(root).map((b) => [...b].join(","));
    expect(bytes).toContain([0x5b, 0x00, 0x2d, 0x7f, 0xc2, 0x2d, 0xf4, 0x5d, 0x5b, 0x80, 0x2d, 0xbf, 0x5d, 0x2a].join(","));
    expect(shown(text, context)).toEqual(["Pattern 14.\n"]);
  });

  it("packs a define's bracket keys and its name lists as their bytes", (context) => {
    const text = [
      "define d with",
      '  store ["\\xff"] = 1',
      '  ["\\xC3\\xA9"] = 2',
      "end",
      "",
      "scene start",
      '  Keys {d["\\xff"]} {d["\\xC3\\xA9"]}.',
      "end",
      "",
    ].join("\n");
    const root = compiled(text);
    const bytes = packedBytes(root).map((b) => [...b].join(","));
    expect(bytes).toContain("255");
    expect(bytes).toContain([0xc3, 0xa9].join(","));
    expect(bytes).not.toContain([0xc3, 0xbf].join(","));
    expect(bytes).not.toContain([0xc3, 0x83, 0xc2, 0xa9].join(","));
    expect(shown(text, context)).toEqual(["Keys 1 2.\n"]);
  });

  it("keeps a define table's number, string and byte keys when it holds a struct reference", (context) => {
    const text = [
      "define unit with",
      "  power = 0",
      "end",
      "",
      "define sword as unit with",
      "  power = 5",
      "end",
      "",
      "define hero as unit with",
      '  gear = { sword, label = "main" }',
      "  slots = { [10] = sword }",
      '  mixed = { ["1"] = "a", [1] = sword }',
      '  marked = { ["\\xff"] = sword }',
      '  tagged = { sword, note = "\\xfe" }',
      "  only = { sword }",
      "end",
      "",
      "scene start",
      "  local label = unit.hero.gear.label",
      "  local slot = unit.hero.slots[10]",
      "  local note = unit.hero.tagged.note",
      "  Gear {label} {slot ~= nil} {#unit.hero.gear} {#note} {string.byte(note)}.",
      "end",
      "",
    ].join("\n");
    const { program } = compileScript(text);
    expect(errorsOf(program)).toEqual([]);
    const root = program.chunks!;
    const sword = ['Str "$type"', 'Str ""', 'Str "$name"', 'Str "sword"', "MakeTable 2"];
    const ops = everyInstruction(root).join("\n");
    expect(ops).toContain(["Int 1", ...sword, 'Str "label"', 'Str "main"', "MakeTable 2"].join("\n"));
    expect(ops).toContain(["Int 10", ...sword, "MakeTable 1"].join("\n"));
    expect(ops).toContain(['Str "1"', 'Str "a"', "Int 1", ...sword, "MakeTable 2"].join("\n"));
    expect(ops).toContain(['Str "ÿ"', ...sword, "MakeTable 1"].join("\n"));
    expect(ops).toContain(["Int 1", ...sword, 'Str "note"', 'Str "þ"', "MakeTable 2"].join("\n"));
    expect(ops).toContain(["Int 1", ...sword, "MakeTable 1 spread"].join("\n"));
    const bytes = packedBytes(root).map((b) => [...b].join(","));
    expect(bytes).toContain("255");
    expect(bytes).toContain("254");
    expect(bytes).not.toContain([0xc3, 0xbf].join(","));
    expect(bytes).not.toContain([0xc3, 0xbe].join(","));
    const ref = { $type: "", $name: "sword" };
    const hero = {
      gear: { "1": ref, label: "main" },
      slots: { "10": ref },
      marked: { "ÿ": ref },
      tagged: { "1": ref, note: "þ" },
    };
    expect(root.tables?.structDefinitions["unit"]?.["hero"]).toMatchObject(hero);
    expect(program.context?.["unit"]?.["hero"]).toMatchObject(hero);
    expect(shown(text, context)).toEqual(["Gear main true 1 1 254.\n"]);
  });

  it("tells two constants apart by their bytes", () => {
    const escaped = new StringExpression([Text.ofBytes(luauEscapedBytes("\\xff"))]);
    expect(escaped.Equals(new StringExpression([Text.ofBytes(luauEscapedBytes("\\255"))]))).toBe(true);
    expect(escaped.Equals(new StringExpression([new Text(String.fromCharCode(0xff))]))).toBe(false);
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

  it("emits MakeClosure for functions and define methods, with and without captures, and builds no closure table", (context) => {
    const root = compiled(text);
    const code = everyInstruction(root);
    expect(code.filter((line) => line.startsWith("MakeClosure")).length).toBeGreaterThanOrEqual(4);
    expect(code.filter((line) => line.includes("__closure_"))).toEqual([]);
    expect(shown(text, context)).toEqual(["The result is 6/6/12/7.\n"]);
  });
});

describe("a save resumes inside a statement that makes closures (I-3220)", () => {
  const resumed = (
    text: string,
    context: RecordingContext,
  ): { exact: boolean | null; warnings: string[] | null; rest: string[] } => {
    compiled(text);
    const first = recordedScript(text, context);
    first.Continue();
    const saved = first.state.toJson();
    const second = recordedScript(text, context);
    const loaded = second.perform({ op: "loadSave", save: second.store("stored-1", saved) });
    const report = loaded.ok ? loaded.report : null;
    const rest: string[] = [];
    while (second.canContinue) {
      const line = second.Continue().trim();
      if (line) rest.push(line);
    }
    return { exact: report?.exact ?? null, warnings: report ? [...report.warnings] : null, rest };
  };

  it.for<[string, string, string, string]>([
    [
      "two closures passed to a call that pauses",
      "  & x = apply(function() return 4 end, function() return 6 end)\n  After {x}.\n",
      "function apply(f, g)\n  display(\"Applying\")\n  return f() + g()\nend\n",
      "After 10.",
    ],
    [
      "a table of three closures and a call that pauses",
      "  & t = { a = function() return 1 end, b = function() return 2 end, c = function() return 3 end, v = apply(10) }\n  After {t.a() + t.b() + t.c()} {t.v}.\n",
      "function apply(v)\n  display(\"Applying\")\n  return v\nend\n",
      "After 6 10.",
    ],
    [
      "a closure capturing one local, made before a statement whose call pauses",
      "  local k = 4\n  local f = function() return k end\n  & x = apply(f)\n  After {x}.\n",
      "function apply(f)\n  display(\"Applying\")\n  return f() + 1\nend\n",
      "After 5.",
    ],
    [
      "a closure capturing several locals, made before a statement whose call pauses",
      "  local a = 2\n  local b = 30\n  local c = 400\n  local f = function() return a + b + c end\n  & x = apply(f)\n  After {x}.\n",
      "function apply(f)\n  display(\"Applying\")\n  return f() + 1\nend\n",
      "After 433.",
    ],
  ])("%s", ([_, body, functions, after], context) => {
    expect(resumed(`store x = 0\nstore t = nil\nscene start\n${body}end\n${functions}`, context)).toEqual({
      exact: true,
      warnings: [],
      rest: [after],
    });
  });
});
