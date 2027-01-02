import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { lineNumber, report } from "../../src/compiler/diagnostics/defineDiagnostics.ts";
import { libraryDeprecation } from "../../src/compiler/lower";
import luauDefine from "../../src/compiler/lower/lowerers/lowerLuauDefine.diagnostics.ts";
import deprecations from "../../src/compiler/lower/luau/libraryDeprecations.diagnostics.ts";
import { DiagnosticSeverity, type SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import { STDLIB_SIGNATURES } from "../../src/program/stdlib/StdLibSignatures";
import { coded, reportText } from "../reportText";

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
  expect(repeated!.message).toEqual(report(luauDefine["repeated-property"], { name: "price", line: lineNumber(above + 2) }).message);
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

test("what the lowering refuses in a `store` is not reported again as Luau's error (I-4580)", () => {
  expect(errorsOf(`store a = 1 :: a.b.c\n${SCENE}`)).toEqual([coded("extra-type-qualifier")]);
});

describe("Luau's errors of a `const` in a function a line calls (I-4580)", () => {
  const inCall = (body: string) => errorsOf(`scene start\n  Go {(function() ${body} end)()}.\nend\n`);

  test("stand beside another of Luau's errors at the same place", () => {
    expect(inCall("const a = 1 @ a = 2")).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^Expected 'function', .* after attribute, but got 'a' instead$/),
        "Variable 'a' is constant and may not be reassigned",
      ]),
    );
  });

  test("are not reported twice", () => {
    expect(inCall("const a, b = 1; return a")).toEqual(["Missing initializer in const declaration"]);
  });
});

test.each(["define", "override", "replace"])("`...` for a type in a table of a `%s` has one report (I-4580)", (keyword) => {
  const type = "define ware {\n  sizes = {}\n}\ndefine ware.lamp {\n}\n";
  const block = keyword === "define" ? "define ware.lamp {\n  sizes = { ...number }\n}\n" : `${type}${keyword} ware.lamp {\n  sizes = { ...number }\n}\n`;
  const codes = reportsOf(`${keyword === "define" ? "define ware {\n  sizes = {}\n}\n" : ""}${block}${SCENE}`).map(({ code }) => code);
  expect(codes.filter((code) => /varargs|open-mark/.test(String(code)))).toEqual(["open-mark-in-table"]);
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
