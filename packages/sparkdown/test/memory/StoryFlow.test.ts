import { describe, expect, test } from "vitest";
import type { PlainLiteral, StopRecord } from "../corpus/caseFormat";
import type { CorpusStory } from "../corpus/CorpusStory";
import { lines, memoryStory, playOn, run, runText, shownText } from "./memoryRecordingHarness";

const start = (story: CorpusStory, name: string, args?: readonly PlainLiteral[]) =>
  story.perform({ op: "start", target: { kind: "flow", name, ...(args ? { args } : {}) } });

const startAt = (story: CorpusStory, address: string, args?: readonly PlainLiteral[]) =>
  story.perform({ op: "start", target: { kind: "address", address, ...(args ? { args } : {}) } });

const startOver = (story: CorpusStory) => story.perform({ op: "start", target: { kind: "beginning" } });

const stackOf = (story: CorpusStory) => story.perform({ op: "stack" }).stack;

const beatsOf = (story: CorpusStory): string[] => playOn(story).beats;

const runEndingTunnels = (story: CorpusStory): { beats: string[]; stop: StopRecord } => {
  const beats: string[] = [];
  for (let runs = 0; runs < 32; runs += 1) {
    const { stop } = story.perform({ op: "run", options: { tunnelAtBase: "end" } });
    const text = shownText(stop);
    if (text) {
      beats.push(text);
    }
    if (stop.kind !== "beat") {
      return { beats, stop };
    }
  }
  throw new Error("The story never ended.");
};

const errorOf = (story: CorpusStory): string | undefined => {
  for (let runs = 0; runs < 32; runs += 1) {
    const { stop, diagnostics } = run(story);
    if (stop.kind !== "beat") {
      return diagnostics.at(-1)?.message;
    }
  }
  return undefined;
};

describe("jumps between scenes and branches", () => {
  test("a jump into a branch keeps the scene's locals, and one to the scene by its name begins them anew", (context) => {
    const story = memoryStory(
      lines(
        "store rounds = 0",
        "scene start",
        "  Top {seen}.",
        "  local seen = rounds",
        "  & rounds = rounds + 1",
        "  -> .inner",
        "branch inner",
        "  local own = 5",
        "  Inner {seen} {own}.",
        "  if rounds < 2 then",
        "    -> start",
        "  end",
        "  -> .last",
        "end",
        "branch last",
        "  Last {seen} {own}.",
        "end",
        "end",
      ),
      context,
    );
    expect(beatsOf(story)).toEqual(["Top nil.", "Inner 0 5.", "Top nil.", "Inner 1 5.", "Last 1 nil."]);
  });

  test("a jump to a label in a block keeps the locals of the scene and leaves those of the block it came from", (context) => {
    const story = memoryStory(
      lines(
        "scene start",
        "  local a = 1",
        "  if a == 9 then",
        "    local b = 2",
        "    label inside",
        "    Inside {a} {b} {c}.",
        "    & a = a + 1",
        "  end",
        "  if a < 3 then",
        "    local c = 3",
        "    Below {a} {c}.",
        "    -> inside",
        "  end",
        "  After {a} {c}.",
        "end",
      ),
      context,
    );
    expect(beatsOf(story)).toEqual([
      "Below 1 3.",
      "Inside 1 nil nil.",
      "Below 2 3.",
      "Inside 2 nil nil.",
      "After 3 nil.",
    ]);
  });

  test("a scene takes the arguments a jump gives it, nil for one left out and the rest for its varargs", (context) => {
    const story = memoryStory(
      lines(
        "scene start",
        "  -> pair(1, 2)",
        "end",
        "scene pair(a, b)",
        "  Pair {a} {b}.",
        "  -> many(1, 2, 3)",
        "end",
        "scene many(a, ...)",
        "  local rest = {...}",
        "  Many {a} {#rest}.",
        "  if a then",
        "    -> many",
        "  end",
        "end",
      ),
      context,
    );
    expect(beatsOf(story)).toEqual(["Pair 1 2.", "Many 1 2.", "Many nil 0."]);
  });

  test("a jump through a variable the scene declares more than once goes where the declaration it means leads", (context) => {
    const story = memoryStory(
      lines(
        "store to = -> third",
        "scene start",
        "  local to = -> first",
        "  local to = -> second",
        "  -> to",
        "end",
        "scene first",
        "  First.",
        "end",
        "scene second",
        "  Second.",
        "  do",
        "    local to = -> first",
        "  end",
        "  -> to",
        "end",
        "scene third",
        "  Third.",
        "  local to = -> first",
        "  if true then",
        "    local to = -> fourth",
        "    local to = -> fifth",
        "    <- to",
        "  end",
        "  -> to ->",
        "  Back.",
        "end",
        "scene fourth",
        "  Fourth.",
        "end",
        "scene fifth",
        "  Fifth.",
        "end",
      ),
      context,
    );
    expect(beatsOf(story)).toEqual(["Second.", "Third.", "Fifth.", "First."]);
  });

  test("a jump through a variable gives the arguments it writes, and nil for those it leaves out", (context) => {
    const story = memoryStory(
      lines(
        "scene start",
        "  local to = -> pair",
        "  -> to(1, 2) ->",
        "  -> to",
        "end",
        "scene pair(a, b)",
        "  Pair {a} {b}.",
        "  if a then",
        "    ->->",
        "  end",
        "end",
      ),
      context,
    );
    expect(beatsOf(story)).toEqual(["Pair 1 2.", "Pair nil nil."]);
  });

  test.for([
    ["nil", "nil", "it contained 'nil'."],
    ["zero", "0", "it was empty/null (the value 0)."],
    ["a number", "1.5", "it contained '1.5'."],
    ["a string", '"side"', "it contained 'side'."],
    ["a boolean", "true", "it contained 'true'."],
    ["a table", "{ 1 }", "it contained a table value."],
    ["a function value", "function() return 1 end", "it contained a function value."],
  ])("a jump through a variable that holds %s ends the story with an error that says so", ([, value, held], context) => {
    const story = memoryStory(lines("scene start", `  local to = ${value}`, "  -> to", "end"), context);
    expect(errorOf(story)).toBe(
      `Tried to divert to a target from a variable, but the variable (to) didn't contain a divert target, ${held}`,
    );
  });

  test("a jump to a function ends the story at the function's return", (context) => {
    const story = memoryStory(
      lines("function f()", "  return 1", "end", "scene start", "  local to = f", "  -> to", "end"),
      context,
    );
    expect(errorOf(story)).toBe(
      "Found function return statement (return), when expected end of flow (-> END or choice)",
    );
  });
});

describe("tunnels", () => {
  const NESTED = lines(
    "scene start",
    "  -> outer(1) ->",
    "  Home.",
    "end",
    "scene outer(n)",
    "  Outer {n}.",
    "  -> inner(n + 1) ->",
    "  Outer again {n}.",
    "  ->->",
    "end",
    "scene inner(n)",
    "  Inner {n}.",
    "  ->->",
    "end",
  );

  test("a tunnel comes back after the statement that entered it, and the stack names where each frame goes on", (context) => {
    const story = memoryStory(NESTED, context);
    expect(stackOf(story)).toEqual(["main.sd:2:3"]);
    expect(runText(story)).toBe("Outer 1.");
    expect(stackOf(story)).toEqual(["main.sd:2:3", "main.sd:7:3"]);
    const inner = run(story);
    expect(shownText(inner.stop)).toBe("Inner 2.");
    expect(inner.standing.callDepth).toBe(3);
    expect(stackOf(story)).toEqual(["main.sd:2:3", "main.sd:7:3", "main.sd:13:3"]);
    expect(runText(story)).toBe("Outer again 1.");
    expect(stackOf(story)).toHaveLength(2);
    expect(beatsOf(story)).toEqual(["Home."]);
  });

  test("a tunnel into a branch of its own scene shares the scene's locals and has the branch's to itself", (context) => {
    const story = memoryStory(
      lines(
        "scene start",
        "  local shared = 1",
        "  -> .side ->",
        "  After {shared} {own}.",
        "  -> .side ->",
        "  After {shared} {own}.",
        "  -> DONE",
        "branch side",
        "  local own = shared * 10",
        "  Side {shared} {own}.",
        "  & shared = shared + 1",
        "  ->->",
        "end",
        "end",
      ),
      context,
    );
    expect(beatsOf(story)).toEqual(["Side 1 10.", "After 2 nil.", "Side 2 20.", "After 3 nil."]);
  });

  test("a tunnel's return that names a scene goes there from the frame below, with the arguments it writes", (context) => {
    const story = memoryStory(
      lines(
        "scene start",
        "  -> side ->",
        "  Never.",
        "end",
        "scene side",
        "  Side.",
        "  ->-> other(5)",
        "end",
        "scene other(n)",
        "  Other {n}.",
        "end",
      ),
      context,
    );
    expect(runText(story)).toBe("Side.");
    const other = run(story);
    expect(shownText(other.stop)).toBe("Other 5.");
    expect(other.standing.callDepth).toBe(1);
    expect(beatsOf(story)).toEqual([]);
  });

  test("a story that runs out inside a tunnel stops there, and its stack names where the tunnel was entered", (context) => {
    const story = memoryStory(
      lines("scene start", "  -> side ->", "  Never.", "end", "scene side", "  Side.", "end"),
      context,
    );
    expect(runText(story)).toBe("Side.");
    expect(run(story)).toMatchObject({
      stop: { kind: "ended", ending: "out", address: "main.sd:7:1" },
      standing: { status: "stopped", callDepth: 2 },
    });
    expect(stackOf(story)).toEqual(["main.sd:2:3"]);
    startOver(story);
    expect(stackOf(story)).toEqual(["main.sd:2:3"]);
  });

  const BASE = lines(
    "scene start",
    "  Start.",
    "end",
    "scene side",
    "  Side.",
    "  ->->",
    "end",
    "scene named",
    "  Named.",
    "  ->-> start",
    "end",
  );

  test("a tunnel's return with no tunnel open is an error, and ends the story where the run asks for that", (context) => {
    const story = memoryStory(BASE, context);
    start(story, "side");
    expect(errorOf(story)).toBe(
      "Found tunnel onwards statement (->->), when expected end of flow (-> END or choice)",
    );
    start(story, "side");
    expect(runEndingTunnels(story)).toEqual({
      beats: ["Side."],
      stop: { kind: "ended", ending: "out", last: null, address: "main.sd:6:3", tunnelReturn: true },
    });
    start(story, "named");
    expect(errorOf(story)).toBe(
      "Found tunnel onwards statement (->->), when expected end of flow (-> END or choice)",
    );
    start(story, "named");
    const { beats, stop } = runEndingTunnels(story);
    expect(beats).toEqual(["Named.", "Start."]);
    expect(stop).toMatchObject({ ending: "out", address: "main.sd:3:1", tunnelReturn: false });
  });

  test("a tunnel's return that ends a thread and no tunnel is not where the story ends", (context) => {
    const story = memoryStory(
      lines("scene start", "  Start.", "  <- side", "end", "scene side", "  ->->", "end"),
      context,
    );
    const { beats, stop } = runEndingTunnels(story);
    expect(beats).toEqual(["Start."]);
    expect(stop).toMatchObject({ ending: "out", address: "main.sd:4:1", tunnelReturn: false });
  });
});

describe("threads", () => {
  test("a thread runs to its end before the flow it was forked from goes on, and the stack names both", (context) => {
    const story = memoryStory(
      lines(
        "scene start",
        "  <- side(1)",
        "  <- side(2)",
        "  Start.",
        "end",
        "scene side(n)",
        "  Side {n}.",
        "  -> tail ->",
        "  Side again {n}.",
        "end",
        "scene tail",
        "  Tail.",
        "  ->->",
        "end",
      ),
      context,
    );
    expect(runText(story)).toBe("Side 1.");
    expect(stackOf(story)).toEqual(["main.sd:2:3", "main.sd:8:3"]);
    expect(runText(story)).toBe("Tail.");
    expect(stackOf(story)).toEqual(["main.sd:2:3", "main.sd:8:3", "main.sd:13:3"]);
    expect(beatsOf(story)).toEqual(["Side again 1.", "Side 2.", "Tail.", "Side again 2.", "Start."]);
  });

  test("a thread has the locals of its flow to itself, and a closure reads those of the thread that runs", (context) => {
    const story = memoryStory(
      lines(
        "store before = nil",
        "store within = nil",
        "scene start",
        "  local x = 1",
        "  & before = function() return x end",
        "  <- side",
        "  Start {x} {before()} {within()}.",
        "  & x = 10",
        "  Start {x} {before()} {within()}.",
        "  -> DONE",
        "  label side",
        "  & x = 2",
        "  & within = function() return x end",
        "  Side {x} {before()} {within()}.",
        "  & x = 3",
        "end",
      ),
      context,
    );
    expect(beatsOf(story)).toEqual(["Side 2 2 2.", "Start 1 1 3.", "Start 10 10 3."]);
  });

  test("a closure of the flow's writes the flow's own variable once its thread has left the scene", (context) => {
    const story = memoryStory(
      lines(
        "store count = nil",
        "scene start",
        "  local x = 1",
        "  & count = function()",
        "    x = x + 1",
        "    return x",
        "  end",
        "  <- side",
        "  Start {x} {count()}.",
        "end",
        "scene side",
        "  Side {count()}.",
        "  Side {count()}.",
        "end",
      ),
      context,
    );
    expect(beatsOf(story)).toEqual(["Side 2.", "Side 3.", "Start 3 4."]);
  });

  test("a thread that a thread forks reads its own copy, and each thread gets its own variables back", (context) => {
    const story = memoryStory(
      lines(
        "store get = nil",
        "scene start",
        "  local x = 1",
        "  & get = function() return x end",
        "  <- one",
        "  Start {x} {get()}.",
        "  -> DONE",
        "  label one",
        "  & x = 2",
        "  <- two",
        "  One {x} {get()}.",
        "  -> DONE",
        "  label two",
        "  & x = 3",
        "  Two {x} {get()}.",
        "end",
      ),
      context,
    );
    expect(beatsOf(story)).toEqual(["Two 3 3.", "One 2 2.", "Start 1 1."]);
  });

  test.for([
    ["a thread", "<- side", []],
    ["a tunnel", "-> side ->", ["  ->->"]],
  ] as const)("a line that waits is joined past the end of %s, with the addresses of what ran meanwhile", ([, goes, back], context) => {
    const story = memoryStory(
      lines("scene start", "  Start ..", `  ${goes}`, "  .. home.", `  ${goes}`, "  After.", "end", "scene side", "  .. away ..", ...back, "end"),
      context,
    );
    const beats: [string | null, readonly string[] | undefined][] = [];
    for (let runs = 0; runs < 3; runs += 1) {
      const { stop, beatAddresses } = story.perform({ op: "run", options: { recordBeatAddresses: true } });
      beats.push([shownText(stop), beatAddresses && [...new Set(beatAddresses.map((address) => address.split(":")[1]!))]]);
    }
    expect(beats).toEqual([
      ["Start away home.", ["2", "3", "9", "10", "4"]],
      ["away", ["5", "9"]],
      ["After.", ["10", "6"]],
    ]);
  });

  const OUTLIVED = (...last: readonly string[]) =>
    lines(
      "store get = nil",
      "function held()",
      "  return get()",
      "end",
      "scene start",
      "  local x = 1",
      "  & get = function() return x end",
      "  & x = 2",
      "  <- aside",
      "  Start {x}.",
      "  -> DONE",
      "  label aside",
      "  & x = 3",
      "  Aside {get()}.",
      ...last,
      "end",
      "scene other",
      "  local x = 9",
      "  Other {x} {get()}.",
      "end",
    );

  const heldBy = (story: CorpusStory) => story.perform({ op: "call", name: "held", args: [] });

  test.for([
    ["an end statement in the fork", "  -> END"],
    ["an error in the fork", "  {x + true}"],
  ] as const)("a closure keeps its flow's variable, and not the fork's, once %s stops the story", ([, last], context) => {
    const story = memoryStory(OUTLIVED(last), context);
    expect(beatsOf(story)).toEqual(["Aside 3."]);
    expect(heldBy(story)).toMatchObject({ ok: true, values: [2] });
    start(story, "other");
    expect(runText(story)).toBe("Other 9 2.");
  });

  test("a closure keeps its flow's variable once the story is stopped from outside or placed elsewhere", (context) => {
    const story = memoryStory(OUTLIVED(), context);
    expect(runText(story)).toBe("Aside 3.");
    story.perform({ op: "end" });
    expect(heldBy(story)).toMatchObject({ ok: true, values: [2] });
    startOver(story);
    expect(runText(story)).toBe("Aside 3.");
    start(story, "other");
    expect(runText(story)).toBe("Other 9 2.");
  });

  test("a closure that a function makes in a fork reads and writes the flow's variable once the fork has ended", (context) => {
    const story = memoryStory(
      lines(
        "store make = nil",
        "store seen = nil",
        "store change = nil",
        "scene start",
        "  local x = 1",
        "  & make = function(n)",
        "    if n > 0 then",
        "      return make(n - 1)",
        "    end",
        "    change = function(v)",
        "      x = v",
        "    end",
        "    return function() return x end",
        "  end",
        "  <- aside",
        "  Start {x} {seen()}.",
        "  & change(20)",
        "  Changed {x} {seen()}.",
        "  -> DONE",
        "  label aside",
        "  <- deeper",
        "  Aside {x} {seen()}.",
        "  -> DONE",
        "  label deeper",
        "  & x = 2",
        "  & seen = make(2)",
        "  & x = 3",
        "  Deeper {x} {seen()}.",
        "  & change(4)",
        "  Deeper {x} {seen()}.",
        "end",
      ),
      context,
    );
    expect(beatsOf(story)).toEqual(["Deeper 3 3.", "Deeper 4 4.", "Aside 1 1.", "Start 1 1.", "Changed 20 20."]);
  });

  test("a story that is stepped out of a thread or a tunnel rests after the statement that began it", (context) => {
    const story = memoryStory(
      lines(
        "scene start",
        "  <- side",
        "  -> round ->",
        "  Start.",
        "end",
        "scene side",
        "  & local n = 1",
        "end",
        "scene round",
        "  & local n = 1",
        "  ->->",
        "end",
      ),
      context,
    );
    const rests: string[] = [];
    let before: string | null = null;
    for (let steps = 0; steps < 12; steps += 1) {
      const { standing } = story.perform({ op: "run", options: { steps: 1 } });
      if (standing.at !== before) {
        rests.push(`${standing.at} after ${standing.restsAfter}`);
        before = standing.at;
      }
    }
    expect(rests).toContain("main.sd:3:3 after main.sd:2:3");
    expect(rests).toContain("main.sd:4:1 after main.sd:3:3");
  });

  test("a start from inside a fork that has gone nowhere yet begins no thread", (context) => {
    const story = memoryStory(
      lines(
        "scene start",
        "  <- side",
        "  Start.",
        "end",
        "scene side",
        "  Side.",
        "end",
        "scene other(a)",
        "  Other.",
        "  -> .inner",
        "branch inner",
        "  Inner {a}.",
        "end",
        "end",
      ),
      context,
    );
    expect(story.perform({ op: "run", options: { steps: 1 } }).stop).toMatchObject({ kind: "stepLimit" });
    expect(stackOf(story)).toEqual(["main.sd:2:3", "main.sd:2:3"]);
    startAt(story, "main.sd:10:3", [5]);
    expect(beatsOf(story)).toEqual(["Inner 5."]);
  });

  test("an end inside a thread ends the story, and the flow it was forked from never goes on", (context) => {
    const story = memoryStory(
      lines("scene start", "  <- side", "  Never.", "end", "scene side", "  Side.", "  -> END", "end"),
      context,
    );
    expect(runText(story)).toBe("Side.");
    expect(run(story).stop).toEqual({
      kind: "ended",
      ending: "fin",
      last: null,
      address: "main.sd:7:3",
      tunnelReturn: false,
    });
    expect(stackOf(story)).toEqual([]);
  });
});

describe("counts of visits and turns", () => {
  const COUNTED = lines(
    "scene start",
    "  Start {count.visits(-> start)} {count.turns(-> start)} Side {count.visits(-> side)} {count.turns(-> side)}.",
    "  -> side.inner",
    "end",
    "scene side",
    "  Side.",
    "branch inner",
    "  Inner {count.visits(-> side)} {count.visits(-> side.inner)} {count.visited(-> start)}.",
    "end",
    "end",
  );

  test("the first run counts the beginning, a start begins a turn, and a reset forgets every visit and turn", (context) => {
    const story = memoryStory(COUNTED, context);
    const first = ["Start 1 0 Side 0 -1.", "Inner 1 1 true."];
    expect(beatsOf(story)).toEqual(first);
    startOver(story);
    expect(beatsOf(story)).toEqual(["Start 2 0 Side 1 1.", "Inner 2 2 true."]);
    start(story, "side.inner");
    expect(beatsOf(story)).toEqual(["Inner 3 3 true."]);
    startOver(story);
    expect(runText(story)).toBe("Start 3 0 Side 3 1.");
    expect(story.perform({ op: "reset" })).toEqual({ op: "reset", diagnostics: [] });
    expect(story.perform({ op: "standing" })).toMatchObject({ status: "ready", untouched: true, previous: null });
    expect(beatsOf(story)).toEqual(first);
  });

  test("a jump inside a scene counts the scene no more, and one to a label counts the labels right above it", (context) => {
    const story = memoryStory(
      lines(
        "store rounds = 0",
        "scene start",
        "  -> two",
        "  Never.",
        "  label one",
        "  label two",
        "  One {count.visits(-> one)} two {count.visits(-> two)} start {count.visits(-> start)}.",
        "  & rounds = rounds + 1",
        "  if rounds < 2 then",
        "    -> two",
        "  end",
        "end",
      ),
      context,
    );
    expect(beatsOf(story)).toEqual(["One 1 two 1 start 1.", "One 2 two 2 start 1."]);
  });

  test("a tunnel counts the scene it enters each time, and coming back counts nothing", (context) => {
    const story = memoryStory(
      lines(
        "scene start",
        "  -> side ->",
        "  -> side ->",
        "  Start {count.visits(-> start)} side {count.visits(-> side)}.",
        "end",
        "scene side",
        "  ->->",
        "end",
      ),
      context,
    );
    expect(beatsOf(story)).toEqual(["Start 1 side 2."]);
  });

  test("a function counts when it is called, but not by itself nor from outside the story", (context) => {
    const story = memoryStory(
      lines(
        "function down(n)",
        "  if n > 0 then",
        "    return down(n - 1)",
        "  end",
        "  return n",
        "end",
        "function through(n)",
        "  return down(n)",
        "end",
        "scene start",
        "  Down {down(3)} {count.visits(down)}.",
        "  Through {through(2)} {count.visits(down)} {count.visits(through)}.",
        "end",
      ),
      context,
    );
    expect(runText(story)).toBe("Down 0 1.");
    expect(story.perform({ op: "call", name: "through", args: [1] })).toMatchObject({ ok: true, values: [0] });
    expect(runText(story)).toBe("Through 0 3 1.");
  });

  test.for([
    ["a table", ["  local x = { 1 }", "  Count {count.visits(x)}."], "a table value."],
    ["a function value", ["  local x = function() return 1 end", "  Count {count.visits(x)}."], "a function value."],
    ["what a function that returned nothing gives", ["  Count {count.visits(nothing())}."], "nil."],
  ] as const)("a count of %s is an error that says what it was given", ([, written, saw], context) => {
    const story = memoryStory(
      lines(
        "function nothing()",
        "  return",
        "end",
        "scene start",
        ...written,
        "end",
      ),
      context,
    );
    expect(errorOf(story)).toBe(`'count.visits' expected a scene, branch or label, but saw ${saw}`);
  });
});

describe("where a story starts", () => {
  const PLACES = lines(
    "scene start",
    "  Start.",
    "end",
    "scene side(a, b)",
    "  local c = 3",
    "  Side {a} {b} {c}.",
    "  if true then",
    "    local d = a",
    "    label inside",
    "    Inside {a} {b} {c} {d}.",
    "  end",
    "  -> .inner(7)",
    "branch inner(e)",
    "  Inner {a} {b} {c} {e}.",
    "end",
    "end",
    "function tell(a, b)",
    '  display(a, "tail")',
    "  return b",
    "end",
  );

  test("a scene, a branch and a label start with the arguments they are given, and nil for the rest", (context) => {
    const story = memoryStory(PLACES, context);
    expect(start(story, "side", [1, "two", true])).toEqual({ op: "start", ok: true });
    expect(story.perform({ op: "standing" })).toMatchObject({
      status: "ready",
      untouched: false,
      at: "main.sd:4:1",
      previous: null,
      callDepth: 1,
    });
    expect(beatsOf(story)).toEqual(["Side 1 two 3.", "Inside 1 two 3 1.", "Inner 1 two 3 7."]);
    start(story, "side", [1]);
    expect(runText(story)).toBe("Side 1 nil 3.");
    start(story, "side.inner", [4]);
    expect(beatsOf(story)).toEqual(["Inner nil nil nil 4."]);
    start(story, "side.inside");
    expect(beatsOf(story)).toEqual(["Inside nil nil nil nil.", "Inner nil nil nil 7."]);
    expect(start(story, "side.nowhere")).toEqual({
      op: "start",
      ok: false,
      failure: { kind: "unknownFlow", name: "side.nowhere" },
    });
    startOver(story);
    expect(beatsOf(story)).toEqual(["Start."]);
  });

  test("an address starts in the scopes it stands in, with the arguments as the parameters of its innermost flow", (context) => {
    const story = memoryStory(PLACES, context);
    expect(startAt(story, "main.sd:6:1", [1, 2])).toEqual({ op: "start", ok: true });
    expect(story.perform({ op: "standing" })).toMatchObject({ at: "main.sd:6:1", restsAfter: "main.sd:5:3" });
    expect(beatsOf(story)).toEqual(["Side 1 2 nil.", "Inside 1 2 nil 1.", "Inner 1 2 nil 7."]);
    startAt(story, "main.sd:10:1", [1]);
    expect(beatsOf(story)).toEqual(["Inside 1 nil nil nil.", "Inner 1 nil nil 7."]);
    startAt(story, "main.sd:14:1", [9]);
    expect(beatsOf(story)).toEqual(["Inner nil nil nil 9."]);
    startAt(story, "main.sd:6:1");
    expect(runText(story)).toBe("Side nil nil nil.");
  });

  test("the address of a scene's first instruction starts the scene with its arguments", (context) => {
    const story = memoryStory(PLACES, context);
    startAt(story, "main.sd:4:1", [5, 6]);
    expect(runText(story)).toBe("Side 5 6 3.");
    startAt(story, "main.sd:4:1");
    expect(runText(story)).toBe("Side nil nil 3.");
  });

  test("a function starts with the arguments it is given as a call passes them, and its return is an error", (context) => {
    const story = memoryStory(
      lines("store took = nil", "function tell(a, b)", "  took = a", "  return b", "end", "scene start", "  Start.", "end"),
      context,
    );
    start(story, "tell", [7]);
    expect(errorOf(story)).toBe(
      "Found function return statement (return), when expected end of flow (-> END or choice)",
    );
    expect(story.perform({ op: "global", name: "took" })).toEqual({ op: "global", ok: true, value: 7 });
    start(story, "tell", [8, 9, 10]);
    run(story);
    expect(story.perform({ op: "global", name: "took" })).toEqual({ op: "global", ok: true, value: 8 });
  });
});

describe("arguments that a flow has no parameter for", () => {
  const TAKES_NONE = lines(
    "store seen = nil",
    "scene start",
    "  local to = -> pair",
    "  label late",
    "  & to = -> pair",
    "  -> to",
    "end",
    "scene pair(a)",
    "  & seen = a",
    "end",
    "scene leaves",
    "  -> DONE",
    "end",
  );

  test.for(["start", "start.late"])("a start at %s drops them", (name, context) => {
    const story = memoryStory(TAKES_NONE, context);
    start(story, name, [42]);
    expect(beatsOf(story)).toEqual([]);
    expect(story.perform({ op: "global", name: "seen" })).toEqual({ op: "global", ok: true, value: null });
  });

  test("a call of a scene from outside drops them and returns nothing", (context) => {
    const story = memoryStory(TAKES_NONE, context);
    expect(story.perform({ op: "call", name: "leaves", args: [42] })).toMatchObject({ ok: true, values: [] });
  });
});

describe("how a story ends", () => {
  test("an end statement ends the story from inside its tunnels, and a run of the ended story ends nothing", (context) => {
    const story = memoryStory(
      lines(
        "scene start",
        "  -> side ->",
        "  Never.",
        "end",
        "scene side",
        "  Side.",
        "  -> END",
        "end",
      ),
      context,
    );
    expect(runText(story)).toBe("Side.");
    expect(run(story)).toMatchObject({
      stop: { kind: "ended", ending: "fin", last: null, address: "main.sd:7:3", tunnelReturn: false },
      standing: { status: "stopped", at: null, previous: null, callDepth: 1 },
    });
    expect(run(story).stop).toEqual({
      kind: "ended",
      ending: null,
      last: null,
      address: null,
      tunnelReturn: false,
    });
  });

  test("stopping the story from outside drops its tunnels and threads and keeps its globals and counts", (context) => {
    const story = memoryStory(
      lines(
        "store n = 1",
        "scene start",
        "  Start {n} {count.visits(-> side)}.",
        "  & n = n + 1",
        "  <- side",
        "  -> side ->",
        "end",
        "scene side",
        "  Side.",
        "  ->->",
        "end",
      ),
      context,
    );
    run(story);
    expect(runText(story)).toBe("Side.");
    expect(story.perform({ op: "end" })).toEqual({ op: "end" });
    expect(story.perform({ op: "standing" })).toEqual({
      op: "standing",
      status: "stopped",
      untouched: false,
      at: null,
      previous: null,
      restsAfter: null,
      callDepth: 1,
    });
    expect(stackOf(story)).toEqual([]);
    expect(run(story).stop).toMatchObject({ kind: "ended", ending: null });
    startOver(story);
    expect(runText(story)).toBe("Start 2 1.");
  });
});

describe("a scene called from outside the story", () => {
  const CALLED = lines(
    "store n = 0",
    "scene start",
    "  Start.",
    "  Next {n} {count.visits(-> forks)}.",
    "end",
    "scene forks(by)",
    "  Forks.",
    "  <- adds(by)",
    "  -> visits(by * 10) ->",
    "  & n = n + by * 100",
    "end",
    "scene adds(by)",
    "  & n = n + by",
    "end",
    "scene visits(by)",
    "  & n = n + by",
    "  ->->",
    "end",
    "scene leaves",
    "  & n = n + 1000",
    "  -> stops ->",
    "  & n = n + 5000",
    "end",
    "scene stops",
    "  -> END",
    "end",
  );

  test("the call runs its threads and tunnels to their end and leaves the story where it stood", (context) => {
    const story = memoryStory(CALLED, context);
    run(story);
    const stood = story.perform({ op: "standing" });
    expect(story.perform({ op: "call", name: "forks", args: [1] })).toMatchObject({ ok: true, values: [] });
    expect(story.perform({ op: "standing" })).toEqual(stood);
    expect(stackOf(story)).toEqual(["main.sd:4:1"]);
    expect(beatsOf(story)).toEqual(["Next 111 0."]);
  });

  test("an end in the scene ends the call and not the story", (context) => {
    const story = memoryStory(CALLED, context);
    run(story);
    const stood = story.perform({ op: "standing" });
    expect(story.perform({ op: "call", name: "leaves", args: [] })).toMatchObject({ ok: true, values: [] });
    expect(story.perform({ op: "standing" })).toEqual(stood);
    expect(stackOf(story)).toEqual(["main.sd:4:1"]);
    expect(beatsOf(story)).toEqual(["Next 1000 0."]);
  });

  test("a thread of the scene that a function's return ends takes the scene and its other threads with it", (context) => {
    const story = memoryStory(
      lines(
        "store n = 0",
        "function two()",
        "  return 2",
        "end",
        "scene start",
        "  Start {n}.",
        "end",
        "scene asked",
        "  local to = two",
        "  <- aside",
        "  & n = n + 1",
        "  -> DONE",
        "  label aside",
        "  -> to",
        "end",
      ),
      context,
    );
    const stood = story.perform({ op: "standing" });
    expect(story.perform({ op: "call", name: "asked", args: [] })).toMatchObject({ ok: true, values: [2] });
    expect(story.perform({ op: "standing" })).toEqual({ ...stood, untouched: false });
    expect(stackOf(story)).toEqual(["main.sd:6:1"]);
    expect(beatsOf(story)).toEqual(["Start 0."]);
  });
});
