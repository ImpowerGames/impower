import { describe, expect, it } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { ChunkStore } from "../../src/program/ChunkStore";
import {
  CONFIG,
  coldSurface,
  divergence,
  posAt,
  surface,
  update,
} from "./incrementalOracleHarness";
import {
  MAIN_URI,
  compileScript,
  describeRoot,
  errorsOf,
  programCompiler,
  recordedScript,
  storyBeats,
} from "./programHarness";
import { coded } from "../reportText";

const MAIN = "file://proj/main.sd";
const A = "file://proj/scripts/a.sd";

const lines = (...text: string[]) => [...text, ""].join("\n");

const menu = lines("store g = 0", "", "scene start", "  & g = api.make()", "  Before.", "end");

const shared =
  "& store api = { make = function() return function() return 2 end end }; function api.f() return function() return 7 end end";

const quiet = <T>(run: () => T): T => {
  const { warn } = console;
  console.warn = () => {};
  try {
    return run();
  } finally {
    console.warn = warn;
  }
};

const bodyLinesIn = (program: SparkProgram, uri: string) => {
  const root = program.chunks!;
  const out: number[] = [];
  for (const seq of root.sequences()) {
    if (seq.uri !== uri || seq.owner < 0) continue;
    for (let entry = 0; entry < seq.arrays.lineStarts.length; entry += 1) {
      out.push(root.lineOf(seq, entry));
    }
  }
  return out.sort((a, b) => a - b);
};

const compiled = (files: Record<string, string>) =>
  quiet(() => programCompiler(files, { seedBuiltinsIntoStory: true }).compile(MAIN).program);

const bodyLines = (text: string) => bodyLinesIn(compiled({ [MAIN]: menu, [A]: text }), A);

const afterInsert = (files: Record<string, string>, uri: string, before: string, insert: string) => {
  const text = files[uri]!;
  const at = text.indexOf(before);
  const edited = text.slice(0, at) + insert + text.slice(at);
  const incremental = quiet(() => {
    const c = programCompiler(files, { seedBuiltinsIntoStory: true });
    c.compile(MAIN);
    c.compiler.updateDocument({
      textDocument: { uri, version: 2 },
      contentChanges: [{ range: { start: posAt(text, at), end: posAt(text, at) }, text: insert }],
    });
    return c.compile(MAIN).program;
  });
  return {
    incremental: bodyLinesIn(incremental, uri),
    cold: bodyLinesIn(compiled({ ...files, [uri]: edited }), uri),
  };
};

const builtWith = (verifyBuilds: boolean, text: string) => {
  const verified = ChunkStore.verifyBuilds;
  ChunkStore.verifyBuilds = verifyBuilds;
  try {
    return quiet(() => compileScript(text).program);
  } finally {
    ChunkStore.verifyBuilds = verified;
  }
};

const inScene = (...body: string[]) =>
  lines("scene start", ...body.map((line) => `  ${line}`), "end");

describe("a function written after a statement on a scene's line", () => {
  it.for([
    ["on the line below", ["& local a = 1", "& local function g() return 2 end"]],
    ["after a semicolon", ["& local a = 1; local function g() return 2 end"]],
    ["after a space", ["& local a = 1 local function g() return 2 end"]],
  ] as const)("runs a local function %s, with build checks on and off", ([, body], context) => {
    const text = inScene(...body, "Value {g()} and {a}.");
    const checked = builtWith(true, text);
    const unchecked = builtWith(false, text);
    expect(errorsOf(checked)).toEqual([]);
    expect(errorsOf(unchecked)).toEqual([]);
    expect(describeRoot(unchecked.chunks!)).toEqual(describeRoot(checked.chunks!));
    const { beats, errors } = quiet(() => storyBeats(recordedScript(text, context)));
    expect({ beats: beats.map((beat) => beat.text.trim()), errors }).toEqual({
      beats: ["Value 2 and 1."],
      errors: [],
    });
  });

  it.each([true, false])("reports a named function as one for the top level, with build checks %s", (verifyBuilds) => {
    const text = inScene("& local a = 1; function g() return 2 end", "Value {g()}.");
    expect(errorsOf(builtWith(verifyBuilds, text))).toContainEqual([
      1,
      coded("declaration-inside-flow", { keyword: "function" }),
    ]);
  });
});

describe("a function written after a semicolon on a script's line", () => {
  it("places every function body on the line when it is the script's first", () => {
    expect(bodyLines(lines(shared))).toEqual([0, 0, 0, 0]);
  });

  it("places every function body on the line when a line is above it", () => {
    expect(bodyLines(lines("store z = 1", shared))).toEqual([1, 1, 1, 1]);
  });

  it("places every function body on the line when the global holds two functions", () => {
    expect(
      bodyLines(
        lines(
          "& store api = { make = function() return 2 end, other = function() return 3 end }; function api.f() return 7 end",
        ),
      ),
    ).toEqual([0, 0, 0]);
  });

  it.each([
    ["before", "& function f() return 1 end; function api.g() return 2 end"],
    ["after", "& function api.g() return 2 end; function f() return 1 end"],
    ["between", "& function api.g() return 2 end; function f() return 1 end; function api.h() return 3 end"],
  ])("places each function body once when a named function is %s a property's", (_, declared) => {
    const functions = declared.split("function ").length - 1;
    expect(bodyLines(lines("store api = {}", declared))).toEqual(Array(functions).fill(1));
  });

  it("keeps its line after an edit adds a line to the global's function above it", () => {
    const script = lines(
      "& store api = {",
      "  make = function()",
      "    return 2",
      "  end",
      "}; function api.f()",
      "  return 7",
      "end",
    );
    expect(afterInsert({ [MAIN]: menu, [A]: script }, A, "    return 2", "    local x = 1\n")).toEqual({
      incremental: [2, 3, 6],
      cold: [2, 3, 6],
    });
  });

  it("keeps its line inside a scene after an edit adds a line to the global's function above it", () => {
    const main = lines(
      "scene start",
      "  if true then",
      "    & store api = {",
      "      make = function()",
      "        return 2",
      "      end",
      "    }; function api.f()",
      "      return 7",
      "    end",
      "  end",
      "  Before.",
      "end",
    );
    const { incremental, cold } = afterInsert({ [MAIN]: main }, MAIN, "        return 2", "        local x = 1\n");
    expect(incremental).toEqual(cold);
    expect(incremental).toContain(8);
  });
});

describe("an edit to one of the functions a semicolon separates", () => {
  const oneLine = "& function f() return 1 end; function g() return 2 end";
  const spread = "& function f()\n  return 1\nend; function g()\n  return 2\nend";
  const besideProperty =
    "store api = {}\n& function f() return 1 end; function api.g() return 2 end";
  const propertyOnly = "store api = {}\n& function api.g() return 2 end";
  const propertySpread =
    "store api = {}\n& function f()\n  return 1\nend; function api.g()\n  return 2\nend";
  const edits: [string, string, string, string][] = [
    ["the first function's body", oneLine, "return 1", "return 10"],
    ["the second function's body", oneLine, "return 2", "return 20"],
    ["the first function's name", oneLine, "function f()", "function h()"],
    ["the second function's parameters", oneLine, "function g()", "function g(a)"],
    ["a third function added", oneLine, "return 2 end", "return 2 end; function h() return 3 end"],
    ["the semicolon spaced apart", oneLine, "1 end;", "1 end  ;"],
    ["a store added after the functions", oneLine, "return 2 end", "return 2 end; store z = 1"],
    ["a store's function added between them", oneLine, "; function g", "; store z = function() return 5 end; function g"],
    ["the second function removed", oneLine, "; function g() return 2 end", ""],
    ["a line added to the first function's body", spread, "  return 1", "  local x = 1\n  return x"],
    ["a line added to the second function's body", spread, "  return 2", "  local x = 2\n  return x"],
    ["a line added above", oneLine, "& function", "store z = 1\n& function"],
    ["the body of a function beside a property's", besideProperty, "return 1", "return 10"],
    ["the body of a property's function", besideProperty, "return 2", "return 20"],
    ["a property's function removed", besideProperty, "; function api.g() return 2 end", ""],
    ["a function beside a property's removed", besideProperty, "function f() return 1 end; ", ""],
    ["a function added beside a property's", propertyOnly, "& function api.g", "& function f() return 1 end; function api.g"],
    ["a line added to a function above a property's", propertySpread, "  return 1", "  local x = 1\n  return x"],
  ];

  it.each(edits)("builds what a cold compile builds: %s", (_, declared, find, insert) => {
    const text = lines(declared, "scene start", "  Got {f()} {g()}.", "end");
    const found = quiet(() => {
      const c = programCompiler({ [MAIN_URI]: text }, CONFIG);
      expect(c.compile().program.chunks).toBeDefined();
      const at = text.indexOf(find);
      const after = update(c.compiler, text, 2, at, at + find.length, insert);
      return divergence(surface(c.compile().program), coldSurface(after));
    });
    expect(found).toBeUndefined();
  }, 60_000);
});
