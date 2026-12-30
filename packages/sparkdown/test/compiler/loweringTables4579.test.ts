import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { DiagnosticSeverity, type SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import { coded, reportText } from "../reportText";

const MAIN = "file:///proj/main.sd";
const SCENE = "scene start\n  Hi.\nend\n";

function reportsOf(text: string): SparkDiagnostic[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] } as never);
  return compiler.compile({ textDocument: { uri: MAIN } }).program.diagnostics?.[MAIN] ?? [];
}

const leveled = (text: string) => reportsOf(text).map((d) => [d.severity, reportText(d)]);

const { Error, Warning } = DiagnosticSeverity;

describe("a define's line that sets nothing has one code for each severity (I-4579)", () => {
  test.each([
    ["a field without its `=`", '  a "x"', '  a "x"', coded("ignored-unassigned-field", { key: "a" }), coded("unassigned-field", { key: "a" })],
    ["a `{` on a later line", "  a\n  { 1 }", "  a\n  { 1 }", coded("ignored-split-field", { key: "a" }), coded("split-field", { field: "a { … }", opener: "{" })],
    ["a statement", "  print(1)", "  new a = 1", coded("ignored-statement"), coded("unread-define-line")],
  ])("%s is a warning where Luau reads the line, and an error where it cannot", (_, readable, unreadable, accepted, refused) => {
    expect(leveled(`define hero {\n${readable}\n}\n${SCENE}`)).toEqual([[Warning, accepted]]);
    expect(leveled(`define style.mine {\n${unreadable}\n}\n${SCENE}`)).toEqual([[Error, refused]]);
  });
});

describe("a variable named as a type (I-4579)", () => {
  const twice = (name: string) => `define ${name}.a {\n  x = 1\n}\nstore ${name} = 1\nstore ${name} = 2\n${SCENE}`;
  const shadows = (text: string) => reportsOf(text).filter(({ code }) => code === "shadowed-define-type");

  test("has one code for a built-in type and one for a type the script defines", () => {
    expect(leveled(`store script = 1\n${SCENE}`)).toEqual([[Warning, coded("builtin-type-name", { name: "script" })]]);
    expect(leveled(`define ware.a {\n  x = 1\n}\nstore ware = 1\n${SCENE}`)).toContainEqual([Warning, coded("shadowed-define-type", { name: "ware" })]);
  });

  test("gives way to the duplicate name only where the type is built in", () => {
    expect(shadows(twice("ware"))).toHaveLength(2);
    expect(shadows(twice("script"))).toHaveLength(1);
  });
});

test("a declaration's missing value keeps Luau's words, which are in no table (I-4579)", () => {
  const [missing] = reportsOf(`store x = 1\nscene start\n  & x =\nend\n`);
  expect(missing!.severity).toBe(Error);
  expect(reportText(missing!)).toBe("Expected identifier when parsing expression, got <eof>");
  expect(missing!.data).toBeUndefined();
});

test("a value checked when names are resolved publishes its code and values (I-4579)", () => {
  expect(leveled(`define framing.sofa {\n  zoom = -math.pi\n}\n${SCENE}`)).toEqual([[Error, coded("invalid-framing-zoom")]]);
  const [literal] = reportsOf(`store size = 2\ndefine texteffect.wobble {\n  keyframes { { scale = size } }\n}\n${SCENE}`);
  expect(literal).toMatchObject({ code: "variable-in-text-effect", severity: Error, data: { values: { field: "scale" } } });
});
