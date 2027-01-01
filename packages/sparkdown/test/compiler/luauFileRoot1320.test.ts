import { describe, expect, test } from "vitest";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import { officialErrorList } from "./officialSyntax";
import { collectDiagnostics } from "../runtime/runtimeTestHarness";
import { diagnoseFilesDetailed } from "../luau-conformance/diagnosticTestHarness";
import { testCompiler } from "../engineUnderTest";
import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import { createSparkdownParser } from "../../src/compiler/syntax/parser";
import { stripAnsi } from "./grammarSnapshot";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";
import { coded } from "../reportText";

function nodeNames(uri: string, text: string): string[] {
  const compiler = testCompiler();
  compiler.configure({
    files: [{ uri, type: "script", name: "util", ext: "sdm", text, version: 1, languageId: "sparkdown" }],
  });
  const names: string[] = [];
  compiler.documents.tree(uri)!.iterate({ enter: (node) => void names.push(node.name) });
  return names;
}

const CONTINUED = "local a, b = 1,\n  2\nprint(b)\n";

describe("a .sdm file's top level is Luau (I-732)", () => {
  test("a local list continued after a trailing comma compiles with no diagnostics", () => {
    expect(collectDiagnostics(CONTINUED, "inmemory:///util.sdm")).toEqual({ errorMessages: [], warningMessages: [] });
  });

  test("the one-line form compiles with no diagnostics", () => {
    expect(collectDiagnostics("local a, b = 1, 2\nprint(b)\n", "inmemory:///util.sdm")).toEqual({
      errorMessages: [],
      warningMessages: [],
    });
  });

  test("the list is a Luau definition and the call a statement, not an action line", () => {
    const names = nodeNames("inmemory:///util.sdm", CONTINUED);
    expect(names).toContain("LuauVariableDefinition");
    expect(names).toContain("LuauAccessPath");
    expect(names).not.toContain("LuauSparkdownVariableDefinition");
    expect(names).not.toContain("ImplicitAction");
  });

  test("a statement after a top-level semicolon is not reported as on the same line", () => {
    const { errorMessages, warningMessages } = collectDiagnostics("local a; b = 1, 2\nprint(a, b)\n", "inmemory:///util.sdm");
    expect(errorMessages).toEqual([]);
    expect(warningMessages.filter((m) => m.includes("A new statement is on the same line"))).toEqual([]);
  });

  test("a return at a .sdm file's top level is no error", () => {
    for (const source of ["local x = 1\nreturn x\n", "return\n"]) {
      expect(collectDiagnostics(source, "inmemory:///util.sdm").errorMessages, JSON.stringify(source)).toEqual([]);
    }
  });

  test("a marked return in a scene of a .sd script is still reported", () => {
    expect(collectDiagnostics("scene start\n  & return 1\nend\n", "inmemory:///main.sd").errorMessages).toEqual([
      coded("return-in-scene", { name: "start" }),
    ]);
  });

  test("the same text in a .sd script is still read as story after the declaration", () => {
    expect(nodeNames("inmemory:///main.sd", CONTINUED)).toContain("ImplicitAction");
  });
});

describe("the .sdm root's tree and scopes", () => {
  const LUAU_FILE = [
    "--!strict",
    "local a, b = 1,",
    "  2",
    "print(b)",
    "@native",
    "local function add(x: number, y: number): number",
    "  return x + y",
    "end",
    "define X {",
    "store x = 1",
    "-> start",
    "}",
    "",
  ].join("\n");

  const COMMENTED = [
    "//!strict",
    "// note",
    "local a = 1 // note",
    "local b: number /* note */ = a \\ 2 /* note",
    "  note */",
    "local c = { a, /* note */ b } -- note",
    "--[[ note ]] print(c, \"//\")",
    "return c",
    "",
  ].join("\n");

  test.each([
    ["the tree", LUAU_FILE],
    ["the tree of both comment signs", COMMENTED],
  ])("%s", (_name, source) => {
    const tree = createSparkdownParser("inmemory:///util.sdm").parse(source);
    expect(stripAnsi(printTree(tree, source))).toMatchSnapshot();
  });

  for (const source of [LUAU_FILE, COMMENTED, CONTINUED, "replace layout main {\n}\n", "if x then\n  y()\nelse\n  z()\nend\n"]) {
    test(`VS Code's scopes are the tree's: ${JSON.stringify(source.slice(0, 24))}`, async () => {
      const comparison = await compareEnginesFull(source, { luauFile: true });
      expect(comparison.divergences, formatDivergences(comparison.source, comparison.divergences)).toEqual([]);
    });
  }
});

describe("a .sdm file's Sparkdown-looking lines get the official parser's errors (I-1385)", () => {
  const errorsIn = (sources: Record<string, string>) =>
    diagnoseFilesDetailed(sources)
      .filter((d) => d.file === "snippet.sdm" && d.severity === DiagnosticSeverity.Error)
      .map(({ range, message }) => `${range!.start.line}:${range!.start.character}-${range!.end.line}:${range!.end.character} ${message}`)
      .sort();
  for (const snippet of ["define X {\n}\n", "define X {\n", "store x = 1\n", "-> start\n", "replace layout main {\n}\n"]) {
    test(JSON.stringify(snippet), () => {
      const official = officialErrorList(snippet, { luauFile: true }).sort();
      expect(official.length).toBeGreaterThan(0);
      expect(errorsIn({ "snippet.sdm": snippet })).toEqual(official);
      expect(errorsIn({ "main.sd": 'run "snippet"\n', "snippet.sdm": snippet }), "through a `run`").toEqual(official);
    });
  }
});
