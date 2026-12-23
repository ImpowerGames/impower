import { describe, expect, test } from "vitest";
import type { LuauLintCode } from "../../src/compiler/lint/collectLuauLints";
import { diagnoseDetailed } from "./diagnosticTestHarness";

const SILENT_IN_TYPES: [LuauLintCode, string][] = [
  ["PlaceholderRead", "function() local _ = 1; print(_); return 1 end"],
  ["ForRange", "function() for i = 10, 1 do print(i) end; return 1 end"],
  ["DuplicateCondition", "function(a) if a then print(1) elseif a then print(2) end; return 1 end"],
  ["DuplicateCondition", "function(a) return if a then 1 elseif a then 2 else 3 end"],
  ["DuplicateCondition", "function(a) return a and a end"],
  ["UnreachableCode", "function() do return 1 end; print(2) end"],
  ["SameLineStatement", "function() print(1) print(2); return 1 end"],
  ["MultiLineStatement", "function()\n  local a = print\n  print(1,\n a)\n  return 1\nend"],
  ["BuiltinGlobalWrite", "function() print = 1; return 1 end"],
  ["FunctionUnused", "function() function g() end; return 1 end"],
  ["UninitializedLocal", "function() local a; print(a); return 1 end"],
];

const REPORTED_IN_TYPES: [LuauLintCode, string][] = [
  ["LocalUnused", "function() local a = 1; return 1 end"],
  ["FunctionUnused", "function() local function f() end; return 1 end"],
  ["LocalShadow", "function() local a = 1; do local a = 2; print(a) end; return a end"],
  ["TableLiteral", "function() return { a = 1, a = 2 } end"],
];

const PLACES: [string, (fn: string) => string][] = [
  ["a type alias in a function", (fn) => `function run()\ntype T = typeof(${fn})\nlocal x: T? = nil\nprint(x)\nend\n`],
  ["a type alias at the top level", (fn) => `type T = typeof(${fn})\nlocal x: T? = nil\nprint(x)\n`],
  ["a local's annotation", (fn) => `function run()\nlocal x: typeof(${fn})? = nil\nprint(x)\nend\n`],
  ["a parameter's annotation", (fn) => `function run(x: typeof(${fn})?)\nprint(x)\nend\n`],
  ["a return type pack", (fn) => `function run(): ...typeof(${fn})\nerror("none")\nend\n`],
  ["a type assertion", (fn) => `function run()\nprint(nil :: typeof(${fn})?)\nend\n`],
  ["a function in a function in a type", (fn) => `function run()\ntype T = typeof(function() return ${fn} end)\nlocal x: T? = nil\nprint(x)\nend\n`],
];

const codes = (source: string) =>
  diagnoseDetailed(source)
    .filter((d) => !d.message.startsWith("Function 'run' "))
    .map((d) => d.code);

const starts = (source: string, code: LuauLintCode) =>
  diagnoseDetailed(source)
    .filter((d) => d.code === code)
    .map((d) => d.range!.start);

describe.each(PLACES)("a function written in %s", (_, place) => {
  test.each(SILENT_IN_TYPES)("%s is not reported: %s", (code, fn) => {
    expect(codes(place(fn))).not.toContain(code);
  });

  test.each(REPORTED_IN_TYPES)("%s is reported: %s", (code, fn) => {
    expect(codes(place(fn))).toContain(code);
  });
});

describe("a global function named only inside a type is unused (I-3934)", () => {
  const unused = (source: string) =>
    diagnoseDetailed(source)
      .filter((d) => d.code === "FunctionUnused" && !d.message.startsWith("Function 'run' "))
      .map((d) => ({ message: d.message, start: d.range!.start }));
  const warning = { message: "Function 'used' is never used; prefix with '_' to silence", start: { line: 0, character: 9 } };
  const define = (use: string) => `function used()\nend\n${use}`;

  test.each([
    ["a name in typeof", "used"],
    ["a call in a function in typeof", "function() used(); return 1 end"],
    ["a write in a function in typeof", "function() used = nil; return 1 end"],
  ])("%s", (_, expr) => {
    expect(unused(define(`function _probe(x: typeof(${expr})?)\nend\n`))).toEqual([warning]);
  });

  test.each(PLACES)("a call in %s", (_, place) => {
    expect(unused(define(place("function() used(); return 1 end")))).toEqual([warning]);
  });

  test("a use outside the type keeps it used", () => {
    expect(unused(define("function _probe(x: typeof(used)?)\nused()\nend\n"))).toEqual([]);
  });
});

describe("the same function written as a value", () => {
  test.each([...SILENT_IN_TYPES, ...REPORTED_IN_TYPES])("%s is reported: %s", (code, fn) => {
    expect(codes(`function run()\nlocal x = (${fn})\nprint(x)\nend\n`)).toContain(code);
  });
});

describe("code beside a type keeps its lints", () => {
  test("a same-line statement after a type on the same line", () => {
    const source = `function run()
type T = typeof(function() print(1) print(2); return 1 end); print(3) print(4)
local x: T? = nil
print(x)
end
`;
    expect(starts(source, "SameLineStatement")).toEqual([{ line: 1, character: 70 }]);
  });

  test("an unused global function that a type defines again", () => {
    const source = `function g()
end
type T = typeof(function() function g() end; return 1 end)
`;
    expect(starts(source, "FunctionUnused")).toEqual([{ line: 0, character: 9 }]);
  });
});
