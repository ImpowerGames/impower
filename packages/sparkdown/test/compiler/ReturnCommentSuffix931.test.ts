import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { readLuauUnits } from "../../src/compiler/typecheck/bridge/readLuauAst";
import { parseSource } from "./grammarSnapshot";
import { officialSyntaxErrors } from "./officialSyntax";
import { printOfficialAst } from "./printOfficialAst";
import { checkerView } from "./luauCheckerView";
import { compileTyped, newTypeChecks } from "../typecheck/compiledTypes";

const URI = "inmemory:///comment.sd";
const messageOf = (message: unknown) => typeof message === "string" ? message : (message as { value: string }).value;
function published(text: string, compiler = new SparkdownCompiler(), version = 1) {
  compiler.configure({ files: [{ uri: URI, type: "script", name: "comment", ext: "sd", text, version, languageId: "sparkdown" }] } as never);
  const program = compiler.compile({ textDocument: { uri: URI } } as never).program;
  return program.diagnostics?.[URI] ?? [];
}
function compile(text: string, compiler = new SparkdownCompiler(), version = 1) {
  return published(text, compiler, version).filter(d => d.code === "SyntaxError" && typeof d.message === "string").map(d => ({ message: d.message, range: d.range }));
}
function converted(text: string) {
  const units = readLuauUnits(parseSource(text), text);
  return [units.prelude, ...units.flows].flatMap(unit => unit.errors.map(d => ({ message: d.message, range: {
    start: { line: d.location.begin.line, character: d.location.begin.column },
    end: { line: d.location.end.line, character: d.location.end.column },
  } })));
}
function native(text: string) {
  return officialSyntaxErrors(text).map(d => ({ message: d.message, range: {
    start: { line: d.location.begin.line, character: d.location.begin.column },
    end: { line: d.location.end.line, character: d.location.end.column },
  } }));
}

describe("return suffix comments retain native diagnostics and incremental positions", () => {
  test.each([
    "return 5 --[[ unfinished\n",
    "return 5 --[=[ unfinished\n",
    "return 5; ; --[[ unfinished\n",
    "return 5; ; ; --[=[ unfinished\n",
    "n = 1; return 5; ; --[[ unfinished\n",
    "do return 5 --[[ unfinished\n",
    "do if true then return 5 --[=[ unfinished\n",
    "repeat return 5 --[[ unfinished\n",
    "return 5; --[[ é😀\nb ]] f()\n",
    "return 5 --[=[ é😀\nb ]=] f()\n",
  ])("pins raw native message and document range: %s", (body) => {
    const source = `& ${body}`;
    const expected = native(`  ${body}`);
    expect(expected.length).toBeGreaterThan(0);
    expect(converted(source)).toEqual(expected);
    if (!body.includes("unfinished") || body.includes("; ;")) expect(compile(source)).toEqual(expected);
    else {
      const comment = published(source).find(d => messageOf(d.message) === "Expected identifier when parsing expression, got unfinished comment");
      const opening = source.indexOf("--[");
      expect(comment?.range).toEqual({ start: { line: 0, character: opening }, end: { line: 1, character: 0 } });
    }
  });
  test.each(["do", "if true then", "repeat"])("a genuine function's unfinished comment retains native %s ownership", (block) => {
    const source = `function f()\n  ${block}\n    return 5 --[[ unfinished\n`;
    expect(converted(source)).toEqual(native(source));
    expect(published(source).some(d => messageOf(d.message) === "Expected identifier when parsing expression, got unfinished comment")).toBe(true);
  });
  test("warm edits agree with cold reads through comment closure and later followers", () => {
    const compiler = new SparkdownCompiler();
    const cache = new Map<string, unknown>();
    const states = [
      "--[[ é😀\nb ]] f()",
      "--[[ é😀\nb ]] -- ok",
      "--[[ é😀\nb ]] g()",
      "--[[ é😀\nb\n]] g()",
      "--[=[ unfinished\n",
      "--[=[ finished\n]=] -- ok",
      "--[=[ finished\n]=] f()",
    ];
    states.forEach((suffix, i) => {
      const source = `scene start\n  & return 5; ${suffix}\n  Prose.\nend\n`;
      const warm = compile(source, compiler, i + 1);
      expect(warm).toEqual(compile(source));
      const units = readLuauUnits(parseSource(source), source);
      const compressed = readLuauUnits(parseSource(source), source, { unitLines: true }).flows[0]!;
      const coldAst = printOfficialAst(compressed.root, checkerView(source, "_G"));
      const cold = { ast: coldAst, errors: compressed.errors };
      const cached = cache.get(compressed.key!) ?? cold;
      expect(cached).toEqual(cold);
      cache.set(compressed.key!, cold);
      expect(compressed.errors.map(error => ({
        begin: { line: compressed.lines![error.location.begin.line], column: error.location.begin.column },
        end: { line: compressed.lines![error.location.end.line], column: error.location.end.column },
      }))).toEqual(units.flows[0]!.errors.map(error => ({ begin: error.location.begin, end: error.location.end })));
      const first = units.flows[0]!.errors[0];
      if (first && suffix.endsWith("()")) expect(warm[0]!.range.start).toEqual({ line: first.location.begin.line, character: first.location.begin.column });
    });
  });
  test("unrelated following prose still reuses the checked unit", async () => {
    const compiler = new SparkdownCompiler();
    const checks = newTypeChecks();
    const source = (prose: string) => `scene start\n  & return 5; --[[ é😀\nb ]] -- ok\n  ${prose}\nend\n`;
    expect(compile(source("First."), compiler, 1)).toEqual([]);
    await compileTyped(compiler, URI, checks);
    expect(compile(source("Different prose."), compiler, 2)).toEqual([]);
    const { stats } = await compileTyped(compiler, URI, checks);
    expect(stats!.checkedUnits).toBe(0);
    expect(stats!.reusedUnits).toBeGreaterThan(0);
  });
  test("retained comment trivia locates the prelude EOF in cold and cached units", () => {
    const cache = new Map<string, unknown>();
    const compiler = new SparkdownCompiler();
    for (const [i, suffix] of ["--[[ é😀\nb ]]", "--[=[ é😀\nb ]=]", "--[[ é😀\nb\n]]"].entries()) {
      const source = `store value = 5\n& return value ${suffix}\nUnrelated prose.\n`;
      const units = readLuauUnits(parseSource(source), source);
      const compressed = readLuauUnits(parseSource(source), source, { unitLines: true }).prelude;
      const endLine = suffix.split("\n").length;
      const endColumn = suffix.split("\n").at(-1)!.length;
      expect(units.prelude.root.location.end).toEqual({ line: endLine, column: endColumn });
      expect({ line: compressed.lines![compressed.root.location.end.line], column: compressed.root.location.end.column }).toEqual({ line: endLine, column: endColumn });
      const cold = printOfficialAst(compressed.root, checkerView(source, "_G"));
      expect(cache.get(compressed.key!) ?? cold).toEqual(cold);
      cache.set(compressed.key!, cold);
      expect(compile(source, compiler, i + 1)).toEqual(compile(source));
    }
  });
  test("a written function closer excludes following story from EOF and cache dependencies", async () => {
    const compiler = new SparkdownCompiler();
    const checks = newTypeChecks();
    const cache = new Map<string, unknown>();
    const states = ["After.\nLater prose.", "Other.\nDifferent prose.", "After.\nLater prose."];
    for (const [i, prose] of states.entries()) {
      const source = `function f() return 5 end ${prose}\n`;
      const unit = readLuauUnits(parseSource(source), source, { unitLines: true }).prelude;
      expect(unit.errors).toEqual([]);
      expect(unit.root.location.end).toEqual({ line: 0, column: 25 });
      const cold = printOfficialAst(unit.root, checkerView(source, "_G"));
      expect(cache.get(unit.key!) ?? cold).toEqual(cold);
      cache.set(unit.key!, cold);
      expect(compile(source, compiler, i + 1)).toEqual(compile(source));
      const { stats } = await compileTyped(compiler, URI, checks);
      if (i > 0) {
        expect(stats!.checkedUnits).toBe(0);
        expect(stats!.reusedUnits).toBeGreaterThan(0);
      }
    }
  });
});
