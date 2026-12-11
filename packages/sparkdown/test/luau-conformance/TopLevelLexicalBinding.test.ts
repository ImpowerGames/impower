import { describe, expect, test } from "vitest";
import { ProgramStory } from "../../src/program/ProgramStory";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import type { RecordingContext } from "../corpus/recordedStory";
import {
  compileScript,
  errorsOf,
  programCompiler,
  programSession,
  recordedScript,
  storyBeats,
} from "../program/programHarness";
import type { PlayedStory } from "../program/storyRun";
import { programListing } from "../programListing";

const LOCAL_PLACEMENT =
  "local declaration must be inside a scene, branch or function; use store or const at the top level";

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

const storyOf = (lines: string[], context: RecordingContext) => {
  rootOf(lines);
  return recordedScript([...lines, ""].join("\n"), context);
};

const play = (lines: string[], context: RecordingContext) => quiet(() => played(storyOf(lines, context)));

const got = (...texts: string[]) => ({ texts, errors: [] });

const inScene = (lines: string[]) => ["scene start", ...lines.map((line) => `  ${line}`), "end"];

describe("a function written at the top level", () => {
  test("reads the global, not a scene's local of the name", (context) => {
    expect(
      play(["function g()", "  return a", "end", "scene start", "  local a = 5", "  Got {tostring(g())}.", "end"], context),
    ).toEqual(got("Got nil."));
  });

  test("reads the global, not the variable of a loop that is running", (context) => {
    expect(
      play(["function g()", "  return i", "end", ...inScene(["for i = 1, 1 do", "  Got {tostring(g())}.", "end"])], context),
    ).toEqual(got("Got nil."));
  });

  test("reads the global, not the local of an if that is running", (context) => {
    expect(
      play(
        [
          "function g()",
          "  return a",
          "end",
          ...inScene(["if true then", "  local a = 5", "  Got {tostring(g())}.", "end"]),
        ],
        context,
      ),
    ).toEqual(got("Got nil."));
  });

  test("reads the builtin, not a scene's local of a stdlib name", (context) => {
    expect(
      play(
        [
          "function g()",
          "  return type(print)",
          "end",
          "scene start",
          "  local print = 3",
          "  Got {g()}.",
          "end",
        ],
        context,
      ),
    ).toEqual(got("Got function."));
  });
});

describe("a local function written in a scene", () => {
  test("keeps the local it is written after when a later local of the name is declared", (context) => {
    expect(
      play(
        inScene([
          "local a = 1",
          "local c = function() return a end",
          "local function g()",
          "  return a",
          "end",
          "Before {g()} {c()}.",
          "local a = 2",
          "After {g()} {c()} {a}.",
        ]),
        context,
      ),
    ).toEqual(got("Before 1 1.", "After 1 1 2."));
  });

  test("writes the local it is written after, in the cell a closure over it shares", (context) => {
    expect(
      play(
        inScene([
          "local a = 1",
          "local c = function() return a end",
          "local function set(v)",
          "  a = v",
          "end",
          "local a = 2",
          "& set(5)",
          "Got {c()} {a}.",
        ]),
        context,
      ),
    ).toEqual(got("Got 5 2."));
  });

  test("reads a local declared on its line after a comment", (context) => {
    expect(
      play(inScene(["local a = 1 --[[c]] local function g() return a end", "Got {tostring(g())}."]), context),
    ).toEqual(got("Got 1."));
  });

  test("reads the global for a local declared below it", (context) => {
    expect(
      play(inScene(["local function g()", "  return a", "end", "local a = 1", "Got {tostring(g())}."]), context),
    ).toEqual(got("Got nil."));
  });

  test("reads its scene's local, not another scene's local of the name", (context) => {
    expect(
      play(
        [
          "scene start",
          "  local a = 1",
          "  local function g()",
          "    return a",
          "  end",
          "  -> T(g)",
          "end",
          "scene T(h)",
          "  local a = 5",
          "  Got {h()} {a}.",
          "end",
        ],
        context,
      ),
    ).toEqual(got("Got 1 5."));
  });

  test("reads the scene's local, not the local of an if that shadows it", (context) => {
    expect(
      play(inScene(["local a = 1", "local function g()", "  return a", "end", "if true then", "  local a = 5", "  Got {g()} {a}.", "end"]), context),
    ).toEqual(got("Got 1 5."));
  });

  test("reads the builtin for a stdlib-named local declared below it", (context) => {
    expect(
      play(inScene(["local function g()", "  return type(print)", "end", "local print = 5", "Got {g()}."]), context),
    ).toEqual(got("Got function."));
  });

  test.for<[string, string[]]>([
    [
      "scene",
      ["scene start", "  -> S(5)", "end", "scene S(x)", "  local function g()", "    return x", "  end", "  local x = 7", "  Got {g()} {x}.", "end"],
    ],
    [
      "branch",
      ["scene start", "  -> B(5)", "  branch B(x)", "    local function g()", "      return x", "    end", "    local x = 7", "    Got {g()} {x}.", "  end", "end"],
    ],
  ])("written in a %s, keeps its parameter when a later local of the name is declared", ([_, lines], context) => {
    expect(play(lines, context)).toEqual(got("Got 5 7."));
  });

  test("keeps the scene's local where a choice's body declares the name", (context) => {
    const story = storyOf(
      inScene([
        "local x = 1",
        "local function g()",
        "  return x",
        "end",
        "choose",
        "  + Go",
        "    local x = 3",
        "    Got {g()} {x}.",
        "end",
      ]),
      context,
    );
    quiet(() => storyBeats(story));
    story.ChooseChoiceIndex(0);
    const { beats, errors } = quiet(() => storyBeats(story));
    expect({ texts: beats.map((b) => b.text.trim()), errors }).toEqual(got("Go", "Got 1 3."));
  });

  test("keeps its scene's local where a scene of another script declares the name", (context) => {
    const files = {
      "inmemory:///main.sd": ["scene start", "  local x = 1", "  local function g()", "    return x", "  end", "  -> S(g)", "end", ""].join("\n"),
      "inmemory:///other.sd": ["scene S(g)", "  local x = 5", "  Got {g()} {x}.", "end", ""].join("\n"),
    };
    const { program } = quiet(() => programCompiler(files).compile());
    expect(errorsOf(program)).toEqual([]);
    expect(quiet(() => played(recordedScript(files, context)))).toEqual(got("Got 1 5."));
  });

  test("reads the scene's parameter", (context) => {
    expect(
      play(["scene start", "  -> S(5)", "end", "scene S(x)", "  local function g()", "    return x", "  end", "  Got {tostring(g())}.", "end"], context),
    ).toEqual(got("Got 5."));
  });

  test("reads the scene's local declared above it, not the store of its name", (context) => {
    expect(
      play(["store a = 1", ...inScene(["local a = 5", "local function g()", "  return a", "end", "Got {g()}."])], context),
    ).toEqual(got("Got 5."));
  });
});

describe("a define's method written in a scene's local function", () => {
  test("reads the scene's local the function is written after", (context) => {
    expect(
      play(
        inScene([
          "local x = 3",
          "local function install()",
          "  define thing with",
          "    function get()",
          "      return x",
          "    end",
          "  end",
          "end",
          "local x = 4",
          "& install()",
          "Got {tostring(thing.get())} {x}.",
        ]),
        context,
      ),
    ).toEqual(got("Got 3 4."));
  });
});

describe("a define's method written at the top level", () => {
  test("reads the global, not a scene's local of the name", (context) => {
    expect(
      play(
        [
          "define thing with",
          "  function get()",
          "    return a",
          "  end",
          "end",
          ...inScene(["local a = 1", "Got {tostring(thing.get())}."]),
        ],
        context,
      ),
    ).toEqual(got("Got nil."));
  });
});

describe("a closure written in the root frame", () => {
  test("reads the store where another scene declared a local of the name before it was built", (context) => {
    expect(
      play(
        [
          "store a = 1",
          "scene start",
          "  local a = 5",
          "  -> T",
          "end",
          "scene T",
          "  local f = function() return a end",
          "  Got {f()} {a}.",
          "end",
        ],
        context,
      ),
    ).toEqual(got("Got 1 1."));
  });

  test("reads the global, not a local another scene left in the scope", (context) => {
    expect(
      play(
        [
          "scene start",
          "  local a = 5",
          "  -> T",
          "end",
          "scene T",
          "  local f = function() return a end",
          "  Got {tostring(f())}.",
          "end",
        ],
        context,
      ),
    ).toEqual(got("Got nil."));
  });

  test("reads a local of the choose block's preamble from a choice's body", (context) => {
    const story = storyOf(
      [
        "scene start",
        "  choose",
        "    local x = 3",
        "    + Go",
        "      local f = function() return x end",
        "      Got {tostring(f())} {x}.",
        "  end",
        "end",
      ],
      context,
    );
    quiet(() => storyBeats(story));
    story.ChooseChoiceIndex(0);
    const { beats, errors } = quiet(() => storyBeats(story));
    expect({ texts: beats.map((b) => b.text.trim()), errors }).toEqual(got("Go", "Got 3 3."));
  });

  test("reads a local declared on its `&` line after a `;`", (context) => {
    expect(
      play(inScene(["& local a = 1; local g = function() return a end", "Got {tostring(g())}."]), context),
    ).toEqual(got("Got 1."));
  });

  test("writes a local declared on its `&` line", (context) => {
    expect(play(inScene(["& local a = 1; local g = function() a = 5 end", "& g()", "Got {a}."]), context)).toEqual(
      got("Got 5."),
    );
  });

  test.for<[string, string]>([
    ["a store", "store a = 0"],
    ["a const", "const a = 0"],
    ["a top-level function", "function a() return 0 end"],
    ["nothing", "store other = 0"],
  ])("keeps the scene's local over %s of its name across the scene's next run", ([_, decl], context) => {
    expect(
      play(
        [
          decl,
          "store fs = {}",
          "scene start",
          "  -> S(1)",
          "end",
          "scene S(v)",
          "  local a = v",
          "  & fs[v] = function() return a end",
          "  if v == 1 then",
          "    -> S(2)",
          "  end",
          "  Got {fs[1]()} {fs[2]()} {a}.",
          "end",
        ],
        context,
      ),
    ).toEqual(got("Got 1 2 2."));
  });

  test("keeps the cell it kept across a save taken as its call enters", () => {
    const story = new ProgramStory(
      rootOf([
        "store a = 0",
        "store fs = {}",
        "scene start",
        "  -> S(1)",
        "end",
        "scene S(v)",
        "  local a = v",
        "  & fs[v] = function() return a end",
        "  if v == 1 then",
        "    -> S(2)",
        "  end",
        "  Ready.",
        "  local result = fs[1]()",
        "  Got {result} {fs[2]()}.",
        "end",
      ]),
    );
    story.onError = () => {};
    story.keepBeatSnapshots = true;
    expect(quiet(() => story.Continue())?.trim()).toBe("Ready.");
    const frames = () => (story as any).state.callStack.elements.length as number;
    for (let step = 0; frames() < 2 && step < 10000; step += 1) {
      quiet(() => story.ContinueAsync());
    }
    expect(frames()).toBe(2);
    quiet(() => story.toSave());
    expect(quiet(() => story.Continue())?.trim()).toBe("Got 1 2.");
  });

  test("keeps a scene's stdlib-named local across the scene's next run", (context) => {
    expect(
      play(
        [
          "store fs = {}",
          "scene start",
          "  -> S(1)",
          "end",
          "scene S(v)",
          "  local print = v",
          "  & fs[v] = function() return print end",
          "  if v == 1 then",
          "    -> S(2)",
          "  end",
          "  Got {fs[1]()} {fs[2]()}.",
          "end",
        ],
        context,
      ),
    ).toEqual(got("Got 1 2."));
  });

  test.for<[string, string[], string[], string[]]>([
    ["a numeric loop's variable over a redeclared local of the scene", ["local a = 1", "for a = 2, 2 do"], ["local a = 3"], []],
    ["a generic loop's variable over a redeclared local of the scene", ["local a = 1", "for _, a in {2} do"], ["local a = 3"], []],
    ["a numeric loop's variable where only a scene below declares the name", ["for a = 2, 2 do"], [], ["scene T", "  local a = 9", "end"]],
  ])("reads %s", ([_, header, after, below], context) => {
    expect(
      play([...inScene([...header, "  local f = function() return a end", "  Got {f()}.", "end", ...after]), ...below], context),
    ).toEqual(got("Got 2."));
  });

  test.for<[string, string]>([
    ["numeric", "for print = 2, 2 do"],
    ["generic", "for _, print in {2} do"],
  ])("reads a %s loop's stdlib-named variable", ([_, header], context) => {
    expect(
      play(inScene([header, "  local f = function() return print end", "  Got {tostring(f())}.", "end"]), context),
    ).toEqual(got("Got 2."));
  });

  test("reads a stdlib-named local an if block declares above it", (context) => {
    expect(
      play(inScene(["if true then", "  local print = 2", "  local f = function() return print end", "  Got {tostring(f())}.", "end"]), context),
    ).toEqual(got("Got 2."));
  });

  test.for<[string, string[]]>([
    ["an elseif", ["if false then", "  local print = 2", "elseif true then", "  local f = function() return type(print) end", "  Got {f()}.", "end"]],
    ["an else", ["if false then", "  local print = 2", "else", "  local f = function() return type(print) end", "  Got {f()}.", "end"]],
    ["the first arm", ["if true then", "  local f = function() return type(print) end", "  Got {f()}.", "else", "  local print = 2", "end"]],
  ])("reads the builtin for a stdlib name another arm declares, in %s", ([_, lines], context) => {
    expect(play(inScene(lines), context)).toEqual(got("Got function."));
  });

  test.for<[string, string]>([
    ["numeric", "for a = 2, 2 do"],
    ["generic", "for _, a in {2} do"],
  ])("reads an `&` line's %s loop's variable, and the scene's local after the loop", ([_, header], context) => {
    expect(
      play(
        [
          "store fs = {}",
          ...inScene([
            "local a = 1",
            `& ${header} fs[1] = function() return a end end; fs[2] = function() return a end`,
            "local a = 3",
            "Got {fs[1]()} {fs[2]()}.",
          ]),
        ],
        context,
      ),
    ).toEqual(got("Got 2 1."));
  });

  test.for<[string, string[]]>([
    ["an `if`", ["if true then", "  local a = 2", "  & f = function() return a end", "end"]],
    ["an `elseif`", ["if false then", "elseif true then", "  local a = 2", "  & f = function() return a end", "end"]],
    ["an `else`", ["if false then", "else", "  local a = 2", "  & f = function() return a end", "end"]],
    ["a `do` block", ["do", "  local a = 2", "  & f = function() return a end", "end"]],
    ["a numeric `for` loop", ["for a = 2, 2 do", "  & f = function() return a end", "end"]],
    ["a generic `for` loop", ["for _, a in {2} do", "  & f = function() return a end", "end"]],
    ["a `while` loop", ["while true do", "  local a = 2", "  & f = function() return a end", "  break", "end"]],
    ["a `repeat` loop", ["repeat", "  local a = 2", "  & f = function() return a end", "until true"]],
    ["an `&` line's `for` loop", ["& for a = 2, 2 do f = function() return a end end"]],
    ["an `&` line's `while` loop", ["& while true do local a = 2 f = function() return a end break end"]],
  ])("written inside %s, reads the block's local by name", ([_, block], context) => {
    expect(
      play(["store f = nil", ...inScene(["local a = 1", ...block, "local a = 3", "Got {f()}."])], context),
    ).toEqual(got("Got 2."));
  });

  test("written after a block's end on the same line, reads the global", (context) => {
    expect(
      play(
        [
          "store f = nil",
          "scene start",
          "  local a = 9",
          "  -> S",
          "end",
          "scene S",
          "  & if true then end f = function() return a end",
          "  Got {tostring(f())}.",
          "end",
        ],
        context,
      ),
    ).toEqual(got("Got nil."));
  });

  test.for<[string, string[]]>([
    ["a numeric loop variable's type annotation", ["for i: typeof(a) = 2, 2 do", "  & f = function() return a end", "end"]],
    ["a generic loop variable's type annotation", ["for _, i: typeof(a) in {2} do", "  & f = function() return a end", "end"]],
    ["a local of the `if` arm before the `else`", ["if false then", "  local a = 2", "else", "  & f = function() return a end", "end"]],
    ["a local of the `if` arm before the `elseif`", ["if false then", "  local a = 2", "elseif true then", "  & f = function() return a end", "end"]],
    ["a local of an `&` line's `if` arm before the `else`", ["& if false then local a = 2 else f = function() return a end end"]],
  ])("reads the global past %s (Luau: Got nil., I-1468)", ([_, body], context) => {
    expect(
      play(
        [
          "store f = nil",
          "scene start",
          "  local a = 9",
          "  -> S",
          "end",
          "scene S",
          ...body.map((line) => `  ${line}`),
          "  Got {tostring(f())}.",
          "end",
        ],
        context,
      ),
    ).toEqual(got("Got nil."));
  });

  test.for<[string, string[]]>([
    ["a narrative `while` loop's condition", ["while a == 9 do", "  & f = function() return a end", "  break", "end"]],
    ["an `&` line's `while` loop's condition", ["& while a == 9 do f = function() return a end break end"]],
  ])("reads the global in %s", ([_, body], context) => {
    expect(
      play(
        [
          "store f = nil",
          "scene start",
          "  local a = 9",
          "  -> S",
          "end",
          "scene S",
          ...body.map((line) => `  ${line}`),
          "  Got {tostring(f)}.",
          "end",
        ],
        context,
      ),
    ).toEqual(got("Got nil."));
  });

  test("reads the global past a local of another choice of a `choose` in an `if` (Luau: Got nil., I-1468)", (context) => {
    const story = storyOf(
      [
        "store f = nil",
        "scene start",
        "  local a = 9",
        "  -> S",
        "end",
        "scene S",
        "  if true then",
        "    choose",
        "      + One",
        "        local a = 2",
        "      + Two",
        "        & f = function() return a end",
        "    end",
        "  end",
        "  Got {tostring(f())}.",
        "end",
      ],
      context,
    );
    quiet(() => storyBeats(story));
    story.ChooseChoiceIndex(1);
    const { beats, errors } = quiet(() => storyBeats(story));
    expect({ texts: beats.map((b) => b.text.trim()), errors }).toEqual(got("Two", "Got nil."));
  });

  test("reads a local of the choice body it is written in, though another scene declares the name", (context) => {
    const story = storyOf(
      [
        "scene Other",
        "  local x = 9",
        "end",
        "scene start",
        "  choose",
        "    + Go",
        "      local x = 3",
        "      local f = function() return x end",
        "      Got {tostring(f())}.",
        "  end",
        "end",
      ],
      context,
    );
    quiet(() => storyBeats(story));
    story.ChooseChoiceIndex(0);
    const { beats, errors } = quiet(() => storyBeats(story));
    expect({ texts: beats.map((b) => b.text.trim()), errors }).toEqual(got("Go", "Got 3."));
  });

  test("reads a local of the choice body it is written in", (context) => {
    const story = storyOf(
      [
        "scene start",
        "  choose",
        "    + Go",
        "      local x = 3",
        "      local f = function() return x end",
        "      Got {tostring(f())}.",
        "  end",
        "end",
      ],
      context,
    );
    quiet(() => storyBeats(story));
    story.ChooseChoiceIndex(0);
    const { beats, errors } = quiet(() => storyBeats(story));
    expect({ texts: beats.map((b) => b.text.trim()), errors }).toEqual(got("Go", "Got 3."));
  });

  test("reads the parameter of the scene it is written in", (context) => {
    expect(
      play(["scene start", "  -> S(5)", "end", "scene S(x)", "  local f = function() return x end", "  Got {tostring(f())}.", "end"], context),
    ).toEqual(got("Got 5."));
  });

  test("reads the parameter of the branch it is written in", (context) => {
    expect(
      play(
        [
          "scene start",
          "  -> B(7)",
          "  branch B(y)",
          "    local f = function() return y end",
          "    Got {tostring(f())}.",
          "  end",
          "end",
        ],
        context,
      ),
    ).toEqual(got("Got 7."));
  });

  test("reads a stdlib-named local declared above it", (context) => {
    expect(
      play(inScene(["local print = 5", "local f = function() return print end", "Got {f()}."]), context),
    ).toEqual(got("Got 5."));
  });

  test("reads the builtin for a stdlib-named local declared below it", (context) => {
    expect(
      play(inScene(["local f = function() return type(print) end", "local print = 5", "Got {f()}."]), context),
    ).toEqual(got("Got function."));
  });

  test.for<[string, string]>([
    ["a store", "store a = 1"],
    ["a const", "const a = 1"],
  ])("reads a scene's local that shadows %s of its name", ([_, decl], context) => {
    expect(
      play([decl, "scene start", "  local a = 2", "  local f = function()", "    return a", "  end", "  Got {tostring(f())}.", "end"], context),
    ).toEqual(got("Got 2."));
  });

  test("written before the scene's local, reads the store", (context) => {
    expect(
      play(["store a = 1", "scene start", "  local f = function()", "    return a", "  end", "  local a = 2", "  Got {tostring(f())}.", "end"], context),
    ).toEqual(got("Got 1."));
  });

  test("reads a scene's local that shadows a top-level function of its name", (context) => {
    expect(
      play(["function a()", "  return 1", "end", ...inScene(["local a = 2", "local f = function()", "  return a", "end", "Got {tostring(f())}."])], context),
    ).toEqual(got("Got 2."));
  });

  test("written before that local, reads the function", (context) => {
    expect(
      play(["function a()", "  return 1", "end", ...inScene(["local f = function()", "  return a()", "end", "local a = 2", "Got {tostring(f())}."])], context),
    ).toEqual(got("Got 1."));
  });

  test("of a local function, reads what the function reads", (context) => {
    expect(
      play(
        [
          "function a()",
          "  return 1",
          "end",
          ...inScene([
            "local a = 2",
            "local function g()",
            "  return function() return a end",
            "end",
            "Got {tostring(g()())}.",
          ]),
        ],
        context,
      ),
    ).toEqual(got("Got 2."));
  });
});

describe("a top-level local beside a store of its name", () => {
  test("is a compile error", () => {
    const { program } = quiet(() => compileScript(["store a = 1", "local a = 2", "scene start", "  Hi.", "end", ""].join("\n")));
    expect(errorsOf(program).map(([, message]) => message)).toEqual([LOCAL_PLACEMENT]);
  });
});

describe("a save taken after a local function wrote a local redeclared after it", () => {
  test("loads into a fresh game, where the function and a closure still share the local", (context) => {
    const lines = inScene([
      "local a = 1",
      "local f = function() return a end",
      "local function inc()",
      "  a = a + 1",
      "  return a",
      "end",
      "local a = 10",
      "First {inc()} {f()} {a}.",
      "Second {inc()} {f()} {a}.",
    ]);
    rootOf(lines);
    const text = [...lines, ""].join("\n");
    const story = recordedScript(text, context);
    story.onError = () => {};
    expect(story.Continue()?.trim()).toBe("First 2 2 10.");
    const loaded = recordedScript(text, context);
    loaded.state.LoadJson(story.state.ToJson());
    const { beats, errors } = storyBeats(loaded);
    expect({ texts: beats.map((b) => b.text.trim()), errors }).toEqual(got("Second 3 3 10."));
  });
});

describe("an incremental compile", () => {
  const base = [
    "store b = 0",
    "scene start",
    "  local a = 1",
    "  local function g()",
    "    return a",
    "  end",
    "  local f = function() return a end",
    "  local a = 3",
    "  Hi.",
    "  Got {tostring(g())} {tostring(f())} {a}.",
    "end",
    "",
  ].join("\n");

  const expectCold = (edits: [string, string][], expected: string[]) => {
    const session = programSession(base);
    let root = session.root;
    for (const [before, after] of edits) {
      root = session.edit(before, after);
    }
    const cold = run([session.text]);
    expect(quiet(() => shown(root))).toEqual(cold);
    expect(programListing(root)).toEqual(programListing(rootOf([session.text])));
    expect(cold.texts).toEqual(expected);
  };

  test("shows what a cold compile shows with a local of the name inserted above the readers", () => {
    expectCold([["  local a = 1", "  local a = 1\n  local a = 2"]], ["Hi.", "Got 2 2 3."]);
  });

  test("shows what a cold compile shows with the local the readers read removed", () => {
    expectCold([["  local a = 1\n", ""]], ["Hi.", "Got nil nil 3."]);
  });

  test("shows what a cold compile shows with the local the readers read moved below them", () => {
    expectCold(
      [["  local a = 1\n", ""], ["  local a = 3", "  local a = 1\n  local a = 3"]],
      ["Hi.", "Got nil nil 3."],
    );
  });

  test("shows what a cold compile shows with the readers' local declared once, then twice", () => {
    expectCold(
      [["  local a = 3\n", ""], ["  Hi.", "  local a = 9"]],
      ["Got 1 1 9."],
    );
  });

  test("shows what a cold compile shows with a parameter of the name added to the reader's scene", () => {
    const session = programSession(
      ["scene start", "  -> S", "end", "scene S", "  local f = function() return a end", "  Got {tostring(f())}.", "end", ""].join("\n"),
    );
    session.edit("-> S", "-> S(9)");
    const root = session.edit("scene S", "scene S(a)");
    const cold = run([session.text]);
    expect(quiet(() => shown(root))).toEqual(cold);
    expect(programListing(root)).toEqual(programListing(rootOf([session.text])));
    expect(cold.texts).toEqual(["Got 9."]);
  });

  test("shows what a cold compile shows with a later local of the name added, then removed", () => {
    expectCold(
      [["  Hi.", "  local a = 9"], ["  local a = 9", "  Hi."]],
      ["Hi.", "Got 1 1 3."],
    );
  });
});
