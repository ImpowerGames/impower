
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { ProgramStory } from "../../src/program/ProgramStory";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import type { RecordingContext } from "../corpus/recordedStory";
import { compileScript, errorsOf, programSession, recordedScript, storyBeats } from "../program/programHarness";
import type { PlayedStory } from "../program/storyRun";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

const quiet = <T>(run: () => T): T => {
  const { warn, error } = console;
  console.warn = console.error = () => {};
  try {
    return run();
  } finally {
    console.warn = warn;
    console.error = error;
  }
};

const played = (story: PlayedStory) => {
  const { beats, errors } = storyBeats(story);
  return { texts: beats.map((b) => b.text.trim()), errors };
};

const shown = (root: ProgramRoot) => played(new ProgramStory(root));

const rootOf = (lines: string[]) =>
  quiet(() => {
    const { program } = compileScript([...lines, ""].join("\n"));
    expect(errorsOf(program)).toEqual([]);
    return program.chunks!;
  });

const run = (lines: string[]) => quiet(() => shown(rootOf(lines)));

const play = (lines: string[], context: RecordingContext) =>
  quiet(() => {
    rootOf(lines);
    return played(recordedScript([...lines, ""].join("\n"), context));
  });

const got = (...texts: string[]) => ({ texts, errors: [] });

const inScene = (lines: string[]) => ["scene start", ...lines.map((line) => `  ${line}`), "end"];

const withStart = (declarations: string[], story: string[]) => [...declarations, ...inScene(story)];

describe("a function written at the top level", () => {
  test.for<[string, string]>([
    ["a store", "store a = 1"],
    ["a const", "const a = 1"],
  ])("reads %s", ([_, decl], context) => {
    expect(play(withStart([decl, "function g()", "  return a", "end"], ["Got {tostring(g())}."]), context)).toEqual(got("Got 1."));
  });

  test("reads and writes a global", (context) => {
    expect(
      play(withStart(["function inc()", "  count = count + 1", "end"], ["count = 0", "& inc()", "& inc()", "Got {count}."]), context),
    ).toEqual(got("Got 2."));
  });

  test("reads the builtin where no local takes its name", (context) => {
    expect(play(withStart(["function lib()", "  return math.abs(-3)", "end"], ["Got {lib()}."]), context)).toEqual(
      got("Got 3."),
    );
  });
});

describe("a local function written in a scene and the scene's local", () => {
  test.for<[string, string]>([
    ["a plain local", "local a = 1"],
    ["an & local", "& local a = 1"],
  ])("reads %s", ([_, decl], context) => {
    expect(play(inScene([decl, "local function g()", "  return a", "end", "Got {tostring(g())}."]), context)).toEqual(
      got("Got 1."),
    );
  });

  test("calls a closure the local holds", (context) => {
    expect(
      play(
        inScene([
          "& local a = 1",
          "& local f = function() return a end",
          "local function g()",
          "  return f()",
          "end",
          "Got {tostring(g())}.",
        ]),
        context,
      ),
    ).toEqual(got("Got 1."));
  });

  test("writes it, in the cell a closure over it shares", (context) => {
    expect(
      play(
        inScene([
          "local a = 1",
          "local f = function() return a end",
          "local function set()",
          "  a = 5",
          "end",
          "& set()",
          "Got {a} {f()}.",
        ]),
        context,
      ),
    ).toEqual(got("Got 5 5."));
  });

  test("reads the scene's local where a block shadows it", (context) => {
    expect(
      play(
        inScene(["local a = 1", "local function g()", "  return a", "end", "if true then", "  local a = 2", "  Got {g()} {a}.", "end"]),
        context,
      ),
    ).toEqual(got("Got 1 2."));
  });

  test("reads it through another function and through recursion", (context) => {
    expect(
      play(
        inScene([
          "local n = 0",
          "local function r(k)",
          "  n = n + 1",
          "  if k > 0 then",
          "    r(k - 1)",
          "  end",
          "  return n",
          "end",
          "local function h()",
          "  return r(3)",
          "end",
          "Got {h()} {n}.",
        ]),
        context,
      ),
    ).toEqual(got("Got 4 4."));
  });

  test("keeps its own local of the name", (context) => {
    expect(
      play(inScene(["local a = 1", "local function g()", "  local a = 3", "  a = a + 1", "  return a", "end", "Got {g()} {a}."]), context),
    ).toEqual(got("Got 4 1."));
  });

  test("passes the local to a closure it makes", (context) => {
    expect(
      play(
        inScene([
          "local a = 1",
          "local function g()",
          "  return function() return a end",
          "end",
          "local h = g()",
          "a = 4",
          "Got {h()}.",
        ]),
        context,
      ),
    ).toEqual(got("Got 4."));
  });

  test.for<[string, string[]]>([
    ["a function", ["local count = 0", "local function inc()", "  count = count + 1", "  return count", "end", "Got {inc()} {count}."]],
    ["a closure", ["local count = 0", "local inc = function() count = count + 1 return count end", "Got {inc()} {count}."]],
    ["a closure in a function", ["local count = 0", "local function g()", "  local inc = function() count = count + 1 return count end", "  return inc()", "end", "Got {g()} {count}."]],
  ])("reads and writes a local named after a stdlib entry in %s", ([_, lines], context) => {
    expect(play(inScene(lines), context)).toEqual(got("Got 1 1."));
  });

  test("reads a local that takes a stdlib namespace's name", (context) => {
    expect(play(inScene(["local math = 7", "local function g()", "  return math", "end", "Got {g()}."]), context)).toEqual(
      got("Got 7."),
    );
  });

  test("calls a method of a local that takes a stdlib namespace's name", (context) => {
    expect(
      play(
        inScene([
          "local table = { nogetn = function() return 1 end }",
          "local function run()",
          "  return table:nogetn()",
          "end",
          "Got {run()}.",
        ]),
        context,
      ),
    ).toEqual(got("Got 1."));
  });

  test("reads it in a variadic function", (context) => {
    expect(
      play(inScene(["local a = 1", "local function g(...)", "  return a + select('#', ...)", "end", "Got {g(1, 2)}."]), context),
    ).toEqual(got("Got 3."));
  });
});

describe("a define's method written at the top level", () => {
  test("reads a store", (context) => {
    expect(
      play(
        withStart(
          ["store a = 1", "define thing {", "  function get()", "    return a", "  end", "}"],
          ["Got {tostring(thing.get())}."],
        ),
        context,
      ),
    ).toEqual(got("Got 1."));
  });
});

describe("a define written in a function", () => {
  const outer = (read: string[]) => [
    "function outer(v)",
    "  local a = v",
    "  function foo()",
    "    return a",
    "  end",
    "  define thing {",
    "    function get()",
    ...read.map((line) => `      ${line}`),
    "    end",
    "  }",
    "  return thing.get()",
    "end",
  ];

  test("has methods that read the function's local", (context) => {
    expect(play(withStart(outer(["return a"]), ["Got {outer(7)}."]), context)).toEqual(got("Got 7."));
  });

  test("has methods that reach the function's local through a call", (context) => {
    expect(play(withStart(outer(["return foo()"]), ["Got {outer(7)}."]), context)).toEqual(got("Got 7."));
  });

  test("gives its methods the locals of each call", (context) => {
    expect(play(withStart(outer(["return a"]), ["Got {outer(1)} {outer(2)} {thing.get()}."]), context)).toEqual(
      got("Got 1 2 2."),
    );
  });

  test("has methods that read nil before the function runs", (context) => {
    expect(play(withStart(outer(["return a"]), ["Got {tostring(thing.get())} {outer(7)}."]), context)).toEqual(
      got("Got nil 7."),
    );
  });

  test("leaves the methods of another define of its name alone", (context) => {
    expect(
      play(
        withStart(
          [
            "define kind {",
            "}",
            "define kind.thing {",
            "  function get()",
            "    return 3",
            "  end",
            "}",
            "function outer(v)",
            "  local a = v",
            "  define thing {",
            "    function get()",
            "      return a",
            "    end",
            "  }",
            "  return new thing():get()",
            "end",
          ],
          ["Before {kind.thing.get()}.", "Got {outer(7)} {kind.thing.get()}."],
        ),
        context,
      ),
    ).toEqual(got("Before 3.", "Got 7 3."));
  });

  test("has methods that keep the function's local across a save and a load", (context) => {
    const lines = withStart(outer(["return a"]), ["First {outer(7)}.", "Second {tostring(thing.get())}."]);
    rootOf(lines);
    const text = [...lines, ""].join("\n");
    const story = recordedScript(text, context);
    story.onError = () => {};
    expect(story.Continue()?.trim()).toBe("First 7.");
    const loaded = recordedScript(text, context);
    loaded.state.LoadJson(story.state.ToJson());
    const { beats, errors } = storyBeats(loaded);
    expect({ texts: beats.map((b) => b.text.trim()), errors }).toEqual(got("Second 7."));
  });
});

describe("a save holding a top-level method value", () => {
  test("loads, and a method whose define reads a scene's local passes its parameters", (context) => {
    const text = readFileSync(join(FIXTURES, "nested-define-method-value.sd"), "utf-8").trimEnd();
    rootOf([text]);
    const story = recordedScript(`${text}\n`, context);
    story.onError = () => {};
    expect(story.Continue()?.trim()).toBe("First.");
    const loaded = recordedScript(`${text}\n`, context);
    loaded.state.LoadJson(story.state.ToJson());
    const { beats, errors } = storyBeats(loaded);
    expect({ texts: beats.map((b) => b.text.trim()), errors }).toEqual(got("Got 7."));
  });
});

describe("a save taken after a local function reached the scene's local", () => {
  test("loads into a fresh game, where the function and a closure still share the local", (context) => {
    const lines = inScene([
      "local a = 1",
      "local f = function() return a end",
      "local function inc()",
      "  a = a + 1",
      "  return a",
      "end",
      "First {inc()} {f()}.",
      "Second {inc()} {f()}.",
    ]);
    rootOf(lines);
    const text = [...lines, ""].join("\n");
    const story = recordedScript(text, context);
    story.onError = () => {};
    expect(story.Continue()?.trim()).toBe("First 2 2.");
    const loaded = recordedScript(text, context);
    loaded.state.LoadJson(story.state.ToJson());
    const { beats, errors } = storyBeats(loaded);
    expect({ texts: beats.map((b) => b.text.trim()), errors }).toEqual(got("Second 3 3."));
  });
});

describe("an incremental compile of a scene's local function", () => {
  test.each([
    ["a read of the local added", "    return 0", "    return a", "Got 1."],
    ["a read of the local removed", "    return a", "    return 0", "Got 0."],
    ["the local added above it", "  local b = 0", "  local b = 0\n  local a = 1", "Got 1."],
    ["the local removed", "  local b = 0\n  local a = 1", "  local b = 0", "Got nil."],
  ])("shows what a cold compile shows after %s", (_, before, after, expected) => {
    const lines = [
      "scene start",
      before.startsWith("    ") ? "  local a = 1" : before,
      "  local function g()",
      before.startsWith("    ") ? before : "    return a",
      "  end",
      "  Got {tostring(g())}.",
      "end",
      "",
    ];
    const session = programSession(lines.join("\n"));
    const root = session.edit(before, after);
    const cold = run([session.text]);
    expect(quiet(() => shown(root))).toEqual(cold);
    expect(cold.texts).toEqual([expected]);
  });
});
