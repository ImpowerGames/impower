import { describe, expect, test, vi } from "vitest";
import { collectLuauLints } from "../../src/compiler/lint/collectLuauLints";
import * as alternatorArms from "../../src/compiler/typecheck/bridge/alternatorArms";
import { testCompiler } from "../engineUnderTest";
import { diagnoseDetailed } from "../luau-conformance/diagnosticTestHarness";

const DEFINITIONS = `define item {
  sharpness = 1
}

`;
const FIRST_LINE = DEFINITIONS.split("\n").length - 1;

const indented = (body: string) => body.replace(/^/gm, "  ");
const inFunction = (body: string) => `function f()\n${indented(body)}\nend\n\nscene start\n  Got {f()}.\nend\n`;
const inScene = (body: string) => `scene start\n  First.\n  & local g = function()\n${indented(indented(body))}\n  end\n  Got {g()}.\nend\n`;

const reported = (script: string) =>
  diagnoseDetailed(DEFINITIONS + script).map(({ range, code, message }) => {
    const { start, end } = range!;
    return `${start.line - FIRST_LINE}:${start.character}-${end.character} ${code}: ${message}`;
  });

const unused = (at: string, name = "T") => `${at} LocalUnused: Variable '${name}' is never used; prefix with '_' to silence`;
const unusedFunction = (at: string, name = "g") => `${at} FunctionUnused: Function '${name}' is never used; prefix with '_' to silence`;
const uninitialized = (at: string, line: number) =>
  `${at} UninitializedLocal: Variable 'T' defined at line ${FIRST_LINE + line} is never initialized or assigned; initialize with 'nil' to silence`;
const shadows = (at: string, line: number) => `${at} LocalShadow: Variable 'T' shadows previous declaration at line ${FIRST_LINE + line}`;

const READS = [
  ["a queue as a value", "local r = queue | T | item end\nreturn r"],
  ["a queue as a statement", "queue\n| display(T)\n| display(2)\nend"],
  ["a queue whose arms take lines of their own", "queue\n|\n  display(T)\n|\n  display(2)\nend"],
  ["a match as a value", "local r = match 1 | 1 => T | 2 => item end\nreturn r"],
  ["a match as a statement", "match 1\n| 1 => display(T)\nend"],
  ["the condition of a match", "local r = match T | 1 => 5 | 2 => 6 end\nreturn r"],
  ["an alternator in another's arm", "local r = queue | shuffle | T | 1 end | 2 end\nreturn r"],
  ["a function in an arm", "local r = queue | function() return T end | 2 end\nreturn r"],
  ["an alternator in a function", "local function g()\n  return queue | T | 2 end\nend\nreturn g()"],
  ["a string's braces in an arm", 'local r = queue | "a {T}" | "b" end\nreturn r'],
  ["a backtick string's braces in an arm", 'local r = queue | `a {T}` | "b" end\nreturn r'],
  ["an alternator in a string's braces", 'return "x {queue | T | 2 end}"'],
  ["an alternator that is assigned", "local r = 0\nr = queue | T | 2 end\nreturn r"],
  ["a field that an arm writes", "queue\n| T.sharpness = 5\n| T.sharpness = 6\nend"],
  ["a block in an arm", "queue\n|\n  if T then\n    display(1)\n  end\n| 2\nend"],
  ["the condition that ends a loop in an arm", "queue\n|\n  repeat\n    display(1)\n  until T\n| 2\nend"],
  ["a property of a definition", "define item.b {\n  sharpness = queue | T | 2 end\n}\nreturn item.b"],
] as const;

describe("a local that only an alternator reads is used", () => {
  test.each(READS)("%s", (_, body) => {
    expect(reported(inFunction(`local T = item\n${body}`))).toEqual([]);
  });

  test.each(READS)("%s, beside a local that nothing reads", (_, body) => {
    expect(reported(inFunction(`local U = item\nlocal T = item\n${body}`))).toEqual([unused("1:8-9", "U")]);
  });

  test("in a function of a scene, after story text", () => {
    expect(reported(inScene("local U = 1\nlocal T = 1\nreturn queue | T | 2 end"))).toEqual([unused("3:10-11", "U")]);
  });

  test("a method of a definition", () => {
    const body = "local U = 1\nlocal T = 1\nlocal r = queue | T | 2 end\nreturn r";
    expect(reported(`define box {\n  declare make = function(self)\n${indented(indented(body))}\n  end\n}\n`)).toEqual([unused("2:10-11", "U")]);
  });

  test("a local function that only an arm calls", () => {
    const body = "local function g() return 1 end\nlocal function h() return 1 end\n";
    expect(reported(inFunction(`${body}return queue | g() | 2 end`))).toEqual([unusedFunction("2:17-18", "h")]);
    expect(reported(inFunction(`${body}queue\n| g()\n| 2\nend`))).toEqual([unusedFunction("2:17-18", "h")]);
  });
});

describe("a local that an alternator does not read is unused", () => {
  test.each([
    ["an arm that assigns it", "queue\n| T = 5\n| T = 6\nend"],
    ["an arm's name", "local r = match 1 | T => 5 | other => 6 end\nreturn r"],
    ["an arm's function with a parameter of the name", "local r = queue | function(T) return T end | 2 end\nreturn r"],
  ])("%s", (_, body) => {
    expect(reported(inFunction(`local T = 1\n${body}`))).toEqual([unused("1:8-9")]);
  });

  test("an arm that declares its own local of the name", () => {
    expect(reported(inFunction("local T = 1\nqueue\n|\n  local T = 5\n  display(T)\n| display(2)\nend"))).toEqual([unused("1:8-9"), shadows("4:10-11", 2)]);
  });

  test("an arm after the one that declares its own local reads the outer one", () => {
    expect(reported(inFunction("local T = 1\nqueue\n|\n  local T = 5\n| display(T)\nend"))).toEqual([unused("4:10-11")]);
  });
});

describe("the locals an arm declares", () => {
  test("one that nothing reads", () => {
    expect(reported(inFunction("queue\n|\n  local T = 5\n  local function g() return 1 end\n| 2\nend"))).toEqual([unused("3:10-11"), unusedFunction("4:19-20")]);
  });

  test("one in a function in an arm is reported once", () => {
    expect(reported(inFunction("local r = queue | function() local T = 1; return 2 end | 2 end\nreturn r"))).toEqual([unused("1:37-38")]);
  });

  test("one that the end of its loop reads", () => {
    expect(reported(inFunction("queue\n|\n  repeat\n    local T = true\n  until T\n| 2\nend"))).toEqual([]);
  });

  test("a loop's variable", () => {
    expect(reported(inFunction("for i = 1, 3 do\n  display(queue | i | 2 end)\nend"))).toEqual([]);
  });
});

describe("a local with no value", () => {
  test("is not reported when an arm assigns it", () => {
    expect(reported(inFunction("local T\nqueue\n| T = 5\n| T = 6\nend\nreturn T"))).toEqual([]);
    expect(reported(inFunction("local T\nqueue\n|\n  local function s() T = 1 end\n  s()\n| 2\nend\nreturn T"))).toEqual([]);
  });

  test("is reported where an arm reads it", () => {
    expect(reported(inFunction("local T\nreturn queue | T | 2 end"))).toEqual([uninitialized("2:17-18", 2)]);
  });

  test("is reported in the arm that declares it", () => {
    expect(reported(inScene("queue\n|\n  local T\n  display(T)\n| 2\nend"))).toEqual([uninitialized("6:14-15", 6)]);
  });
});

describe("a shadowing local", () => {
  test("is reported when only an arm reads it", () => {
    expect(reported(inFunction("local T = 1\ndisplay(T)\ndo\n  local T = 2\n  return queue | T | 2 end\nend"))).toEqual([shadows("4:10-11", 2)]);
  });

  test("is reported when an arm declares it, at its own line in a scene", () => {
    expect(reported(inScene("local T = 1\nqueue\n|\n  local T = 5\n  display(T)\n| 2\nend\nreturn T"))).toEqual([shadows("6:12-13", 4)]);
  });

  test("does not take an arm's read of a local as a use of a global", () => {
    expect(reported(inFunction("queue\n|\n  local T = 5\n  display(T)\n| 2\nend"))).toEqual([]);
  });
});

test("a placeholder is reported where an arm reads it", () => {
  expect(reported(inFunction("local _ = 1\nreturn queue | _ | 2 end"))).toEqual([
    "2:17-18 PlaceholderRead: Placeholder value '_' is read here; consider using a named variable",
  ]);
});

test("the lints read each alternator of a function once, and none where a function has none", () => {
  const readings = (text: string) => {
    const compiler = testCompiler();
    const uri = "inmemory:///main.sd";
    compiler.configure({ files: [{ uri, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
    compiler.compile({ textDocument: { uri } });
    const tree = compiler.documents.tree(uri)!;
    const read = vi.spyOn(alternatorArms, "readAlternatorScopes");
    collectLuauLints(tree, (from, to) => text.slice(from, to));
    const count = read.mock.calls.length;
    read.mockRestore();
    return count;
  };
  expect(readings(inFunction("local T = 1\nreturn T"))).toBe(0);
  expect(readings(inFunction("local T = 1\nlocal a = queue | T | 2 end\nlocal b = queue | T | 2 end\nreturn a + b"))).toBe(2);
});
