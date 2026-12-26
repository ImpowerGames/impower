import { describe, expect, test } from "vitest";
import type { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import { testCompiler } from "../engineUnderTest";

const INCOMPLETE = "Incomplete statement: expected assignment or a function call";
const AFTER_ATTRIBUTE =
  "Expected 'function', 'local function', 'const function', 'declare function' or a function type declaration after attribute, but got 'export' instead";

const file = (name: string, ext: string, text: string) => ({
  uri: `inmemory:///${name}.${ext}`,
  type: "script" as const,
  name,
  ext,
  text,
  version: 1,
  languageId: "sparkdown",
});

function compile(main: string, snip?: string) {
  const compiler: SparkdownCompiler = testCompiler();
  compiler.configure({
    files: [file("main", "sd", main), ...(snip === undefined ? [] : [file("snip", "luau", snip)])],
  });
  return compiler.compile({ textDocument: { uri: "inmemory:///main.sd" } }).program;
}

const errorsIn = (program: ReturnType<typeof compile>, name: string): string[] =>
  (program.diagnostics?.[`inmemory:///${name}`] ?? [])
    .filter((d) => d.severity === DiagnosticSeverity.Error)
    .map((d) => {
      const { start, end } = d.range!;
      const message = typeof d.message === "string" ? d.message : d.message.value;
      return `${start.line}:${start.character}-${end.line}:${end.character} ${message}`;
    });

const RUNS_SNIP = `run "snip"\nscene start\n  : done\nend\n`;

describe("a value export in a .luau file reached by run (I-404)", () => {
  test.each([
    ["export local", "export local a = 1\nprint(a)\n"],
    ["export const", "export const a = 1\nprint(a)\n"],
    ["export function", "export function id(x)\n  return x\nend\n"],
  ])("%s is reported on the word export", (_form, snip) => {
    expect(errorsIn(compile(RUNS_SNIP, snip), "snip.luau")).toEqual([`0:0-0:6 ${INCOMPLETE}`]);
  });

  test("an attribute before the export is what the error names", () => {
    const snip = "@native export function id(x)\n  return x\nend\n";
    expect(errorsIn(compile(RUNS_SNIP, snip), "snip.luau")).toEqual([`0:8-0:14 ${AFTER_ATTRIBUTE}`]);
  });

  test("a return after it is not a second error", () => {
    const snip = "export local a = 1\nreturn a\n";
    expect(errorsIn(compile(RUNS_SNIP, snip), "snip.luau")).toEqual([`0:0-0:6 ${INCOMPLETE}`]);
  });
});

describe("export type is Luau's (I-404)", () => {
  test.each([
    ["an alias", "export type Point = { x: number }\nlocal p: Point = { x = 1 }\nprint(p.x)\n"],
    ["a type function", "export type function same(t)\n  return t\nend\nlocal n: same<number> = 1\nprint(n)\n"],
  ])("%s has no error", (_form, snip) => {
    expect(errorsIn(compile(RUNS_SNIP, snip), "snip.luau")).toEqual([]);
  });
});

test("a value export in a function of a script is reported as in a .luau file (I-404)", () => {
  const main = "function f()\n  export local a = 1\n  return a\nend\nscene start\n  : {f()}\nend\n";
  expect(errorsIn(compile(main), "main.sd")).toEqual([`1:2-1:8 ${INCOMPLETE}`]);
});
