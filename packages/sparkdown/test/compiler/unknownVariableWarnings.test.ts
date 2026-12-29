import { describe, expect, test } from "vitest";
import { NO_START_SCENE_MESSAGE } from "../../src/compiler/diagnostics/compilerDiagnostics";
import { START_SCENE_CODES } from "../../src/compiler/types/diagnosticTypes";
import { testCompiler } from "../engineUnderTest";
import { diagnosticMessage } from "../luau-conformance/diagnosticTestHarness";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { coded } from "../reportText";

const URI = "inmemory:///main.sd";
const STORE_VARARGS =
  "A `store` is set when the story starts, outside any function, where `...` has no values: give each name its own value, or call a function that returns them";
const DEFINE_VARARGS =
  "A `define` is set when the story starts, outside any function, where `...` has no values: give the property its own value";
const LUAU_VARARGS = "Cannot use '...' outside of a vararg function";
const COMPILE_STOPPED = "The compile stopped at this statement";
const UNKNOWN = "Cannot find variable named `foo`";
const UNKNOWN_CLASS = "Cannot find variable named `Penguin`";
const WARNING = 2;
const ERROR = 1;

type Reported = [range: string, severity: number | undefined, message: string];

const reportsOf = (program: { diagnostics?: Record<string, any[]> }): Reported[] =>
  (program.diagnostics?.[URI] ?? [])
    .filter(
      (d) =>
        !START_SCENE_CODES.has(String(d.code)) &&
        d.severity <= WARNING &&
        !["LocalUnused", "FunctionUnused"].includes(String(d.code)) &&
        diagnosticMessage(d) !== NO_START_SCENE_MESSAGE &&
        !diagnosticMessage(d).startsWith(COMPILE_STOPPED),
    )
    .map((d) => [
      `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character}`,
      d.severity,
      diagnosticMessage(d),
    ]);

const compilerOf = (text: string) => {
  const compiler = testCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" },
    ],
  });
  return compiler;
};

const reports = (text: string) =>
  reportsOf(compilerOf(text).compile({ textDocument: { uri: URI } }).program);

describe("a `store` set to `...`", () => {
  test.each<[string, string, string]>([
    ["in top-level code", "store a4 = 4\nstore a5 = ...\n", "1:11-1:14"],
    ["with further names after it", "store a, b = ...\n", "0:13-0:16"],
    ["as the last of its values", "store a, b = 1, ...\n", "0:16-0:19"],
    ["in a table", "store a = {...}\n", "0:11-0:14"],
    ["in parentheses", "store a = (...)\n", "0:11-0:14"],
    ["after the value it keeps", "store a = 1, ...\n", "0:13-0:16"],
    ["as the first of its values", "store a, b = ..., 1\n", "0:13-0:16"],
  ])("%s gives one error on the `...`", (_name, source, range) => {
    expect(reports(source)).toEqual([[range, ERROR, STORE_VARARGS]]);
  });

  test.each<[string, string, string, string]>([
    ["in a function that takes `...`", "function f(...)\n  store a = ...\n  return 0\nend\n", "1:12-1:15", "1:2-1:15"],
    ["in a function that takes none", "function f()\n  store a = ...\n  return 0\nend\n", "1:12-1:15", "1:2-1:15"],
    ["with a type", "function f(...)\n  store a = ... :: number\n  return a\nend\n", "1:12-1:15", "1:2-1:15"],
    ["in a table in a function that takes none", "function f()\n  store a = {...}\n  return a\nend\n", "1:13-1:16", "1:2-1:17"],
  ])("%s gives one error on the `...`", (_name, source, range, store) => {
    expect(reports(source)).toHaveLength(2);
    expect(reports(source)).toEqual(
      expect.arrayContaining([
        [range, ERROR, STORE_VARARGS],
        [store, ERROR, coded("store-inside-function")],
      ]),
    );
  });
});

describe("a `...` with no values to read", () => {
  test.each<[string, string, string]>([
    ["returned", "function add(x, y) return ... end\n", "0:26-0:29"],
    ["in a table", "function add(x)\n  local z = {...}\n  return z\nend\n", "1:13-1:16"],
    ["in a scene", "scene start()\n  & print(...)\nend\n", "1:10-1:13"],
  ])("%s is reported by Luau's error alone", (_name, source, range) => {
    expect(reports(source)).toEqual([[range, ERROR, LUAU_VARARGS]]);
  });

  test("a const set to it names the `...`", () => {
    expect(reports("const c = ...\n")).toEqual([
      ["0:6-0:7", ERROR, "A const must be initialized to a constant expression; `...` is not a const."],
    ]);
  });

  test.each<[string, string, string]>([
    ["in top-level code", "define character.kit {\n  name = ...\n}\n", "1:9-1:12"],
    ["in a function that takes `...`", "function f(...)\n  define character.kit {\n    name = ...\n  }\nend\n", "2:11-2:14"],
    ["in a function that takes none", "function f()\n  define character.kit {\n    name = ...\n  }\nend\n", "2:11-2:14"],
    ["in a function that takes none, in one that takes it", "function f(...)\n  local g = function()\n    define kit {\n      a = ...\n    }\n    return kit\n  end\n  return g()\nend\n", "3:10-3:13"],
    ["in a table in a table", "define kit {\n  foo = {a = {b = ...}}\n}\n", "1:18-1:21"],
    ["in a nested block", "define kit {\n  foo {\n    a = ...\n  }\n}\n", "2:8-2:11"],
    ["in parentheses", "define character.kit {\n  name = (...)\n}\n", "1:10-1:13"],
    ["in an operation", "define character.kit {\n  name = ... or 1\n}\n", "1:9-1:12"],
    ["in a style", "define style.kit {\n  color = ...\n}\n", "1:10-1:13"],
    ["as a computed key of a style", "define style.kit {\n  [...] = 1\n}\n", "1:3-1:6"],
    ["in the keyframes of an animation", "define animation.kit {\n  keyframes {\n    from { opacity = ... }\n  }\n}\n", "2:21-2:24"],
    ["as a computed key", "define kit {\n  [...] = 1\n}\n", "1:3-1:6"],
    ["as the computed key of a block", "define kit {\n  [...] {\n    a = 1\n  }\n}\n", "1:3-1:6"],
  ])("a define property set to it %s gives one error on the `...`", (_name, source, range) => {
    expect(reports(source)).toEqual([[range, ERROR, DEFINE_VARARGS]]);
  });

  test.each<[string, string]>([
    ["a property", "function f(...)\n  define kit {\n    name = ...\n  }\n  return kit\nend\n"],
    ["a table", "function f(...)\n  define kit {\n    name = {...}\n  }\n  return kit\nend\n"],
  ])("%s of a define with no kind, in a function that takes `...`, reports nothing", (_name, source) => {
    expect(reports(source)).toEqual([]);
  });

  test.each<[string, string, string]>([
    ["a value", "color = ...", DEFINE_VARARGS],
    ["a computed key", "[...] = 1", DEFINE_VARARGS],
    ["a table", "color = {...}", "`...` opens a block, not a table."],
  ])("%s of a style is reported in a function that takes `...` without the builtins too", (_name, property, message) => {
    const compiler = compilerOf(["function f(...)", "  define style.kit {", `    ${property}`, "  }", "end", ""].join("\n"));
    compiler.configure({ useBuiltinsPrelude: false });
    const found = reportsOf(compiler.compile({ textDocument: { uri: URI } }).program).map(([, , text]) => text);
    expect(found.filter((text) => text.includes("`...`"))).toEqual([expect.stringContaining(message)]);
  });

  test.each<[string, string, string]>([
    ["a property", "define character.kit {\n  name = {...}\n}\n", "1:10-1:13"],
    ["a property in a function that takes `...`", "function f(...)\n  define character.kit {\n    name = {...}\n  }\nend\n", "2:12-2:15"],
    ["a style's property", "define style.kit {\n  color = {...}\n}\n", "1:11-1:14"],
  ])("a table holding it in %s is reported once, as an open mark", (_name, source, range) => {
    expect(reports(source)).toEqual([[range, WARNING, expect.stringContaining("`...` opens a block, not a table.")]]);
  });

  test("a line of story reading it in a scene that takes none is reported by Luau's error", () => {
    expect(reports("scene start()\n  Say {...}.\n  -> other(...)\nend\nscene other(a)\n  Hi {a}.\nend\n")).toEqual([
      ["1:7-1:10", ERROR, LUAU_VARARGS],
      ["2:11-2:14", ERROR, LUAU_VARARGS],
    ]);
  });

  test("a line of story reading it in a scene and a branch that take it reports nothing", () => {
    expect(
      reports("scene start()\n  -> two(1)\nend\nscene two(...)\n  Say {...}.\n  -> inner(2)\n  branch inner(x)\n    Say {...}.\n  end\nend\n"),
    ).toEqual([]);
  });

  test("a Luau file reads its own arguments at its top level", () => {
    const compiler = testCompiler();
    const luau = "inmemory:///a.luau";
    compiler.configure({
      files: [
        { uri: URI, type: "script", name: "main", ext: "sd", text: 'run "a.luau"\nscene start()\n  Hi.\nend\n', version: 1, languageId: "sparkdown" },
        { uri: luau, type: "script", name: "a", ext: "luau", text: "local t = {...}\nfunction g() return ... end\nreturn t\n", version: 1, languageId: "luau" },
      ],
    });
    const { program } = compiler.compile({ textDocument: { uri: URI } });
    const found = Object.entries(program.diagnostics ?? {}).flatMap(([uri, list]) =>
      list.filter((d) => diagnosticMessage(d) === LUAU_VARARGS).map((d) => [uri, d.range.start.line]),
    );
    expect(found).toEqual([[luau, 1]]);
  });

  test("a store holding a function that takes `...` reports nothing", () => {
    expect(reports("store pack = function(...) return {...} end\n")).toEqual([]);
  });
});

describe("an unknown name after `new`", () => {
  test.each<[string, string, string]>([
    ["a store", "store p = new Penguin()\n", "0:14-0:21"],
    ["a store without a call", "store p = new Penguin\n", "0:14-0:21"],
    ["a local in a scene", "scene start()\n  local p = new Penguin()\n  Hi.\nend\n", "1:16-1:23"],
    ["a function", "function f()\n  return new Penguin()\nend\n", "1:13-1:20"],
    ["text", "scene start()\n  {new Penguin()}\nend\n", "1:7-1:14"],
  ])("in %s is reported on the name", (_name, source, range) => {
    expect(reports(source)).toEqual([[range, WARNING, UNKNOWN_CLASS]]);
  });

  test("with its kind is reported on the path", () => {
    expect(reports("scene start()\n  {new char.Penguin()}\nend\n")).toEqual([
      ["1:7-1:19", WARNING, "Cannot find item or path named `char.Penguin`"],
    ]);
  });

  test("keeps its place when a line is added above it", () => {
    const compiler = compilerOf("scene start()\n  Hi.\nend\nscene later()\n  {new Penguin()}\nend\n");
    const first = compiler.compile({ textDocument: { uri: URI } }).program;
    expect(reportsOf(first)).toEqual([["4:7-4:14", WARNING, UNKNOWN_CLASS]]);
    compiler.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [
        { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 0 } }, text: "  Hello.\n" },
      ],
    });
    const second = compiler.compile({ textDocument: { uri: URI } }).program;
    expect(reportsOf(second)).toEqual([["5:7-5:14", WARNING, UNKNOWN_CLASS]]);
  });
});

describe("an unknown name read by a `local`", () => {
  test.each<[string, string, string]>([
    ["a scene", "scene start()\n  local x = foo\n  Hello.\nend\n", "1:12-1:15"],
    ["a branch", "scene start()\n  -> first\n  branch first\n    local x = foo\n    Hello.\n  end\nend\n", "3:14-3:17"],
  ])("in %s is reported on the name", (_name, source, range) => {
    expect(reports(source)).toEqual([[range, WARNING, UNKNOWN]]);
  });
});

describe("a branch reading its scene's names", () => {
  const story = (line: string) =>
    [
      "scene start()",
      "  -> outer(1)",
      "end",
      "scene outer(a)",
      "  local k = 5",
      "  -> second(a + 1)",
      "  branch second(n)",
      `    ${line}`,
      "    done",
      "  end",
      "end",
      "",
    ].join("\n");

  test("reports nothing and plays the values", (context) => {
    const { story: played, errorMessages, warningMessages } = makeRuntimeStoryFromSource(
      story("Second {a} {k} {n}."),
      context,
    );
    expect(errorMessages).toEqual([]);
    expect(warningMessages).toEqual([]);
    expect(played.ContinueMaximally()).toBe("Second 1 5 2.\n");
  });

  test("still reports a name no enclosing flow declares", () => {
    expect(reports(story("Second {a} {foo}."))).toEqual([["7:16-7:19", WARNING, UNKNOWN]]);
  });
});
