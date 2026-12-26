import { describe, expect, test } from "vitest";
import { diagnoseDetailed } from "../luau-conformance/diagnosticTestHarness";

const reports = (source: string, code = "DuplicateLocal") =>
  diagnoseDetailed(source)
    .filter((d) => d.code === code)
    .map(({ severity, message, range }) => `${severity} ${range!.start.line}:${range!.start.character}-${range!.end.line}:${range!.end.character} ${message}`);

const SCENE = "\nscene start\n  A.\nend\n";
const inDefine = (...lines: string[]) => ["define thing {", ...lines.map((line) => `  ${line}`), "}"].join("\n") + SCENE;
const implicit = (line: number, from: number) => `2 ${line}:${from}-${line}:${from + 4} Function parameter 'self' already defined implicitly`;
const repeated = (line: number, at: number, where: string, name = "a") => `2 ${line}:${at}-${line}:${at + name.length} Function parameter '${name}' already defined on ${where}`;

describe("the parameters of a definition's method are linted as those of a table's method (I-4396)", () => {
  test.each<[string, string, string[]]>([
    ["an explicit self", inDefine('name = "Bo"', "function go(self)", "  return self.name", "end"), [implicit(2, 14)]],
    ["a typed self", inDefine("function go(self: any) return self end"), [implicit(1, 14)]],
    ["a repeated name", inDefine("function go(a, a) return a end"), [repeated(1, 17, "column 15")]],
    ["a name written three times", inDefine("function go(a, a, a) return a end"), [repeated(1, 17, "column 15"), repeated(1, 20, "column 18")]],
    ["typed parameters", inDefine("function go(a: number, a: string): string return a end"), [repeated(1, 25, "column 15")]],
    ["a list with more arguments", inDefine("function go(a, a, ...) return a, ... end"), [repeated(1, 17, "column 15")]],
    ["a list over several lines", inDefine("function go(", "  a,", "  a", ")", "  return a", "end"), [repeated(3, 4, "line 3")]],
    ["two methods", inDefine("function go(a, a) return a end", "function no(self) return self end"), [repeated(1, 17, "column 15"), implicit(2, 14)]],
    ["a method written without its keyword", inDefine("go(self, a, a) return a end"), [implicit(1, 5), repeated(1, 14, "column 12")]],
    ["a method written with `local`", inDefine("local function go(self, a, a) return a end"), [implicit(1, 20), repeated(1, 29, "column 27")]],
    ["a function value in a field, once", inDefine("go = function(a, a) return a end"), [repeated(1, 19, "column 17")]],
    ["an override", `define thing {\n  x = 1\n}\noverride thing {\n  function go(self, a, a) return a end\n}${SCENE}`, [implicit(4, 14), repeated(4, 23, "column 21")]],
    ["a replace", `define character.bell {\n  name = "B"\n}\nreplace character.bell {\n  function go(self, a, a) return a end\n}${SCENE}`, [implicit(4, 14), repeated(4, 23, "column 21")]],
    ["a definition with a parent", `define character.p {\n  name = "P"\n}\ndefine character.d as p {\n  function go(self, a, a) return a end\n}${SCENE}`, [implicit(4, 14), repeated(4, 23, "column 21")]],
  ])("%s", (_place, source, expected) => {
    expect(reports(source)).toEqual(expected);
  });

  test.each([
    ["different names", inDefine("function go(a, b) return a + b end")],
    ["the placeholder", inDefine("function go(_, _) return 1 end")],
    ["a function value's own self", inDefine("go = function(self) return self end")],
    ["the self of a function in the method", inDefine("function go()", "  local f = function(self) return self end", "  return f(1)", "end")],
    ["a list still being typed", inDefine("function go(self, ")],
    ["a list still being typed above its body", inDefine("function go(self, ", "  return 1", "end")],
    ["a list that ends in a comma", inDefine("function go(a, a, )", "  return a", "end")],
    ["a list missing its closer", inDefine("function go(a, a", "  return a", "end")],
  ])("is silent for %s", (_label, source) => {
    expect(reports(source)).toEqual([]);
  });

  test.each([
    ["a method that never reads it", inDefine("function go() return 1 end")],
    ["a method that reads it in a nested function", inDefine("x = 1", "function go()", "  local f = function() return self.x end", "  return f()", "end")],
  ])("the implicit self gets no report in %s", (_label, source) => {
    expect(diagnoseDetailed(source)).toEqual([]);
  });
});

test("a definition's method gets the warnings of a whole function in its body (I-4396)", () => {
  expect(reports(inDefine("function go()", "  local z", "  return z", "end"), "UninitializedLocal")).toEqual([
    "2 3:11-3:12 Variable 'z' defined at line 3 is never initialized or assigned; initialize with 'nil' to silence",
  ]);
  expect(reports(inDefine("function go()", "  local function f() return 1 end", "  return 1", "end"), "FunctionUnused")).toEqual([
    "2 2:19-2:20 Function 'f' is never used; prefix with '_' to silence",
  ]);
  expect(reports(inDefine("function go(a)", "  if a then", "    return 1", "  end", "end"), "ImplicitReturn")).toEqual([
    "2 4:4-4:7 Function 'go' can implicitly return no values even though there's an explicit return at line 4; add explicit return to silence",
  ]);
});
