import { describe, expect, it } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { posAt } from "./incrementalOracleHarness";
import { ChunkStore } from "../../src/program/ChunkStore";
import {
  compileScript,
  describeRoot,
  errorsOf,
  programCompiler,
  recordedScript,
  storyBeats,
} from "./programHarness";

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
      "function declaration must be at the top level",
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
