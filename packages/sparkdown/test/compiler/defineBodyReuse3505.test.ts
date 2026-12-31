import type { SyntaxNode } from "@lezer/common";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { readConfigDefine } from "../../src/compiler/lower/define/configDefineReading";
import { createSparkdownParser } from "../../src/compiler/syntax/parser";
import { sameContextEntry } from "../../src/compiler/syntax/contextEntries";
import { coded, reportText } from "../reportText";

const MAIN = "file:///proj/main.sd";

const KEYFRAMES = [
  "  keyframes {",
  ...[
    ["from", "open"],
    ["50%", "closed"],
    ["to", "open"],
  ].flatMap(([at, state]) => [`    (${at}) {`, "      eyes {", `        state = "${state}"`, "      }", "    }"]),
  "  }",
];

const MORPHS = [
  "define morph.blink {",
  '  blend = "cut"',
  '  unless = "mouth.open"',
  ...KEYFRAMES,
  "}",
  "",
  "define morph.wince as blink {",
  '  unless = "mouth.teeth"',
  "}",
];

const SCRIPT = [...MORPHS, "", "scene start", "  A CRASH of thunder.", "end", ""].join("\n");

const quiet = <T>(fn: () => T): T => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return fn();
  } finally {
    Object.assign(console, { warn, error, log });
  }
};

const workAfterEdit = (text: string, find: string, by: string, at = text.indexOf(find)) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] as never });
  quiet(() => compiler.compile({ textDocument: { uri: MAIN } }));
  const line = text.slice(0, at).split("\n").length - 1;
  const character = at - text.lastIndexOf("\n", at - 1) - 1;
  compiler.updateDocument({
    textDocument: { uri: MAIN, version: 2 },
    contentChanges: [{ range: { start: { line, character }, end: { line, character: character + find.length } }, text: by }],
  } as never);
  quiet(() => compiler.compile({ textDocument: { uri: MAIN } }));
  return (table: string) => compiler.validationWorkStats[table]?.evaluated ?? 0;
};

const STYLES = Array.from({ length: 10 }, (_, i) => [
  `define style.card_${i} {`,
  `  image = "hero_${i}"`,
  '  background_color = "red"',
  '  width = "50%"',
  "  (@hover) {",
  "    opacity = 0.5",
  "  }",
  "}",
  "",
])
  .flat()
  .concat(["scene start", "  A CRASH of thunder.", "end", "", ...Array.from({ length: 10 }, (_, i) => `layout card_${i} {\n  image\n}\n`)])
  .join("\n");

describe("define-form fields are reused across compiles (#3505)", () => {
  test("a story edit re-evaluates no field of `define morph.wince as blink { … }`", () => {
    expect(workAfterEdit(SCRIPT, "thunder", "lightning")("assignedValueType")).toBe(0);
  });

  test("an edit inside one `define style.NAME { … }` re-evaluates only that define's fields", () => {
    const at = STYLES.indexOf('"red"', STYLES.indexOf("define style.card_5")) + 3;
    const evaluated = workAfterEdit(STYLES, "d", "e", at);
    for (const table of ["assignedValueType", "expectedSelectorTypes", "expectedPropertyValue"]) {
      expect(evaluated(table), table).toBeLessThanOrEqual(4);
    }
  });

  test("context entries that serialize alike but hold different values are not taken as unchanged", () => {
    expect(sameContextEntry({ speed: Infinity }, { speed: null })).toBe(false);
    expect(sameContextEntry({ speed: NaN }, { speed: null })).toBe(false);
    expect(sameContextEntry({ a: undefined }, {})).toBe(false);
    expect(sameContextEntry({ fn: () => 1 }, { fn: () => 2 })).toBe(false);
    expect(sameContextEntry({ r: /foo/i }, { r: /bar/g })).toBe(false);
    expect(sameContextEntry({ d: new Date(0) }, { d: "1970-01-01T00:00:00.000Z" })).toBe(false);
    expect(sameContextEntry({ m: new Map([["a", 1]]) }, { m: new Map([["a", 2]]) })).toBe(false);
    expect(sameContextEntry({ v: { toJSON: () => "x", a: 1 } }, { v: "x" })).toBe(false);
    expect(sameContextEntry({ toJSON: () => 1, a: 1 }, { toJSON: () => 1, a: 2 })).toBe(false);
    expect(sameContextEntry({ a: Symbol("x") }, {})).toBe(false);
    expect(sameContextEntry([Symbol("x")], [null])).toBe(false);
    expect(sameContextEntry({ a: { $undefined: true } }, { a: undefined })).toBe(false);
    expect(sameContextEntry({ a: { $$undefined: true } }, { a: { $undefined: true } })).toBe(false);
    expect(sameContextEntry({ a: 1, b: { c: [1, "x"] } }, { a: 1, b: { c: [1, "x"] } })).toBe(true);
    expect(sameContextEntry({ a: { $undefined: true, $type: "x" } }, { a: { $undefined: true, $type: "x" } })).toBe(true);
  });
});

const compiledProgram = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: false,
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return quiet(() => compiler.compile({ textDocument: { uri: MAIN } })).program;
};

const messagesOf = (program: ReturnType<typeof compiledProgram>) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map((d) => reportText(d));

describe("a morph body naming a variable follows the variable's declaration in another script (#3505)", () => {
  const VARS = "file:///proj/vars.sd";
  const TIMING = ["  timing {", '    trigger = "change"', "  }"];
  const SCENE = ["", "scene start", "  Hi.", "end", ""];
  const methodsOf = (program: { morphs?: { recipes?: Record<string, string> } }, names: string[]) =>
    names.map((name) => JSON.parse(program.morphs?.recipes?.[name] ?? "{}").method);

  const methodsAroundVariableEdit = (main: string, names: string[]) => {
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [
        { uri: MAIN, type: "script", name: "main", ext: "sd", text: main, version: 1, languageId: "sparkdown" },
        { uri: VARS, type: "script", name: "vars", ext: "sd", text: 'const how = "bend"\n', version: 1, languageId: "sparkdown" },
      ],
    } as never);
    const before = methodsOf(quiet(() => compiler.compile({ textDocument: { uri: MAIN } })).program as never, names);
    compiler.updateDocument({
      textDocument: { uri: VARS, version: 2 },
      contentChanges: [{ range: { start: { line: 0, character: 12 }, end: { line: 0, character: 18 } }, text: '"trace"' }],
    } as never);
    const after = methodsOf(quiet(() => compiler.compile({ textDocument: { uri: MAIN } })).program as never, names);
    return { before, after };
  };

  test("an edit to the variable's script alone, leaving the morph's tree as it was, changes the morph's value", () => {
    const main = ["define morph.bend {", "  method = how", ...TIMING, "}", ...SCENE].join("\n");
    expect(methodsAroundVariableEdit(main, ["bend"])).toEqual({ before: ["bend"], after: ["trace"] });
  });

  test("a morph inheriting from one that names the variable follows the same edit", () => {
    const main = ["define morph.base {", "  method = how", ...TIMING, "}", "", "define morph.child as base {", '  blend = "fade"', "}", ...SCENE].join("\n");
    expect(methodsAroundVariableEdit(main, ["base", "child"])).toEqual({ before: ["bend", "bend"], after: ["trace", "trace"] });
  });
});

describe("a define value followed by an unclosed block comment reads as it does alone (#3505)", () => {
  test.each([
    ["  age = 42", { age: 42 }],
    ['  name = "Mia"', { name: "Mia" }],
    ["  target = character.ally", { target: { $type: "character", $name: "ally" } }],
  ])("a character's `%s` keeps its value", (line, expected) => {
    const program = compiledProgram(["define character.ally {", '  name = "Ally"', "}", "define character.hero {", line, "--[[ unclosed comment"].join("\n"));
    expect(program.context?.["character"]?.["hero"]).toMatchObject(expected);
  });

  test("a style value the config reader cannot take is still reported", () => {
    const program = compiledProgram(["define style.card {", "  width = 1 + 2", "--[[ unclosed comment"].join("\n"));
    expect(messagesOf(program)).toContain(coded("unreadable-property-value"));
  });
});

describe("a define's reading belongs to the text its tree was parsed from (#3505)", () => {
  test("a define of an earlier tree is read from that tree's text after another reader has moved on", () => {
    const before = ['define style.box {', '  image = "hero"', "}", "", "define morph.blink {", '  blend = "cut"', "}", ""].join("\n");
    const after = `-- padding\n${before.replace('"cut"', '"ease"')}`;
    const defines: SyntaxNode[] = [];
    createSparkdownParser()
      .parse(before)
      .iterate({ enter: (node) => (node.name === "LuauDefine" ? (defines.push(node.node), false) : undefined) });
    let annotatorText = before;
    readConfigDefine(defines[0]!, (from, to) => annotatorText.slice(from, to));
    annotatorText = after;
    expect(readConfigDefine(defines[1]!, (from, to) => before.slice(from, to))?.body).toMatchObject({ blend: "cut" });
  });
});
