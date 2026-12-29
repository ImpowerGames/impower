import { describe, expect, test } from "vitest";
import { DiagnosticSeverity, type SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import { FastTierCompiler } from "../compiler/luauSyntaxParity";
import { MAIN_URI, scriptFiles } from "./programHarness";
import { coded, reportText } from "../reportText";

const START = "\n\nscene start\n  Hi.\nend\n";

const shownErrors = (diagnostics: readonly SparkDiagnostic[]): string[] =>
  diagnostics
    .filter((d) => d.severity === DiagnosticSeverity.Error)
    .map(({ range: { start, end }, code, data, message }) => {
      const words = reportText({ code, message, data });
      return `${start.line}:${start.character}-${end.line}:${end.character} ${words}`;
    })
    .sort();

const reported = (text: string): string[] => {
  const compiler = new FastTierCompiler();
  compiler.configure({ files: scriptFiles({ [MAIN_URI]: text }) } as never);
  const { program } = compiler.compile({ textDocument: { uri: MAIN_URI } });
  const errors = shownErrors(program.diagnostics?.[MAIN_URI] ?? []);
  const tier = compiler.languageServerTier();
  tier.documents.add({ textDocument: { uri: MAIN_URI, languageId: "sparkdown", version: 1, text } });
  expect(shownErrors(tier.diagnostics(MAIN_URI)!.diagnostics)).toEqual(errors);
  return errors;
};

const declared = (at: string, got: string) =>
  `${at} Expected 'function' after local declaration with attribute, but got ${got} instead`;

const followed = (at: string, got: string) =>
  `${at} Expected 'function', 'local function', 'const function', 'declare function' or a function type declaration after attribute, but got ${got} instead`;

const MISPLACED_STORE = coded("store-inside-flow");
const MISPLACED_IN_FUNCTION = coded("store-inside-function");

describe("an attribute before a store declaration is reported in both compile tiers (#859)", () => {
  test.each<[string, string[]]>([
    ["@native const x = 1", [declared("0:14-0:15", "'x'")]],
    ["@native store x = 1", [declared("0:14-0:15", "'x'")]],
    ["@native store x", [declared("0:14-0:15", "'x'")]],
    ["@native store", [declared("0:13-1:0", "<eof>")]],
    ["@native store x, y = 1, 2", [declared("0:14-0:15", "'x'")]],
    ["@native\nstore x = 1", [declared("1:6-1:7", "'x'")]],
    ["@Hello store y = 2", ["0:0-0:6 Invalid attribute '@Hello'", declared("0:13-0:14", "'y'")]],
    ["@native @checked store v = 5", [declared("0:23-0:24", "'v'")]],
    ["@native @native store v = 5", [declared("0:22-0:23", "'v'"), "0:8-0:15 Cannot duplicate attribute '@native'"]],
    ["@[Hello] store v = 5", [declared("0:15-0:16", "'v'"), "0:2-0:7 Invalid attribute '@Hello'"]],
    [
      "@native store x = @Hello function() end",
      [declared("0:14-0:15", "'x'"), "0:18-0:24 Invalid attribute '@Hello'"],
    ],
  ])("at the top level: %j", (line, errors) => {
    expect(reported(line + START)).toEqual(errors);
  });

  test.each<[string, string[]]>([
    ["@native store z = 3", [`1:10-1:21 ${MISPLACED_IN_FUNCTION}`, declared("1:16-1:17", "'z'")]],
    [
      "@Hello store z = 3",
      [declared("1:15-1:16", "'z'"), "1:2-1:8 Invalid attribute '@Hello'", `1:9-1:20 ${MISPLACED_IN_FUNCTION}`],
    ],
    ["if true then @native store z = 3 end", [`1:23-1:34 ${MISPLACED_IN_FUNCTION}`, declared("1:29-1:30", "'z'")]],
  ])("in a function body: %j", (line, errors) => {
    expect(reported(`function f()\n  ${line}\n  return z\nend${START}`)).toEqual(errors);
  });

  test("in a scene, beside the store's own error", () => {
    expect(reported("scene start\n  @Hello store x = 1\n  Hi.\nend\n")).toEqual([
      declared("1:15-1:16", "'x'"),
      "1:2-1:8 Invalid attribute '@Hello'",
      `1:9-1:20 ${MISPLACED_STORE}`,
    ]);
  });

  test.each<[string, string[]]>([
    ["@native & x = 1", [followed("1:10-1:11", "'&'")]],
    ["@native choose\n  * a\n  end", [followed("1:10-1:16", "'choose'")]],
  ])("a statement of Sparkdown's own after an attribute: %j", (line, errors) => {
    expect(reported(`scene start\n  ${line}\n  Hi.\nend\n`)).toEqual(errors);
  });

  test("a divert after an attribute in a function body", () => {
    expect(reported(`function f()\n  @native -> start\n  return 1\nend${START}`)).toEqual([followed("1:10-1:18", "'->'")]);
  });

  test.each(["@native store function f() end", "@native\nstore function f() end", "store f = @native function() end"])(
    "a stored function takes its attribute: %j",
    (line) => {
      expect(reported(line + START)).toEqual([]);
    },
  );

  test("a later use of the variable gets no further error", () => {
    expect(reported("@native store x = 1\n\nscene start\n  local n: number = x\n  Hello {x} {n}.\nend\n")).toEqual([
      declared("0:14-0:15", "'x'"),
    ]);
  });
});
