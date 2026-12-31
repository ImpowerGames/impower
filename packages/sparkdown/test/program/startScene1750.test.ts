import { describe, expect, it, vi } from "vitest";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import { errorsOf, programCompiler, recordedScript, storyRun, warningsOf, type RecordingContext } from "./programHarness";
import { isCoded } from "../reportText";

const ROOT = "file://proj/";
const MAIN = `${ROOT}main.sd`;
const OTHER = `${ROOT}scripts/opening.sd`;
const HELPERS = `${ROOT}helpers.sdm`;
const STEP = `${ROOT}step.sdm`;

const quiet = <T>(run: () => T): T => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return run();
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
};

const lines = (...text: string[]) => [...text, ""].join("\n");

const compiledRoot = (texts: Record<string, string>) => {
  const { program } = quiet(() => programCompiler(texts).compile(MAIN));
  expect(errorsOf(program)).toEqual([]);
  return program.chunks!;
};

const storyOf = (context: RecordingContext, texts: Record<string, string>) => {
  compiledRoot(texts);
  return recordedScript(
    Object.fromEntries(Object.entries(texts).map(([uri, text]) => [`inmemory:///${uri.slice(ROOT.length)}`, text])),
    context,
  );
};

const beatsOf = (story: Parameters<typeof storyRun>[0], from?: string) => {
  const run = quiet(() => storyRun(story, [], { from }));
  expect(run.errors).toEqual([]);
  return run.beats.map((beat) => beat.text);
};

describe("the start of the story", () => {
  it("begins in a start scene another script declares, not at main's first scene", (context) => {
    const story = storyOf(context, {
      [MAIN]: lines("scene forest", "  The forest.", "end"),
      [OTHER]: lines("scene start", "  The gate.", "  -> forest", "end"),
    });
    expect(beatsOf(story)).toEqual(["The gate.\n", "The forest.\n"]);
  });

  const counted = {
    [MAIN]: lines(
      "scene start",
      "  Visits {count.visits(-> start)}, turns {count.turns(-> start)}.",
      "end",
    ),
  };

  it("counts start as entered when the story starts there", (context) => {
    expect(beatsOf(storyOf(context, counted))).toEqual(["Visits 1, turns 0.\n"]);
  });

  it("counts start once when a reset is followed by a jump into it", (context) => {
    const story = storyOf(context, counted);
    story.ResetState();
    expect(beatsOf(story, "start")).toEqual(["Visits 1, turns 0.\n"]);
  });

  it("does not enter the first branch of a start scene that opens with one", (context) => {
    const story = storyOf(context, {
      [MAIN]: lines(
        "scene start",
        "  branch opening",
        "    The opening, {count.visits(-> start)}.",
        "  end",
        "end",
      ),
    });
    expect(beatsOf(story)).toEqual([]);
  });

  it("gives start's locals the scene's scope", (context) => {
    const story = storyOf(context, {
      [MAIN]: lines(
        "scene start",
        "  local n = 2",
        "  if n > 1 then",
        "    local m = n * 2",
        "    Inner {m}.",
        "  end",
        "  Outer {n}.",
        "end",
      ),
    });
    expect(beatsOf(story)).toEqual(["Inner 4.\n", "Outer 2.\n"]);
  });

  const branchFirst = {
    [MAIN]: lines(
      "function helper() return 7 end",
      "scene start",
      "  -> opening",
      "  branch opening",
      "    The opening, {count.visits(-> start)}.",
      "  end",
      "end",
    ),
  };

  it("still enters start after a save of the state before its first step", (context) => {
    const plain = storyOf(context, counted);
    quiet(() => plain.state.toJson());
    expect(beatsOf(plain)).toEqual(["Visits 1, turns 0.\n"]);
    const story = storyOf(context, branchFirst);
    quiet(() => story.state.toJson());
    expect(beatsOf(story)).toEqual(["The opening, 1.\n"]);
  });

  it("enters start from a load of a save of the state before its first step", (context) => {
    for (const texts of [counted, branchFirst]) {
      const save = quiet(() => storyOf(context, texts).state.toJson());
      const story = storyOf(context, texts);
      quiet(() => story.state.LoadJson(save));
      expect(beatsOf(story)).toEqual(
        texts === counted ? ["Visits 1, turns 0.\n"] : ["The opening, 1.\n"],
      );
    }
  });

  it("still enters start after the host evaluates a function before its first step", (context) => {
    const story = storyOf(context, branchFirst);
    expect(quiet(() => story.EvaluateFunction("helper"))).toBe(7);
    expect(beatsOf(story)).toEqual(["The opening, 1.\n"]);
  });
});

describe("a top-level declaration after a scene", () => {
  it("writes a member function with the declarations, not in the scene above it", (context) => {
    const story = storyOf(context, {
      [MAIN]: lines(
        "store api = {}",
        "scene unused",
        "  Unused.",
        "end",
        "function api.f() return 3 end",
        "scene start",
        "  Answer {api.f()}.",
        "end",
      ),
    });
    expect(beatsOf(story)).toEqual(["Answer 3.\n"]);
  });

  it("writes another script's member function after a scene with the declarations", (context) => {
    const story = storyOf(context, {
      [MAIN]: lines("store api = {}", "scene start", "  Answer {api.f()}.", "end"),
      [OTHER]: lines("scene unused", "  Unused.", "end", "function api.f() return 3 end"),
    });
    expect(beatsOf(story)).toEqual(["Answer 3.\n"]);
  });
});

describe("a const function at the top level of a Luau file a top-level run loads", () => {
  it("reads the file's locals", (context) => {
    const story = storyOf(context, {
      [MAIN]: lines('run "helpers"', "scene start", "  Result {result}.", "end"),
      [HELPERS]: lines("local n = 7", "const function f() return n end", "result = f()"),
    });
    expect(beatsOf(story)).toEqual(["Result 7.\n"]);
  });
});

describe("a top-level run", () => {
  const project = {
    [MAIN]: lines(
      "store base = 10",
      "run helpers",
      "scene start",
      "  Loaded {loads} with {derived}.",
      "  -> forest",
      "end",
      "scene forest",
      "  {greet()} from the forest.",
      "end",
    ),
    [HELPERS]: lines(
      "loads = (loads or 0) + 1",
      "derived = base + 1",
      "function greet() return \"Hi\" end",
    ),
  };

  it("runs its file once, after the script's stores and before start's first line", (context) => {
    const story = storyOf(context, project);
    expect(beatsOf(story)).toEqual(["Loaded 1 with 11.\n", "Hi from the forest.\n"]);
  });

  it("runs its file once again for each fresh start of the story", (context) => {
    const story = storyOf(context, project);
    beatsOf(story);
    story.ResetState();
    expect(beatsOf(story)).toEqual(["Loaded 1 with 11.\n", "Hi from the forest.\n"]);
  });

  it("gives a route into another scene the file's globals", (context) => {
    const story = storyOf(context, project);
    expect(beatsOf(story, "forest")).toEqual(["Hi from the forest.\n"]);
  });

  it("stops the compile at its line when its file raises an error, as a store's initializer does", () => {
    const { program } = quiet(() =>
      programCompiler({
        [MAIN]: lines("store base = 1", "run helpers", "scene start", "  After.", "end"),
        [HELPERS]: lines('error("the helper failed")'),
      }).compile(MAIN),
    );
    const errors = errorsOf(program);
    expect(errors.map(([line]) => line)).toEqual([1, 0]);
    expect(errors[0]![1]).toContain("the helper failed");
  });

  it("reports a warning its file raises at its line, and compiles past it", () => {
    const { program } = quiet(() =>
      programCompiler({
        [MAIN]: lines("store base = 1", "run helpers", "scene start", "  After.", "end"),
        [HELPERS]: lines('display({ text = "Noted", continues = true })'),
      }).compile(MAIN),
    );
    expect(program.chunks).toBeDefined();
    expect(errorsOf(program)).toEqual([]);
    const warnings = warningsOf(program).filter(([, message]) => isCoded(message, "warning-in-statement", "warning-in-starting-value", "warning-on-line"));
    expect(warnings.map(([line]) => line)).toEqual([1, 0]);
    expect(warnings[0]![1]).toContain("does not join it");
  });

  it("hands a story's error handler a warning its file raises only under the story's seed", () => {
    const { program } = quiet(() =>
      programCompiler({
        [MAIN]: lines("run helpers", "scene start", "  After.", "end"),
        [HELPERS]: lines(
          "if math.random(1, 100) == 72 then",
          '  display({ text = "Noted", continues = true })',
          "end",
        ),
      }).compile(MAIN),
    );
    expect(errorsOf(program)).toEqual([]);
    const clock = vi.spyOn(Date, "now").mockReturnValue(0);
    const story = new ProgramStory(program.chunks!);
    clock.mockRestore();
    const handled: string[] = [];
    story.onError = (message) => {
      handled.push(message);
    };
    story.resetSeed = 1;
    story.ResetState();
    expect(handled).toHaveLength(1);
    expect(handled[0]).toContain("does not join it");
  });

  it("runs a run inside a scene where its line stands", (context) => {
    const story = storyOf(context, {
      [MAIN]: lines(
        "store n = 0",
        "scene start",
        "  Before {n}.",
        "  run step",
        "  After {n}.",
        "  run step",
        "  Last {n}.",
        "end",
      ),
      [STEP]: lines("n = n + 1"),
    });
    expect(beatsOf(story)).toEqual(["Before 0.\n", "After 1.\n", "Last 2.\n"]);
  });
});
