import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { libraryDeprecation } from "../../src/compiler/lower";
import deprecations from "../../src/compiler/lower/luau/libraryDeprecations.diagnostics.ts";
import { DiagnosticSeverity, type SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import { STDLIB_SIGNATURES } from "../../src/program/stdlib/StdLibSignatures";
import { coded, messageText, reportText } from "../reportText";

const MAIN = "file:///proj/main.sd";
const SCENE = "scene start\n  Hi.\nend\n";

function reportsOf(text: string): SparkDiagnostic[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] } as never);
  return compiler.compile({ textDocument: { uri: MAIN } }).program.diagnostics?.[MAIN] ?? [];
}

const { Error, Warning } = DiagnosticSeverity;

const leveled = (text: string) => reportsOf(text).map((d) => [d.severity, reportText(d)]);

const errorsOf = (text: string) => leveled(text).flatMap(([severity, report]) => (severity === Error ? [report] : []));

test.each([
  ["at the top of a script", 0],
  ["below other lines", 7],
])("a repeated property names the script's line in its value and its text, in a define %s (I-4580)", (_, above) => {
  const [repeated, ...others] = reportsOf(`${"\n".repeat(above)}define ware.lamp {\n  price = 1\n  price = 2\n}\n${SCENE}`).filter(({ code }) => code === "repeated-property");
  expect(others).toEqual([]);
  expect(repeated).toMatchObject({
    code: "repeated-property",
    data: { values: { name: "price", line: above + 2 } },
    range: { start: { line: above + 2, character: 2 } },
  });
  expect(messageText(repeated!.message)).toMatch(new RegExp(` ${above + 2}$`));
});

describe("a report that starts with what was expected gives way to the line above it that has text after its keyword (I-4580)", () => {
  test.each([
    ["a shorthand that calls no function", "{{1 + 2}}", coded("shorthand-without-function", { shorthand: "{{...}}", shorthand_name: "{{fn}}", shorthand_call: "{{fn(args)}}" })],
    ["a `run` with no file", "run", coded("empty-run")],
  ])("%s", (_, line, report) => {
    expect(errorsOf(`scene start\n  Hi.\n  ${line}\nend\n`)).toEqual([report]);
    const below = errorsOf(`scene start\n  label spot Hello.\n  ${line}\nend\n`);
    expect(below).not.toContain(report);
    expect(below).toHaveLength(1);
  });
});

test("a value the lowering refuses is not reported again as Luau's error of a `store` (I-4580)", () => {
  expect(errorsOf(`store a, b = ...\n${SCENE}`)).toEqual([coded("store-varargs")]);
});

test.each(["define", "override", "replace"])("`...` for a type in a table of a `%s` has one report (I-4580)", (keyword) => {
  const type = "define ware {\n  sizes = {}\n}\ndefine ware.lamp {\n}\n";
  const block = keyword === "define" ? "define ware.lamp {\n  sizes = { ...number }\n}\n" : `${type}${keyword} ware.lamp {\n  sizes = { ...number }\n}\n`;
  const codes = reportsOf(`${keyword === "define" ? "define ware {\n  sizes = {}\n}\n" : ""}${block}${SCENE}`).map(({ code }) => code);
  expect(codes.filter((code) => /varargs|open-mark/.test(String(code)))).toEqual(["open-mark-in-table"]);
});

test("a value before the arms of a nested alternator is reported once (I-4580)", () => {
  const reports = errorsOf("scene start\n  & local x = cycle | (cycle 3 | 1 | 2 end) | 2 end\nend\n");
  expect(reports.filter((report) => report === coded("value-before-arms", { alternator: "cycle" }))).toHaveLength(1);
});

describe("what a starting value raises (I-4580)", () => {
  const starting = (body: string) => leveled(`function f()\n  ${body}\n  return 0\nend\nstore a = f()\n${SCENE}`);

  test("has one code for an error and one for a warning", () => {
    expect(starting('error("bad")')).toEqual([[Error, expect.stringMatching(/^error-in-starting-value \{"raised":".*bad"\}$/)]]);
    expect(starting('display({ text = "A", continues = true })')).toEqual([[Warning, expect.stringMatching(/^warning-in-starting-value \{"raised":/)]]);
  });
});

test("the text a quick fix writes over is in the values of its report (I-4580)", () => {
  const reported = (line: string) => reportsOf(`${line}\n${SCENE}`).map(({ code, data }) => [code, data?.values]);
  expect(reported("run lib/helpers")).toEqual([["unquoted-run-path", { path: "lib/helpers" }]]);
  expect(reported("run 'lib/helpers")).toEqual([["unclosed-run-quote", { path: "'lib/helpers", quote: "'" }]]);
  expect(reported("include defs.sd")).toEqual([["stray-include", undefined]]);
});

test("every deprecated function is one the standard library declares (I-4580)", () => {
  const deprecated = [...STDLIB_SIGNATURES.keys()].flatMap((name) => libraryDeprecation(name)?.code ?? []);
  expect(deprecated.sort()).toEqual(Object.keys(deprecations).sort());
  expect(libraryDeprecation("constructor")).toBeUndefined();
});
