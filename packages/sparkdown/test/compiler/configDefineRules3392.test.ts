import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import type { SparkDiagnostic } from "../../src/compiler/types/SparkDiagnostic";

const URI = "file:///proj/main.sd";

const quiet = <T>(fn: () => T): T => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return fn();
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
};

const positionOf = (text: string, offset: number) => {
  const lines = text.slice(0, offset).split("\n");
  return { line: lines.length - 1, character: lines.at(-1)!.length };
};

const compilerFor = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler;
};

const reportsOf = (compiler: SparkdownCompiler, code: string) =>
  (quiet(() => compiler.compile({ textDocument: { uri: URI } }).program).diagnostics?.[URI] ?? [])
    .filter((d: SparkDiagnostic) => d.code === code)
    .map((d) => `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character}`);

function afterEdit(code: string, before: string, find: string, replacement: string) {
  const at = before.indexOf(find);
  const after = before.slice(0, at) + replacement + before.slice(at + find.length);
  const compiler = compilerFor(before);
  quiet(() => compiler.compile({ textDocument: { uri: URI } }));
  compiler.updateDocument({
    textDocument: { uri: URI, version: 2 },
    contentChanges: [{ range: { start: positionOf(before, at), end: positionOf(before, at + find.length) }, text: replacement }],
  } as never);
  return { incremental: reportsOf(compiler, code), cold: reportsOf(compilerFor(after), code) };
}

const SCENE = ["scene start", "  Hi.", "end", ""];

const PARTS = 400;

const showing = (header: string, key: (selector: string) => string) =>
  [
    "layout hud {",
    "  column {",
    "  }",
    "}",
    `${header} {`,
    ...Array.from({ length: PARTS }, (_, i) => `  ${key(`> part_${i}`)} { opacity = 1 }`),
    `  ${key("> text @showing(hud)")} { opacity = 1 }`,
    "}",
    "",
    ...SCENE,
  ].join("\n");

const parenthesised = (header: string) => showing(header, (selector) => `(${selector})`);

describe("a refused `@showing` key far below its define's header follows the header's kind (I-3392)", () => {
  test("the key is refused where the keyword form refuses it", () => {
    expect(reportsOf(compilerFor(parenthesised("define style.card")), "showing-position")).toEqual(["405:10-405:23"]);
    expect(reportsOf(compilerFor(showing("style card", (selector) => selector)), "showing-position")).toEqual(["405:9-405:22"]);
  });

  test("a style define retyped as a character define withdraws the report", () => {
    const { incremental, cold } = afterEdit("showing-position", parenthesised("define style.card"), "style.card", "character.card");
    expect(cold).toEqual([]);
    expect(incremental).toEqual(cold);
  });

  test("a character define retyped as a style define reports the key", () => {
    const { incremental, cold } = afterEdit("showing-position", parenthesised("define character.card"), "character.card", "style.card");
    expect(cold).toEqual(["405:10-405:23"]);
    expect(incremental).toEqual(cold);
  });
});

const aliasing = (header: string) => [`${header} {`, "  aliases = { STRANGER }", "}", "", ...SCENE].join("\n");

describe("an `aliases` field is an alias list only in a character define (I-3392)", () => {
  test("a style define with a parent named character declares no alias", () => {
    expect(reportsOf(compilerFor(aliasing("define style.card as character")), "alias-form")).toEqual([]);
  });

  test("typing the kind before the name withdraws the report, and removing it reports the form", () => {
    const withdrawn = afterEdit("alias-form", aliasing("define card as character"), "card", "style.card");
    expect(withdrawn.cold).toEqual([]);
    expect(withdrawn.incremental).toEqual(withdrawn.cold);
    const reported = afterEdit("alias-form", aliasing("define style.card as character"), "style.card", "card");
    expect(reported.cold).toEqual(["1:14-1:22"]);
    expect(reported.incremental).toEqual(reported.cold);
  });
});
