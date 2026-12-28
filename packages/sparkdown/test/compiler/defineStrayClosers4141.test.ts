import { describe, expect, test, vi } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { UNKNOWN_PROPERTY_CODE } from "../../src/compiler/types/diagnosticTypes";
import { expectIncrementalEqualsCold, methodReadings } from "./defineReadings";
import { reportText } from "../reportText";

vi.setConfig({ testTimeout: 240_000 });

const MAIN = "inmemory:///main.sd";
const TYPES = "scene start\n  A coin.\nend\n\ndefine gadget {\n  ring = 0\n  power = 0\n  color = 0\n}\n\n";
const FIRST_LINE = TYPES.split("\n").length - 1;
const NOT_A_FIELD = "Expected a field here: `key = value`, `key { … }` or `(key) { … }`.";
const DOTTED = "Nothing is set here, because a property's name cannot hold a `.`. Write `a { b = … }`.";
const MISSING_BRACE = /This define is missing its closing `}`/;
const CONFIG_KINDS = ["style", "animation", "theme", "framing", "morph", "texteffect"];

const stray = (closer: string) => (/[)\]]/.test(closer) ? `Expected identifier when parsing expression, got '${closer}'` : `Expected <eof>, got '${closer}'`);

function read(text: string, kind = "gadget"): { fields: Record<string, unknown>; reports: string[] } {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text: `${TYPES}${text}`, version: 1, languageId: "sparkdown" }],
  } as never);
  const { program } = compiler.compile({ textDocument: { uri: MAIN } } as never);
  const { $type, $name, ...fields } = (program.context as any)?.[kind]?.["mine"] ?? {};
  const reports = (program.diagnostics?.[MAIN] ?? [])
    .filter(({ code }) => code !== UNKNOWN_PROPERTY_CODE)
    .map(({ code, data, message, range, severity }) => {
      const written = reportText({ code, message, data });
      return `${severity === 1 ? "error" : "warning"} ${range.start.line - FIRST_LINE}:${range.start.character}-${range.end.character} ${written}`;
    });
  return { fields, reports };
}

const define = (lines: string[], kind = "gadget") => `define ${kind}.mine {\n${lines.map((line) => `  ${line}\n`).join("")}}\n`;

const nested = (lines: string[], kind = "gadget") => define(["hover {", ...lines.map((line) => `  ${line}`), "}", "power = 3"], kind);

describe.each([")", "]"])("a stray `%s` in a definition", (closer) => {
  test.each<[string, string, Record<string, unknown>, string]>([
    ["after a value in a nested block", nested([`color = 1${closer}`, "size = 2"]), { hover: { color: 1, size: 2 }, power: 3 }, "2:13-14"],
    ["after a value at the top", define([`color = 1${closer}`, "power = 3"]), { color: 1, power: 3 }, "1:11-12"],
    ["on its own line in a nested block", nested(["color = 1", closer, "size = 2"]), { hover: { color: 1, size: 2 }, power: 3 }, "3:4-5"],
    ["on its own line at the top", define(["color = 1", closer, "power = 3"]), { color: 1, power: 3 }, "2:2-3"],
    ["in the first column", `define gadget.mine {\n  color = 1\n${closer}\n  power = 3\n}\n`, { color: 1, power: 3 }, "2:0-1"],
    ["after a nested block", define(["hover {", "  size = 1", `}${closer}`, "power = 3"]), { hover: { size: 1 }, power: 3 }, "3:3-4"],
    ["before a comma and a field", define([`color = 1${closer}, ring = 2`, "power = 3"]), { color: 1, ring: 2, power: 3 }, "1:11-12"],
    ["on the definition's line", `define gadget.mine { color = 1${closer}, power = 3 }\n`, { color: 1, power: 3 }, "0:30-31"],
  ])("%s is one report and every other field is kept", (_name, text, kept, at) => {
    const { fields, reports } = read(text);
    expect(fields).toEqual({ ring: 0, power: 0, color: 0, ...kept });
    expect(reports).toEqual([`error ${at} ${stray(closer)}`]);
    expectIncrementalEqualsCold(`${text}scene start\nend\n`);
  });

  test("beside the other fields of a list", () => {
    const { fields, reports } = read(nested([`1${closer}, 2`, "3"]));
    expect(fields).toMatchObject({ hover: [1, 2, 3], power: 3 });
    expect(reports).toEqual([`error 2:5-6 ${stray(closer)}`]);
  });

  test.each(CONFIG_KINDS)("a %s keeps the lines beside it in its body and in a block", (kind) => {
    const lines = ["hover {", `  color = 1${closer}`, "  size = 2", "}", closer, "power = 3"];
    const without = read(define(lines.map((line) => line.replace(closer, "")), kind), kind);
    const { fields, reports } = read(define(lines, kind), kind);
    expect(fields).toEqual(without.fields);
    expect(reports.filter((report) => !without.reports.includes(report))).toEqual([`error 2:13-14 ${stray(closer)}`, `error 5:2-3 ${stray(closer)}`]);
  });
});

test("a bracket closed by the wrong closer is one report", () => {
  const { fields, reports } = read(define(["color = (1]", "power = 3"]));
  expect(fields).toEqual({ ring: 0, power: 3, color: 1 });
  expect(reports).toEqual(["error 1:12-13 Expected ')' (to close '(' at column 11), got ']'"]);
});

describe("a stray closer in a table value", () => {
  const CLOSERS = ["end", "else", "elseif", "until", ")", "]"];

  test.each(CLOSERS)("`%s` on its own line is one report, and the fields below are kept", (closer) => {
    const top = read(define(["color = {", "  a = 1", `  ${closer}`, "}", "power = 3"]));
    expect(top.fields).toEqual({ ring: 0, power: 3, color: { a: 1 } });
    expect(top.reports).toEqual([`error 3:4-${4 + closer.length} Expected '}' (to close '{' at line 12), got '${closer}'`]);
    const block = read(nested(["color = {", "  a = 1", `  ${closer}`, "}", "size = 2"]));
    expect(block.fields).toEqual({ ring: 0, power: 3, color: 0, hover: { color: { a: 1 }, size: 2 } });
    expect(block.reports).toEqual([`error 4:6-${6 + closer.length} Expected '}' (to close '{' at line 13), got '${closer}'`]);
  });

  test.each(CLOSERS)("the entries after `%s` are read", (closer) => {
    for (const table of [`{ a = 1 ${closer}, b = 2 }`, `{ a = 1, ${closer} b = 2 }`, `{ ${closer}, a = 1, b = 2 }`]) {
      const { fields, reports } = read(nested([`color = ${table}`, "size = 2"]));
      expect(fields, table).toMatchObject({ hover: { color: { a: 1, b: 2 }, size: 2 }, power: 3 });
      expect(reports, table).toHaveLength(1);
      const from = 12 + table.indexOf(closer);
      expect(reports[0], table).toMatch(new RegExp(`^error 2:${from}-${from + closer.length} .*got '`));
    }
  });

  test("a table in a table, and a table a dotted assignment holds", () => {
    const { fields, reports } = read(define(["color = {", "  a = {", "    1", "    end", "  },", "  b = 2,", "}", "power = 3"]));
    expect(fields).toMatchObject({ color: { a: [1], b: 2 }, power: 3 });
    expect(reports).toHaveLength(1);
    expect(read(define(["a.b = {", "  1", "  end", "}, ring = 2", "power = 3"])).fields).toMatchObject({ ring: 2, power: 3 });
  });

  test.each(CONFIG_KINDS)("a %s keeps the lines beside it", (kind) => {
    const lines = ["hover {", "  color = {", '    "a"', "    end", "  }", "  size = 2", "}", "power = 3"];
    const without = read(define(lines.map((line) => (line.trim() === "end" ? "" : line)), kind), kind);
    const { fields, reports } = read(define(lines, kind), kind);
    expect(fields).toEqual(without.fields);
    expect(reports.filter((report) => !without.reports.includes(report))).toEqual(["error 4:6-9 Expected '}' (to close '{' at line 13), got 'end'"]);
  });
});

describe("an `end` after text that holds a definition's header", () => {
  test.each<[string, string, Record<string, unknown>, string]>([
    ["in a string at the top", define(["color = [[define x {]] end", "ring = 2"]), { color: "define x {", ring: 2 }, "1:25-28"],
    ["in a string in a block", nested(["color = [[define x {]] end", "size = 2"]), { hover: { color: "define x {", size: 2 }, power: 3 }, "2:27-30"],
    ["in a string on the block's line", define(["hover { color = [[define x {]] end", "  size = 2", "}", "ring = 2"]), { hover: { color: "define x {", size: 2 }, ring: 2 }, "1:33-36"],
    ["in a string before the block", define(["color = 'define x \\{', hover { size = 1 end", "  edge = 2", "}", "ring = 2"]), { color: "define x {", hover: { size: 1, edge: 2 }, ring: 2 }, "1:42-45"],
    ["in a comment", define(["color = 1 --[[ define x { ]] end", "ring = 2"]), { color: 1, ring: 2 }, "1:31-34"],
    ["in a string over several lines", define(["hover {", "  color = [[", "define x {]] end", "  size = 2", "}", "ring = 2"]), { hover: { color: "  define x {", size: 2 }, ring: 2 }, "3:15-18"],
  ])("%s is a stray closer", (_name, text, kept, at) => {
    const { fields, reports } = read(text);
    expect(fields).toEqual({ ring: 0, power: 0, color: 0, ...kept });
    expect(reports).toEqual([`error ${at} ${stray("end")}`]);
  });

  test.each(['if a == "x" then', "if a[1] == [[x]] then", "if a['x'] then --[[ { ]]"])("after `%s` the block around a definition left open on its line keeps its `end`", (head) => {
    for (const body of ["{ size = 1 end", "{ hover { size = 1 end", "{ hover = { 1 end"]) {
      const { reports } = read(`function f(a)\n  ${head} define gadget.mine ${body}\n  return 1\nend\n`);
      expect(reports.filter((report) => /This define is missing/.test(report)), body).toHaveLength(1);
      expect(reports.some((report) => /closing `end`|got <eof>|<eof>, got/.test(report)), body).toBe(false);
    }
  });
});

describe("a field after a mistaken statement and a comma (I-4228)", () => {
  test.each<[string, string]>([
    ["a.b = 1", DOTTED],
    ["a.b += 1", DOTTED],
    ["a[1] = 1", NOT_A_FIELD],
    ["print(1)", NOT_A_FIELD],
    ["print((1), ')')", NOT_A_FIELD],
    ["a.b:c(1)", NOT_A_FIELD],
  ])("`%s, ring = 2` sets `ring` and reports the statement alone", (statement, message) => {
    for (const rest of [", ring = 2", ",ring = 2", ", ring = 2, color = 4"]) {
      const { fields, reports } = read(define([`${statement}${rest}`, "power = 3"]));
      expect(fields, rest).toMatchObject({ ring: 2, power: 3 });
      expect(reports, rest).toEqual([`warning 1:2-${2 + statement.length} ${message}`]);
    }
    const line = read(`define gadget.mine { ${statement}, ring = 2, power = 3 }\n`);
    expect(line.fields).toMatchObject({ ring: 2, power: 3 });
    expect(line.reports).toHaveLength(1);
  });

  test("a block after the comma is kept, and two statements are two reports", () => {
    const { fields, reports } = read(define(["print(1), hover { size = 1 }", "a.b = 1, print(2), ring = 2"]));
    expect(fields).toEqual({ ring: 2, power: 0, color: 0, hover: { size: 1 } });
    expect(reports).toEqual([`warning 1:2-10 ${NOT_A_FIELD}`, `warning 2:2-9 ${DOTTED}`, `warning 2:11-19 ${NOT_A_FIELD}`]);
  });

  test("a multiple assignment is one statement", () => {
    for (const line of ["a.b, c.d = 1, 2", "a.b = 1, 2"]) {
      const { fields, reports } = read(define([line, "power = 3"]));
      expect(fields).toEqual({ ring: 0, power: 3, color: 0 });
      expect(reports).toEqual([`warning 1:2-${2 + line.length} ${DOTTED}`]);
    }
  });

  test.each([
    ["the arguments on a line of their own", ["print(", "  1", ")"]],
    ["an argument on the first line", ["print(1,", "  2)"]],
    ["names for arguments", ["print(a,", "  b)"]],
    ["one name twice", ["print(", "  a,", "  a", ")"]],
    ["a call among the arguments", ["print(", "  math.abs(1),", "  ')'", ")"]],
  ])("a call over several lines, with %s, keeps the field after it", (_name, call) => {
    for (const separator of [";", ","]) {
      const lines = [...call.slice(0, -1), `${call.at(-1)}${separator} ring = 4`, "power = 3"];
      for (const text of [define(lines), `define gadget.mine { ${define(lines).split("\n").slice(1).join("\n").trimStart()}`]) {
        const { fields, reports } = read(text);
        expect(fields, text).toEqual({ ring: 4, power: 3, color: 0 });
        expect(reports, text).toHaveLength(1);
        expect(reports[0], text).toMatch(/^warning [01]:.*Expected a field here/);
      }
    }
  });

  test("a method whose parameters are over several lines is still a method", () => {
    const text = define(["go(", "  a,", "  b", ")", "  print(a); b = 1", "  print(", "    a", "  ); a = 2", "end", "power = 3"]);
    expect(methodReadings(text)).toEqual(["go:method"]);
    const { fields, reports } = read(text);
    expect(fields).toEqual({ ring: 0, power: 3, color: 0 });
    expect(reports).toEqual([]);
  });
});

describe("a definition whose closing `}` is missing", () => {
  const MISSING = "error 0:0-20 This define is missing its closing `}`";

  test("is the one report, and the scene after it is read", () => {
    const { fields, reports } = read("define gadget.mine {\n  power = 3\n\nscene other\nend\n");
    expect(fields).toEqual({ ring: 0, power: 3, color: 0 });
    expect(reports).toHaveLength(1);
    expect(reports[0]!.startsWith(MISSING)).toBe(true);
  });

  test("a table left open with it leaves the block around the definition its `end`", () => {
    const { reports } = read("function f()\n  define gadget.mine {\n    color = {\n      a = 1\nend\n\nscene other\nend\n");
    expect(reports.filter((report) => MISSING_BRACE.test(report))).toHaveLength(1);
    expect(reports.some((report) => /closing `end`|<eof>/.test(report))).toBe(false);
  });
});
