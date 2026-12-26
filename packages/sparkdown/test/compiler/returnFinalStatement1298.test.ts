import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { officialSyntaxErrors } from "./officialSyntax";
import { parseSource } from "./grammarSnapshot";
import { readLuauUnits } from "../../src/compiler/typecheck/bridge/readLuauAst";
import { functionSpans } from "../programListing";
import { newTypeChecks, withTypes } from "../typecheck/compiledTypes";

const URI = "inmemory:///main.sd";
function compile(text: string, compiler = new SparkdownCompiler(), version = 1) {
  compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version, languageId: "sparkdown" }] } as never);
  return (compiler.compile({ textDocument: { uri: URI } } as never) as any).program;
}

type Located = { message: unknown; range: { start: { line: number; character: number }; end: { line: number; character: number } } };
function asDiagnostic(error: { message: string; location: { begin: { line: number; column: number }; end: { line: number; column: number } } }): Located {
  const { begin, end } = error.location;
  return { message: error.message, range: { start: { line: begin.line, character: begin.column }, end: { line: end.line, character: end.column } } };
}
function inOrder(diagnostics: Located[]): Located[] {
  return [...diagnostics].sort((a, b) => a.range.start.line - b.range.start.line || a.range.start.character - b.range.start.character);
}

const after = "\nscene start\n  BOB:\n    Hello after.\nend\n";
const cases = [
  ["function", "function f()\n  return 1\n  print(2)\nend\n", 3],
  ["multiline return", "function f()\n  return\n    1\n  local y = 2\nend\n", 4],
  ["do assignment", "function f()\n  do\n    return\n    x = 1\n  end\nend\n", 5],
  ["then", "function f()\n  if x then\n    return 1\n    print(1)\n  end\nend\n", 5],
  ["semicolon and comment", "function f()\n  return 1; -- done\n  print(2)\nend\n", 3],
  ["same line", "function f() return 1; print(2) end\n", 0],
  ["else", "function f()\n  if x then\n    print(1)\n  else\n    return 1\n    print(2)\n  end\nend\n", 7],
  ["repeat", "function f()\n  repeat\n    return 1\n    print(2)\n  until true\nend\n", 5],
] as const;

describe("return is the final Luau statement in its block (#1298)", () => {
  it("clears a cached follower error after a trailing line comment replaces it", () => {
    const compiler = new SparkdownCompiler();
    const source = (suffix: string) => `scene start\n  & return 5; ${suffix}\nend\n`;
    const errors = (program: any) => (Object.values(program.diagnostics ?? {}) as any[]).flat().filter((d: any) => d.code === "SyntaxError").map((d: any) => ({ message: d.message, range: d.range }));
    expect(errors(compile(source("print(2)"), compiler, 1))).toHaveLength(1);
    expect(errors(compile(source("-- done"), compiler, 2))).toEqual([]);
  });
  it("reuses the checked unit when only following story prose changes", async () => {
    const compiler = new SparkdownCompiler();
    const source = (prose: string) => `scene start\n  & return 5; -- done\n  ${prose}\n  & local x = 1\nend\n`;
    const first = compile(source("Hello there."), compiler, 1);
    const checks = newTypeChecks();
    await withTypes(compiler, first, checks);
    const second = compile(source("A different story line."), compiler, 2);
    const { stats } = await withTypes(compiler, second, checks);
    const syntax = (program: any) => (Object.values(program.diagnostics ?? {}) as any[]).flat().filter((d: any) => d.code === "SyntaxError");
    expect(syntax(first)).toEqual([]);
    expect(syntax(second)).toEqual([]);
    expect(stats).toMatchObject({ checkedUnits: 0, sentUnits: 0 });
    expect(stats!.reusedUnits).toBeGreaterThan(0);
  });
  it.each(["return 5; ", "do return 5; "])("updates cached diagnostics when the marked return suffix changes: %s", (prefix) => {
    const compiler = new SparkdownCompiler();
    const nested = prefix.startsWith("do");
    const suffixes = ["--[[done]]", "print(2)", "other(2)", " print(2)", "--[[done]]", "print(2)"];
    for (const [index, suffix] of suffixes.entries()) {
      const text = `scene start\n  & ${prefix}${suffix}${nested ? " end" : ""}\nend\n`;
      compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: index + 1, languageId: "sparkdown" }] } as never);
      const program = (compiler.compile({ textDocument: { uri: URI } } as never) as any).program;
      const errors = (Object.values(program.diagnostics ?? {}) as any[]).flat().filter((d: any) => d.code === "SyntaxError");
      if (suffix.startsWith("--")) {
        expect(errors).toEqual([]);
      } else {
        const word = suffix.trimStart().split("(")[0]!;
        const from = 4 + prefix.length + (suffix.startsWith(" ") ? 1 : 0);
        expect(errors.map((d: any) => ({ message: d.message, range: d.range }))).toEqual([
          { message: nested ? `Expected 'end' (to close 'do' at column 5), got '${word}'` : `Expected <eof>, got '${word}'`, range: { start: { line: 1, character: from }, end: { line: 1, character: from + word.length } } },
        ]);
      }
    }
  });
  it("publishes the same-line error in the live story", () => {
    const source = "scene start\n  & return 5; print(2)\n  Hello after the marked line.\nend\n";
    const units = readLuauUnits(parseSource(source), source);
    expect(units.flows[0]!.errors[0]?.message).toBe("Expected <eof>, got 'print'");
    const errors = (Object.values(compile(source).diagnostics ?? {}) as any[]).flat().filter((d: any) => d.code === "SyntaxError");
    expect(errors.map((d: any) => ({ message: d.message, range: d.range }))).toEqual([
      { message: "Expected <eof>, got 'print'", range: { start: { line: 1, character: 14 }, end: { line: 1, character: 19 } } },
    ]);
  });
  it.each(["return 5 f()", "return 5; f()", "do return 5 f() end", "do return 5; f() end", "return 5 end", "return 5 else", "return 5 until true", "return 5 --[[comment]] f()"])("requires a story return to finish its marked Luau line: %s", (line) => {
    const source = `scene a\n  & ${line}\nend\n`;
    const oracle = officialSyntaxErrors(`    ${line}`)[0]!;
    const units = readLuauUnits(parseSource(source), source);
    expect(units.flows[0]!.errors.slice(0, 1).map((e) => ({ message: e.message, location: e.location }))).toEqual([
      { message: oracle.message, location: { begin: { line: 1, column: oracle.location.begin.column }, end: { line: 1, column: oracle.location.end.column } } },
    ]);
    const errors = (Object.values(compile(source).diagnostics ?? {}) as any[]).flat().filter((d: any) => d.code === "SyntaxError");
    expect(errors.map((d: any) => ({ message: d.message, range: d.range }))).toEqual([
      { message: oracle.message, range: { start: { line: 1, character: oracle.location.begin.column }, end: { line: 1, character: oracle.location.end.column } } },
    ]);
  });

  it.each([
    "scene a\n  & return 5\n  Hello there.\n  & f()\nend\n",
    "scene a\n  & return 5\n  & f()\nend\n",
    "scene a\n  & return 5; -- f() is a comment\n  Hello there.\n  & f()\nend\n",
    "scene a\r\n  & return 5  \r\n  & f()\r\nend\r\n",
    "scene a\n  & do return 5 end\nend\n",
    "scene a\n  & return 5 --[[comment]]\n  Hello there.\nend\n",
  ])("keeps prose and a new marked line outside the previous story return: %s", (source) => {
    const units = readLuauUnits(parseSource(source), source);
    expect(units.flows[0]!.errors).toEqual([]);
    const errors = (Object.values(compile(source).diagnostics ?? {}) as any[]).flat().filter((d: any) => d.code === "SyntaxError");
    expect(errors).toEqual([]);
  });
  it.each(cases)("reports Luau's syntax errors for %s", (_name, source) => {
    const oracle = officialSyntaxErrors(source.replaceAll("&", " "));
    expect(oracle.length).toBeGreaterThan(0);
    const program = compile(source + after);
    const errors = (Object.values(program.diagnostics ?? {}) as any[]).flat().filter((d: any) => d.severity === 1);
    expect(inOrder(errors.map((d: any) => ({ message: typeof d.message === "string" ? d.message : d.message?.value, range: d.range })))).toEqual(inOrder(oracle.map(asDiagnostic)));
  });

  it.each(cases)("preserves the function's own end for %s", (_name, source, endLine) => {
    const program = compile(source + after);
    expect(functionSpans(program)).toEqual([{ path: "f", lines: [0, 0, endLine] }]);
  });

  it.each([
    "function f()\n  return 1;\nend\n",
    "function f()\n  if x then\n    return 1\n  else\n    return 2\n  end\n  print(3)\nend\n",
    "function f()\n  do\n    return\n  end\n  print(3)\nend\n",
    "function f()\n  return\n    1 +\n    2\nend\n",
    "function f()\n  return\n  -1\nend\n",
    "function f()\n  return 1,\n  print(2)\nend\n",
    "function f()\n  return 1 +\n  print(2)\nend\n",
  ])("accepts final Luau returns and multiline return values: %s", (source) => {
    const program = compile(source + after);
    const errors = (Object.values(program.diagnostics ?? {}) as any[]).flat().filter((d: any) => d.severity === 1);
    expect(errors.map((d: any) => typeof d.message === "string" ? d.message : d.message?.value)).toEqual([]);
  });

  it("the story grammar keeps a marked return on one line", () => {
    const source = "scene a\n  & return\n  Hello there.\n  & print(2)\nend\n";
    const tree = parseSource(source);
    const returns: string[] = [];
    const cursor = tree.cursor();
    do {
      if (cursor.name === "LuauReturnStatement" || cursor.name === "LuauSparkdownExplicitReturnStatement") returns.push(source.slice(cursor.from, cursor.to).trim());
    } while (cursor.next());
    expect(returns).toEqual(["return"]);
  });

  it("keeps the existing unreachable warning alongside the function's syntax error", () => {
    const program = compile("function f()\n  return 1\n  print(2)\nend\n");
    const diagnostics = (Object.values(program.diagnostics ?? {}) as any[]).flat();
    expect(diagnostics.filter((d: any) => d.code === "UnreachableCode").map((d: any) => ({ message: d.message.value, severity: d.severity, range: d.range }))).toEqual([
      { message: "Unreachable code (previous statement always returns)", severity: 2, range: { start: { line: 2, character: 2 }, end: { line: 2, character: 10 } } },
    ]);
  });

  it.each(["function", "do", "if"])("bare returns keep Luau's multiline values in %s blocks", (block) => {
    for (const follower of ["print(2)", "x = 1"]) {
      const header = block === "do" ? "  do\n" : block === "if" ? "  if x then\n" : "";
      const source = `function f()\n${header}  return\n  ${follower}\n${header ? "  end\n" : ""}end\n`;
      const oracle = officialSyntaxErrors(source);
      const program = compile(source + "scene start\nend\n");
      const errors = (Object.values(program.diagnostics ?? {}) as any[]).flat().filter((d: any) => d.severity === 1);
      expect(inOrder(errors.map((d: any) => ({ message: d.message, range: d.range })))).toEqual(inOrder(oracle.map(asDiagnostic)));
    }
  });
});
