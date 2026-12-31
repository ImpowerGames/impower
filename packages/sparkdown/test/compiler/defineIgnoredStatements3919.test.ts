import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import { asScript, GUIDE_DIR, guideChapters, guideExamples } from "./guideExamples";
import { coded, isCoded, reportText } from "../reportText";

const MAIN = "inmemory:///main.sd";
const REPOSITORY = join(GUIDE_DIR, "../../../..");
const TYPE = "scene start\n  A coin.\nend\n\ndefine gadget {\n  ring = 0\n  power = 0\n}\n\n";
const NOT_A_FIELD = coded("unread-define-line");
const IGNORED = coded("ignored-statement");

const configured = (text: string, useBuiltinsPrelude = true) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude,
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler;
};

const programOf = (compiler: SparkdownCompiler) => compiler.compile({ textDocument: { uri: MAIN } } as never).program;

const reported = (compiler: SparkdownCompiler) =>
  (programOf(compiler).diagnostics?.[MAIN] ?? []).map(({ message, range, severity, code, data }) => ({
    text: reportText({ code, message, data }),
    severity,
    code,
    from: [range.start.line, range.start.character],
    to: [range.end.line, range.end.character],
  }));

const ignored = (text: string, useBuiltinsPrelude = true) => reported(configured(text, useBuiltinsPrelude)).filter(({ code }) => code === "ignored-statement");

const STATEMENTS: string[][] = [
  ["if ring then", "  print(1)", "else", "  print(2)", "end"],
  ["if ring then print(1) end"],
  ["do", "  print(1)", "end"],
  ["while ring do", "  print(1)", "end"],
  ["repeat", "  print(1)", "until ring"],
  ["for i = 1, 2 do", "  print(i)", "end"],
  ["return 1"],
  ["return power, ring"],
  ["type Count = number"],
  ["local first"],
  ["local first, second = 1, 2"],
  ["@native function spin() return 1 end"],
];

const BODIES: [string, string][] = [
  ["a `define`", "define gadget.mine {"],
  ["a `define` of a kind", "define widget {"],
  ["an `override`", "define gadget.mine {\n  power = 1\n}\n\noverride gadget.mine {"],
  ["an `override` of a kind", "override gadget {"],
  ["a `replace`", "define gadget.mine {\n  power = 1\n}\n\nreplace gadget.mine {"],
];

describe.each(BODIES)("a statement in the body of %s", (_name, header) => {
  test.each(STATEMENTS.map((lines) => [lines.join("\n"), lines] as const))("is reported at its line: %s", (_text, lines) => {
    const before = `${TYPE}${header}\n  power = 5\n`;
    const line = before.split("\n").length - 1;
    const warning = {
      text: IGNORED,
      severity: DiagnosticSeverity.Warning,
      code: "ignored-statement",
      from: [line, 2],
      to: [line, 2 + lines[0]!.length],
    };
    const text = `${before}${lines.map((part) => `  ${part}\n`).join("")}  ring = 6\n}\n`;
    const found = reported(configured(text));
    expect(found.filter(({ code }) => code === "ignored-statement")).toEqual([warning]);
    expect(found.filter(({ severity }) => severity === DiagnosticSeverity.Error)).toEqual([]);
  });

  test.each(["new ring { size = 1 }", "new ring({ size = 1 })"])("a `new` that is no field's value is an error at its line: %s", (written) => {
    const before = `${TYPE}${header}\n  power = 5\n`;
    const line = before.split("\n").length - 1;
    expect(reported(configured(`${before}  ${written}\n  ring = 6\n}\n`))).toMatchObject([
      { text: NOT_A_FIELD, severity: DiagnosticSeverity.Error, from: [line, 2], to: [line, 2 + written.length] },
    ]);
  });

  test.each(["return", "return;", "return -- done"])("is reported with no value, as the last line: %s", (written) => {
    const text = `${TYPE}${header}\n  power = 5\n  ${written}\n}\n`;
    const line = text.split("\n").length - 3;
    expect(reported(configured(text))).toEqual([
      { text: IGNORED, severity: DiagnosticSeverity.Warning, code: "ignored-statement", from: [line, 2], to: [line, 2 + written.length] },
    ]);
  });

  test("a word the body cannot read before a property is reported at its line", () => {
    const before = `${TYPE}${header}\n`;
    const line = before.split("\n").length - 1;
    expect(reported(configured(`${before}  new ring = 1\n}\n`))).toEqual([
      expect.objectContaining({ text: NOT_A_FIELD, severity: DiagnosticSeverity.Error, from: [line, 2], to: [line, 14] }),
    ]);
  });
});

test("a statement on the line of the body, or after a property, is reported from its own start", () => {
  const line = TYPE.split("\n").length - 1;
  expect(ignored(`${TYPE}define gadget.mine { power = 2; return 1 }\n`)).toMatchObject([{ from: [line, 32], to: [line, 40] }]);
  expect(ignored(`${TYPE}define gadget.mine {\n  power = 2 return 1\n}\n`)).toMatchObject([
    { from: [line + 1, 12], to: [line + 1, 20] },
  ]);
});

test("a reported statement changes nothing the definition sets", () => {
  const mine = (body: string) =>
    (programOf(configured(`${TYPE}define gadget.mine {\n  power = 5\n${body}  ring = 6\n}\n`)).context as any).gadget.mine;
  const plain = mine("");
  expect(plain).toMatchObject({ power: 5, ring: 6 });
  for (const lines of STATEMENTS) expect(mine(lines.map((part) => `  ${part}\n`).join("")), lines[0]).toEqual(plain);
});

test.each([
  ["type = 1", "type"],
  ["new = 1", "new"],
  ["for = 1", "for"],
  ["if = 1", "if"],
  ["return = 1", "return"],
  ["local = 1", "local"],
  ["local a = 1", "a"],
])("a line the body reads as a property keeps its value and is not reported: %s", (line, name) => {
  const compiler = configured(`${TYPE}define widget {\n  power = 5\n  ${line}\n}\n`);
  expect((programOf(compiler).context as any).widget.$default).toMatchObject({ power: 5, [name]: 1 });
  expect(reported(compiler)).toEqual([]);
});

describe("what a method holds", () => {
  const HELD = [
    "    if ring then print(1) end",
    "    do print(1) end",
    "    while false do print(1) end",
    "    repeat print(1) until true",
    "    return 1",
    "  end",
    "",
  ].join("\n");

  test.each(BODIES)("reports nothing in %s", (_name, header) => {
    for (const method of ["function spin()", "spin()", "local function spin()"]) {
      expect(reported(configured(`${TYPE}${header}\n  power = 5\n  ${method}\n${HELD}}\n`)), method).toEqual([]);
    }
  });
});

describe("a `...` given as a value", () => {
  const KINDS: [string, string][] = [
    ["gadget.mine", "power = ..."],
    ["gadget.mine", "[...] = 1"],
    ["gadget.mine", "part {\n    size = ...\n  }"],
    ["style.mine", "color = ..."],
    ["animation.mine", "duration = ..."],
  ];

  test.each(KINDS)("in %s names the word the block opens with: %s", (name, line) => {
    const words = (keyword: string) =>
      reported(configured(`${TYPE}${keyword === "define" ? "" : `define ${name} {\n}\n\n`}${keyword} ${name} {\n  ${line}\n}\n`))
        .map(({ text }) => text)
        .filter((text) => isCoded(text, "define-varargs", "override-varargs"));
    expect(words("define")).toEqual([coded("define-varargs", { keyword: "define" })]);
    expect(words("override")).toEqual([coded("override-varargs")]);
    expect(words("replace")).toEqual([coded("define-varargs", { keyword: "replace" })]);
  });
});

test("adding and removing a statement adds and removes its warning, as a cold compile does", { timeout: 300000 }, () => {
  const written = (line: string) =>
    `${TYPE}define gadget.mine {\n  power = 5\n  ${line}\n}\n\noverride gadget.mine {\n  ring = 2\n  ${line}\n}\n`;
  const first = TYPE.split("\n").length + 1;
  const compiler = configured(written(""));
  expect(reported(compiler)).toEqual([]);
  let held = "";
  let version = 1;
  const steps = ["return 1", "", "if ring then print(1) end", "", "do print(1) end", "-- a note", "repeat print(1) until ring", "return", "new ring = 1", ""];
  for (const line of steps) {
    compiler.updateDocument({
      textDocument: { uri: MAIN, version: ++version },
      contentChanges: [first + 5, first].map((at) => ({
        range: { start: { line: at, character: 2 }, end: { line: at, character: 2 + held.length } },
        text: line,
      })),
    } as never);
    held = line;
    const found = reported(compiler);
    expect(found, line).toEqual(reported(configured(written(line))));
    expect(found, line).toHaveLength(line === "" || line === "-- a note" ? 0 : 2);
  }
});

describe("scripts written as they should be", () => {
  const read = (path: string) => readFileSync(join(REPOSITORY, path), "utf8");

  test.each([
    ["the built-in definitions", "packages/sparkdown/src/compiler/builtins/builtins.sd", false],
    ["the showcase", "docs/sparkle/pico-showcase.sd", true],
  ])("%s raise no such warning", { timeout: 300000 }, (_name, path, useBuiltinsPrelude) => {
    const text = read(path);
    expect(text).toContain("define ");
    expect(ignored(text, useBuiltinsPrelude)).toEqual([]);
  });

  test("the guide's examples raise no such warning", { timeout: 600000 }, () => {
    const examples = guideChapters().flatMap(guideExamples);
    expect(examples.length).toBeGreaterThan(50);
    const found = examples.flatMap(({ chapter, line, code }) =>
      ignored(asScript(code)).map(({ from }) => `${chapter}:${line + from[0]!}`),
    );
    expect(found).toEqual([]);
  });
});
