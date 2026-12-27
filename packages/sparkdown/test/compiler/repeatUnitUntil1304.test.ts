import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { sparkdownUnits } from "../../src/compiler/typecheck/bridge/LuauDocumentChecker";
import { AstExprBinary, AstExprLocal, AstStatRepeat, visitAst } from "../../src/compiler/typecheck/luau/Ast";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { withTypes } from "../typecheck/compiledTypes";

const URI = "inmemory:///main.sd";

function read(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
  const result = compiler.compile({ textDocument: { uri: URI } });
  const tree = compiler.documents.tree(URI);
  expect(tree).toBeDefined();
  const units = sparkdownUnits(tree!, text);
  const repeats: AstStatRepeat[] = [];
  for (const unit of [units.prelude, ...units.flows]) {
    visitAst(unit.root, { visit(node) { if (node instanceof AstStatRepeat) repeats.push(node); return true; } });
  }
  return { compiler, units, repeats, result };
}

const unitErrors = (units: ReturnType<typeof read>["units"]) =>
  [units.prelude, ...units.flows].flatMap((unit) => unit.errors);

describe("repeat conditions of the start scene remain in checking units (#1304)", () => {
  test.each([
    "store n = 0\nscene start\n  repeat\n    n = n + 1\n  until n > 3\n  Count {n}.\nend",
    "store n = 0\nscene start\n  repeat\n    n = n + 1\n  until n > 3\n  Count {n}.\nend",
  ])("reads the complete repeat without a missing-until error: %s", (text) => {
    const { units, repeats } = read(text);
    expect(unitErrors(units).map((error) => error.message)).toEqual([]);
    expect(repeats).toHaveLength(1);
    expect(repeats[0]!.condition).toBeInstanceOf(AstExprBinary);
    const condition = repeats[0]!.condition as AstExprBinary;
    expect(condition.right).toMatchObject({ kind: "ExprConstantNumber", value: 3 });
  });

  test.for([
    "store n = 0\nscene start\n  repeat\n    n = n + 1\n  until n > 3\n  Count {n}.\nend",
    "store n = 0\nscene start\n  repeat\n    n = n + 1\n  until n > 3\n  Count {n}.\nend",
  ])("preserves completed loop output: %s", (text, context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(text, context);
    expect(errorMessages).toEqual([]);
    expect(story.ContinueMaximally().trim()).toBe("Count 4.");
  });

  test.each([
    "scene MAIN\nlocal n = 0\nrepeat\n  n += 1\nuntil n > 3\nCount {n}.\nend",
    "branch MAIN\nlocal n = 0\nrepeat\n  n += 1\nuntil n > 3\nCount {n}.\nend",
    "function f()\nlocal n = 0\nrepeat n += 1 until n > 3\nreturn n\nend",
  ])("keeps complete conditions inside flows and functions: %s", (text) => {
    const { units, repeats } = read(text);
    expect([units.prelude, ...units.flows].flatMap((unit) => unit.errors)).toEqual([]);
    expect(repeats).toHaveLength(1);
    expect(repeats[0]!.condition).toBeInstanceOf(AstExprBinary);
  });

  test("resolves a repeat-body local in the until condition", () => {
    const { units, repeats } = read("scene start\n  repeat\n    local done = true\n  until done\n  Finished.\nend");
    expect(unitErrors(units)).toEqual([]);
    expect(repeats[0]!.condition).toBeInstanceOf(AstExprLocal);
    expect((repeats[0]!.condition as AstExprLocal).local.name).toBe("done");
  });

  test("retains both nested conditions", () => {
    const { units, repeats } = read("scene start\n  repeat\n    repeat\n      local inner = true\n    until inner\n    local outer = true\n  until outer\n  Finished.\nend");
    expect(unitErrors(units)).toEqual([]);
    expect(repeats).toHaveLength(2);
    expect(repeats.map((repeat) => (repeat.condition as AstExprLocal).local.name)).toEqual(["outer", "inner"]);
  });

  test("checks a type error in the written until condition at its source line", async () => {
    const { compiler, result } = read("---\ntypecheck: strict\n---\nscene start\n  repeat\n    local n: number = 1\n  until n + true > 3\n  Finished.\nend");
    const { program } = await withTypes(compiler, result.program);
    const diagnostics = program.diagnostics?.[URI] ?? [];
    expect(diagnostics.some((diagnostic) => diagnostic.range.start.line === 4 &&
      String(typeof diagnostic.message === "string" ? diagnostic.message : diagnostic.message.value).includes("boolean"))).toBe(true);
  });

  test.each([
    "repeat\n  local n = 1",
    "repeat\n  local n = 1\nuntil",
    "repeat\n  local n = 1\nuntil n >",
    "until true",
  ])("reports invalid written repeat syntax: %s", (text) => {
    const { units, result } = read(`scene start\n  ${text}\nend`);
    const errors = unitErrors(units);
    const diagnostics = result.program.diagnostics?.[URI] ?? [];
    expect(errors.length + diagnostics.filter((diagnostic) => diagnostic.severity === 1).length).toBeGreaterThan(0);
  });
});
