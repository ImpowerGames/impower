import type { SyntaxNode } from "@lezer/common";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import { dumpTree, parseSource, stripAnsi } from "./grammarSnapshot";
import { messageOf, NOT_SYNTAX } from "./luauSyntaxReadings";
import { officialErrorsInReportOrder } from "./officialSyntax";

const URI = "inmemory:///main.sd";
const BODY = "LuauLoopBodyWithoutDo";

const placed = (...lines: string[]) => `${["function run()", ...lines, "end"].join("\n")}\n`;

function syntaxErrors(text: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  const program = compiler.compile({ textDocument: { uri: URI } } as never).program;
  return (program.diagnostics?.[URI] ?? [])
    .filter((d) => d.severity === DiagnosticSeverity.Error && !NOT_SYNTAX.some((pattern) => pattern.test(messageOf(d))))
    .map((d) => `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${messageOf(d)}`);
}

function runFunction(text: string): SyntaxNode {
  const fn = parseSource(text).topNode.firstChild!;
  expect(fn.name).toBe("LuauFunctionDefinition");
  return fn;
}

function expectOwnEnd(luau: string): string {
  const text = `${luau}store after = 1\n`;
  const tree = stripAnsi(dumpTree(text));
  const fn = runFunction(text);
  expect([fn.from, fn.to], "the function ends at its own `end`").toEqual([0, luau.length - 1]);
  expect(tree).not.toContain("ERROR_INCOMPLETE");
  expect(tree).not.toContain("LuauStrayCloser");
  return tree;
}

const OWN_END: Record<string, string[]> = {
  "a generic for": ["  for k, v in t", "    print(k)", "  end"],
  "a numeric for": ["  for i = 1, 3", "    print(i)", "  end"],
  "a while": ["  while cond", "    print(1)", "  end"],
  "code after the loop": ["  while cond", "    x = 1", "  end", "  print(1)"],
  "no body": ["  while cond", "  end", "  print(1)"],
  "a block in the body": ["  for k in t", "    if k then", "      print(k)", "    end", "    local x = k", "    print(x)", "  end", "  print(1)"],
  "a function in the body": ["  for k in t", "    local function g()", "      return k", "    end", "    g()", "  end"],
  "a loop in a loop": ["  while a", "    for k in t", "      print(k)", "    end", "  end", "  print(1)"],
  "a valid loop in a loop": ["  while a", "    for k in t do", "      print(k)", "    end", "  end", "  print(1)"],
  "a loop in an if": ["  if a then", "    while b", "      print(1)", "    end", "  end", "  print(2)"],
  "comments before the body": ["  while cond -- c", "    -- d", "", "    print(1)", "  end"],
  "tabs": ["\twhile cond", "\t\tprint(1)", "\tend", "\tprint(2)"],
  "one line": ["  while cond print(1) end", "  print(2)"],
  "one line with a block in the body": ["  while cond if a then print(1) end end", "  print(2)"],
  "one line with a loop in the body": ["  for k in t for i = 1, 2 do print(i) end end", "  print(2)"],
};

const YIELDS: Record<string, string[]> = {
  "a while header": ["  while true"],
  "a while header with a word after it": ["  while true d"],
  "a for name": ["  for x"],
  "a for header": ["  for x in t"],
  "a body": ["  while true", "    x = 1"],
  "a body at the loop's indentation": ["  for x in t", "  x = 1"],
  "an unindented loop": ["while true", "x = 1"],
  "a loop in an if": ["  if a then", "    while b", "      print(1)", "  end"],
};

const VALID: Record<string, string[]> = {
  "a name list on two lines": ["  for k,", "    v in pairs({}) do", "    print(k, v)", "  end"],
  "`in` and the values on their own lines": ["  for k", "    in", "    pairs({}) do", "    print(k)", "  end"],
  "a comment after `in`": ["  for k in -- c", "    -- d", "    pairs({}) do", "    print(k)", "  end"],
  "a range on several lines": ["  for i =", "    1,", "    10 do", "    print(i)", "  end"],
  "a range with leading commas": ["  for i", "    = 1", "    , 10 do", "    print(i)", "  end"],
  "a condition on several lines": ["  local a, b = 1, 2", "  while", "    a and", "    b", "    or a", "  do", "    print(1)", "  end"],
  "`not` at the end of its line": ["  local a = 1", "  while not", "    a do", "    print(1)", "  end"],
  "an if expression after `while`": ["  local a = 1", "  while", "    if a then a else a do", "    print(1)", "  end"],
  "an if expression on the header's line": ["  local a = 1", "  while a and if a then a else a do", "    print(1)", "  end"],
  "an if expression after `in`": ["  local a = {}", "  for k in", "    if a then a else a do", "    print(k)", "  end"],
  "an if expression after `in` and a levelled comment": ["  local a = {}", "  for k in --[=[c]=] if a then a else a do", "    print(k)", "  end"],
  "an if expression after `while` and a levelled comment": ["  local a = 1", "  while --[=[c]=] if a then a else a do", "    print(1)", "  end"],
  "a string argument on the next line": ["  local f = print", "  while f", "    \"a\" do", "    print(1)", "  end"],
  "a type on the next line": ["  for k:", "    number, v: string", "    in pairs({}) do", "    print(k, v)", "  end"],
  "values at the start of their lines": ["for i = 1,", "10 do", "print(i)", "end"],
  "an operand after a comparison": ["  local a = 1", "  while a ==", "    a do", "    print(1)", "  end"],
};

describe("a loop with no `do` (I-3944)", () => {
  describe("takes its own `end`, and Luau's errors are the only ones", () => {
    for (const [name, lines] of Object.entries(OWN_END)) {
      test(name, () => {
        const luau = placed(...lines);
        expectOwnEnd(luau);
        const official = officialErrorsInReportOrder(luau);
        expect(official[0]).toMatch(/ Expected 'do' when parsing (?:for|while) loop, got /);
        expect(syntaxErrors(`${luau}store after = 1\n`).sort()).toEqual([...official].sort());
      });
    }
  });

  describe("leaves the function's `end` when it has none", () => {
    for (const [name, lines] of Object.entries(YIELDS)) {
      test(name, () => {
        expectOwnEnd(placed(...lines));
      });
    }
  });

  test("ends the function at the loop's `end` when both start their lines", () => {
    const luau = placed("while cond", "print(1)", "end");
    const fn = runFunction(luau);
    expect([fn.from, fn.to]).toEqual([0, luau.indexOf("end") + "end".length]);
    expect(officialErrorsInReportOrder(luau)).toHaveLength(1);
  });

  test("reads its body as statements", () => {
    const tree = expectOwnEnd(placed("  for k in t", "    local x = k", "  end"));
    expect(tree).toMatch(/LuauLoopBodyWithoutDo_content[\s\S]*LuauVariableDefinition/);
  });
});

describe("a valid header over several lines keeps its `do`", () => {
  for (const [name, lines] of Object.entries(VALID)) {
    test(name, () => {
      const luau = placed(...lines);
      expect(officialErrorsInReportOrder(luau)).toEqual([]);
      expect(expectOwnEnd(luau)).not.toContain(BODY);
      expect(syntaxErrors(`${luau}store after = 1\n`)).toEqual([]);
    });
  }
});
