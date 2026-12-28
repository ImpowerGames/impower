import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { FIELD_COLON } from "../../src/compiler/syntax/unassignedFields";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import { reportText } from "../reportText";

const MAIN = "inmemory:///main.sd";
const NOT_A_FIELD = "Expected a field here: `key = value`, `key { … }` or `(key) { … }`.";
const STORY = "scene start\n  The end.\nend\n\n";
const PARENT = "define gadget {\n  n = 0\n  m = 0\n  x = 0\n  y = 0\n}\n\n";

const configured = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler;
};

const programOf = (compiler: SparkdownCompiler) => compiler.compile({ textDocument: { uri: MAIN } } as never).program;

const reported = (compiler: SparkdownCompiler) =>
  (programOf(compiler).diagnostics?.[MAIN] ?? []).map(({ code, data, message, range, severity }) => ({
    text: reportText({ code, message, data }),
    severity,
    from: [range.start.line, range.start.character],
    to: [range.end.line, range.end.character],
  }));

const spanIn = (text: string, written: string) => {
  const at = text.lastIndexOf(written);
  const before = text.slice(0, at).split("\n");
  const line = before.length - 1;
  const character = before[line]!.length;
  return { from: [line, character], to: [line, character + written.length] };
};

const fieldError = (text: string, written: string, severity = DiagnosticSeverity.Error) => ({
  text: NOT_A_FIELD,
  severity,
  ...spanIn(text, written),
});

const HEADERS: [string, string][] = [
  ["define gadget", ""],
  ["define gadget.lamp", PARENT],
  ["override gadget.lamp", `${PARENT}define gadget.lamp {\n  n = 5\n}\n\n`],
  ["replace gadget.lamp", `${PARENT}define gadget.lamp {\n  n = 5\n}\n\n`],
];

const LAYOUTS: [string, (line: string) => string][] = [
  ["alone over several lines", (line) => `{\n  ${line}\n}`],
  ["between two properties", (line) => `{\n  n = 1\n  ${line}\n  m = 2\n}`],
  ["before a property", (line) => `{\n  ${line}\n  m = 2\n}`],
  ["after a property on its line", (line) => `{\n  n = 1; ${line}\n}`],
  ["on a single line", (line) => `{ ${line} }`],
];

const REFUSED_LINES = [
  "@hover = 9",
  "@hover",
  "@hover { a = 1 }",
  "@hover 9",
  "@native = 9",
  "@native",
  "@native x = 1",
  "@native @checked",
  "@[native] = 9",
  "@native return 1",
  "@native local x",
  "@native local x = 1",
  "@native const y = 1",
];

describe.each(HEADERS)("a line in the body of `%s` that starts with an attribute no function follows (I-4038)", (header, before) => {
  describe.each(LAYOUTS)("%s", (_layout, bodyOf) => {
    test.each(REFUSED_LINES)("is reported once, over the whole line, and sets nothing: %s", (line) => {
      const textWith = (written: string) => `${STORY}${before}${header} ${bodyOf(written)}\n`;
      const text = textWith(line);
      const compiler = configured(text);
      expect(reported(compiler)).toEqual([fieldError(text, line)]);
      expect(programOf(compiler).context?.["gadget"]).toEqual(programOf(configured(textWith(""))).context?.["gadget"]);
    });
  });
});

test.each(LAYOUTS)("such a line written with a colon is reported as a line and at the colon: %s", (_layout, bodyOf) => {
  const text = `${STORY}define gadget ${bodyOf("@hover: 9")}\n`;
  expect(reported(configured(text))).toEqual([
    fieldError(text, "@hover: 9"),
    { text: FIELD_COLON, severity: DiagnosticSeverity.Error, ...spanIn(text, ":") },
  ]);
});

test("each of two such lines is reported", () => {
  const text = `${STORY}define gadget {\n  @hover = 9\n  @native\n}\n`;
  expect(reported(configured(text))).toEqual([fieldError(text, "@hover = 9"), fieldError(text, "@native")]);
});

test("an attribute the next line gives no function is reported, and that line keeps its own reading", () => {
  const text = `${STORY}define gadget {\n  @native\n  local x = 1\n}\n`;
  const compiler = configured(text);
  expect(reported(compiler)).toEqual([fieldError(text, "@native")]);
  expect(programOf(compiler).context?.["gadget"]?.["$default"]).toMatchObject({ x: 1 });
});

test("an attribute before a method reports nothing", () => {
  for (const line of ["@native function spin() return 1 end", "@native\n  function spin() return 1 end"]) {
    const found = reported(configured(`${STORY}define gadget {\n  ${line}\n}\n`));
    expect(found.filter(({ severity }) => severity === DiagnosticSeverity.Error), line).toEqual([]);
  }
});

test("typing the line into a compiled define reports it, and removing it clears the report", () => {
  const text = `${STORY}define gadget {\n  n = 1\n  m = 2\n}\n`;
  const line = text.split("\n").indexOf("  m = 2");
  const compiler = configured(text);
  expect(reported(compiler)).toEqual([]);
  const replace = (version: number, end: { line: number; character: number }, inserted: string) =>
    compiler.updateDocument({
      textDocument: { uri: MAIN, version },
      contentChanges: [{ range: { start: { line, character: 0 }, end }, text: inserted }],
    } as never);
  replace(2, { line, character: 0 }, "  @hover = 9\n");
  expect(reported(compiler)).toEqual([fieldError(text.replace("  m", "  @hover = 9\n  m"), "@hover = 9")]);
  replace(3, { line: line + 1, character: 0 }, "");
  expect(reported(compiler)).toEqual([]);
});

describe.each(["store hp", "local x"])("`%s`, which names a field and gives it no value (I-4041)", (line) => {
  test.each(LAYOUTS)("is reported once on its own line: %s", (_layout, bodyOf) => {
    const text = `${STORY}define gadget ${bodyOf(line)}\n`;
    expect(reported(configured(text))).toEqual([fieldError(text, line, DiagnosticSeverity.Warning)]);
  });
});
