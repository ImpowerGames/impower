import { describe, expect, it } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "../runtime/runtimeRecordingHarness";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { coded, reportText } from "../reportText";

const MAIN = "file://proj/main.sd";
const STORE = coded("store-inside-function");
const FUNCTION = coded("declaration-inside-flow", { keyword: "function" });
const NAMED = "function g() return 3 end";

const lines = (...text: string[]) => `${text.join("\n")}\n`;

const placementErrors = (source: string): { message: string; text: string }[] => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" }],
  });
  const { program } = compiler.compile({ textDocument: { uri: MAIN } });
  const text = source.split("\n");
  return (program.diagnostics?.[MAIN] ?? [])
    .map((d) => ({
      message: reportText(d),
      text: text[d.range.start.line]!.slice(
        d.range.start.character,
        d.range.end.line === d.range.start.line ? d.range.end.character : undefined,
      ),
    }))
    .filter(({ message }) =>
      /^(?:local-outside-flow|store-inside-flow|store-inside-function|definition-inside-flow|declaration-inside-flow)\b/.test(message),
    );
};

const played = (source: string, context: RecordingContext): { text: string; errors: string[] } => {
  const { story, errorMessages } = makeRuntimeStoryFromSource(source, context);
  const errors = [...errorMessages];
  story.onError = (message: string) => errors.push(message);
  return { text: story.ContinueMaximally(), errors };
};

const START = ["scene start", "  Hi.", "end"];

describe("a store in a function's body", () => {
  it.each<[string, string[]]>([
    ["a top-level function", ["function f()", "  store x = 1", "end", ...START]],
    ["a nested block of a function", ["function f()", "  if true then", "    for i = 1, 2 do", "      store x = 1", "    end", "  end", "end", ...START]],
    ["a function inside a function", ["function f()", "  local function g()", "    store x = 1", "  end", "  g()", "end", ...START]],
    ["a local function in a scene", ["scene start", "  local function f()", "    store x = 1", "  end", "  & f()", "end"]],
    ["a local function in a branch", ["scene start", "  branch b", "    local function f()", "      store x = 1", "    end", "    & f()", "  end", "end"]],
    ["a function a top-level store holds", ["store f = function()", "  store x = 1", "end", ...START]],
    ["a function a scene's local holds", ["scene start", "  local f = function()", "    store x = 1", "  end", "  & f()", "end"]],
    ["a function handed to a call in a scene", ["scene start", "  & pcall(function()", "    store x = 1", "  end)", "end"]],
    ["a define's method", ["define D {", "  function m()", "    store x = 1", "  end", "}", ...START]],
  ])("is an error in %s", (_, source) => {
    expect(placementErrors(lines(...source))).toEqual([{ message: STORE, text: "store x = 1" }]);
  });

  it("is an error in an inline event handler of a layout", () => {
    expect(placementErrors(lines("layout menu {", "  button \"Go\" @click={ store x = 1 }", "}", ...START))).toEqual([
      { message: STORE, text: "store x = 1" },
    ]);
  });

  it.each<[string, string]>([
    ["an assignment", "store --[[ note ]] = 2"],
    ["a call", "store --[[ note ]] (\"de\")"],
  ])("leaves %s to a local named store alone, past a comment", (_, line) => {
    expect(placementErrors(lines("function f()", "  local store = print", `  ${line}`, "end", ...START))).toEqual([]);
  });

  it("is an error where a comment stands before the name", () => {
    expect(placementErrors(lines("function f()", "  store --[[ note ]] x = 1", "end", ...START))).toEqual([
      { message: STORE, text: "store --[[ note ]] x = 1" },
    ]);
  });

  it.each([
    ["on the next line", "  store", "store"],
    ["on the next line, past a comment", "  store -- note", "store -- note"],
  ])("is an error where the name stands %s", (_, opener, text) => {
    expect(placementErrors(lines("function f()", opener, "    x = 1", "end", ...START))).toEqual([{ message: STORE, text }]);
  });

  it("leaves a store with no name yet to the syntax errors", () => {
    expect(placementErrors(lines("function f()", "  store", "  return 1", "end", ...START))).toEqual([]);
  });

  it("leaves a const, a define, a field named store and an assignment in a function alone", () => {
    expect(
      placementErrors(
        lines(
          "store hp = 10",
          "function f()",
          "  const MAX = 10",
          "  define Potion {",
          "    heal = 3",
          "    store = 4",
          "  }",
          "  local t = { store = 5 }",
          "  t.store = 6",
          "  hp = MAX",
          "end",
          ...START,
        ),
      ),
    ).toEqual([]);
  });
});

describe("a named function in an arm of an alternator in story braces", () => {
  const FORMS: [string, string][] = [
    ["cycle", `{cycle | ${NAMED} g() | 2 end}`],
    ["queue", `{queue | ${NAMED} g() | 2 end}`],
    ["match", `{match(1) | 1 => ${NAMED} g() | other => 2 end}`],
  ];
  const PLACES: [string, (braces: string) => string[]][] = [
    ["a scene", (braces) => ["scene start", `  Shown ${braces}.`, "end"]],
    ["a branch", (braces) => ["scene start", "  -> b", "  branch b", `    Shown ${braces}.`, "  end", "end"]],
    ["an if body", (braces) => ["scene start", "  if true then", `    Shown ${braces}.`, "  end", "end"]],
    ["a choice's text", (braces) => ["scene start", "  choose", `    + Go ${braces}`, "      Hi.", "  end", "end"]],
  ];

  it.each(PLACES.flatMap(([place, write]) => FORMS.map(([form, braces]) => [form, place, write(braces)] as const)))(
    "is an error in a %s in %s",
    (_form, _place, source) => {
      expect(placementErrors(lines(...source))).toEqual([{ message: FUNCTION, text: NAMED }]);
    },
  );

  it("stays allowed when it is local, and shows its value", (context) => {
    const source = lines("scene start", `  Shown {cycle | local ${NAMED} g() | 2 end}.`, "end");
    expect(placementErrors(source)).toEqual([]);
    expect(played(source, context)).toEqual({ text: "Shown 3.\n", errors: [] });
  });

  it("stays allowed in a block of a function's body, and shows its value", (context) => {
    const source = lines("function f()", `  return cycle | ${NAMED} g() | 2 end`, "end", "scene start", "  Shown {f()}.", "end");
    expect(placementErrors(source)).toEqual([]);
    expect(played(source, context)).toEqual({ text: "Shown 3.\n", errors: [] });
  });

  it("leaves prose that names a declaration alone", () => {
    expect(placementErrors(lines("scene start", "  The store sells one type of function.", "end"))).toEqual([]);
  });
});
