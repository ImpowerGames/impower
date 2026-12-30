import { describe, expect, test, vi } from "vitest";
import { testCompiler } from "../engineUnderTest";
import { officialSyntaxErrors } from "./officialSyntax";

const { TYPE_THAT_READS_ON } = vi.hoisted(() => ({ TYPE_THAT_READS_ON: "(?=[^\\S\\n]*(?:return|end)\\b)|(?=\\))" }));

vi.mock("../../language/sparkdown.language-grammar.json", async (importOriginal) => {
  const { default: grammar } = await importOriginal<{ default: { repository: Record<string, object> } }>();
  const { repository } = grammar;
  const LuauNamedTypeReference = { ...repository["LuauNamedTypeReference"], end: TYPE_THAT_READS_ON };
  return { default: { ...grammar, repository: { ...repository, LuauNamedTypeReference } } };
});

const URI = "inmemory:///main.sd";

function headerReports(functions: string): string[] {
  const text = `store n = 0\nfunction pr(v)\n  n = v\nend\n${functions}\nscene start\n  & f(1)\n  {n}\nend\n`;
  const compiler = testCompiler();
  compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  const lines = text.split("\n");
  return Object.values(program.diagnostics ?? {})
    .flat()
    .filter((d) => d.code === "statement-in-function-header")
    .map((d) => lines[d.range.start.line]!.slice(d.range.start.character));
}

describe("a statement that the grammar reads as part of a function's header is reported (I-4809)", () => {
  test.each([
    ["the function's only statement", "function f(a): number\n  pr(2)\nend", ["pr(2)"]],
    ["the first of its statements", "function f(a): number\n  pr(2)\n  return 1\nend", ["pr(2)"]],
    ["in a function value", "function f(a)\n  local g = function(): number\n  pr(2)\n  end\n  g()\nend", ["pr(2)"]],
    ["in a function in a function", "function f(a)\n  local function g(): number\n  pr(2)\n  end\n  g()\nend", ["pr(2)"]],
    ["in a table's function", "function f(a)\n  local t = {}\n  function t.g(): number\n  pr(2)\n  end\n  t.g()\nend", ["pr(2)"]],
  ])("%s", (_, code, reported) => {
    expect(officialSyntaxErrors(code)).toEqual([]);
    expect(headerReports(code)).toEqual(reported);
  });

  test("a statement in the body is not", () => {
    for (const code of ["function f(a)\n  pr(2)\nend", "function f(a) pr(2) end", "function f(a): typeof(a)\n  pr(2)\nend", "function f(a): number\n  return pr(2)\nend", "function f(a): number\nend"]) expect(headerReports(code), code).toEqual([]);
  });

  test("a header that Luau refuses keeps Luau's errors alone", () => {
    const code = "function f(b: ...any): number\n  pr(2)\nend";
    expect(officialSyntaxErrors(code)).not.toEqual([]);
    expect(headerReports(code)).toEqual([]);
  });
});
