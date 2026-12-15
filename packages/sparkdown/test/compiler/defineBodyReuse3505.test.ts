import type { SyntaxNode } from "@lezer/common";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { readConfigDefine } from "../../src/compiler/lower/lowerers/configDefineReading";
import { createSparkdownParser } from "../../src/compiler/utils/createSparkdownParser";
import { sameContextEntry } from "../../src/compiler/utils/contextReads";

const MAIN = "file:///proj/main.sd";

const keyframes = (form: "define" | "keyword") =>
  [
    "  keyframes {",
    ...[
      ["from", "open"],
      ["50%", "closed"],
      ["to", "open"],
    ].flatMap(([at, state]) =>
      form === "define"
        ? [`    (${at}) {`, "      eyes {", `        state = "${state}"`, "      }", "    }"]
        : [`    ${at} {`, "      eyes {", `        state = ${state}`, "      }", "    }"],
    ),
    "  }",
  ];

const MORPHS = {
  define: [
    "define morph.blink {",
    '  blend = "cut"',
    '  unless = "mouth.open"',
    ...keyframes("define"),
    "}",
    "",
    "define morph.wince as blink {",
    '  unless = "mouth.teeth"',
    "}",
  ],
  keyword: [
    "morph blink {",
    "  blend = cut",
    "  unless = mouth.open",
    ...keyframes("keyword"),
    "}",
    "",
    "morph wince as blink {",
    "  unless = mouth.teeth",
    "}",
  ],
};

const scriptOf = (form: "define" | "keyword") =>
  [...MORPHS[form], "", "scene start", "  A CRASH of thunder.", "end", ""].join("\n");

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
  .concat(["scene start", "  A CRASH of thunder.", "end", ""])
  .join("\n");

describe("define-form fields are reused across compiles (#3505)", () => {
  test("a story edit re-evaluates no field of `define morph.wince as blink { … }`, as for the keyword form", () => {
    expect(workAfterEdit(scriptOf("keyword"), "thunder", "lightning")("assignedValueType")).toBe(0);
    expect(workAfterEdit(scriptOf("define"), "thunder", "lightning")("assignedValueType")).toBe(0);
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
    expect(sameContextEntry({ a: 1, b: { c: [1, "x"] } }, { a: 1, b: { c: [1, "x"] } })).toBe(true);
  });
});

describe("a define's reading belongs to the text its tree was parsed from (#3505)", () => {
  test("a define of an earlier tree is read from that tree's text after another reader has moved on", () => {
    const before = ['define style.a {', '  image = "hero"', "}", "", "define morph.blink {", '  blend = "cut"', "}", ""].join("\n");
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
