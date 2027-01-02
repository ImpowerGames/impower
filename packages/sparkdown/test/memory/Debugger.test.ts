import { describe, expect, test } from "vitest";
import type { CorpusStory } from "../corpus/CorpusStory";
import type { RecordOf } from "../corpus/caseFormat";
import { lines, mainFile, memoryStory, run, runText } from "./memoryRecordingHarness";

const HURT = lines(
  "store health = 100",
  "store armor = 5",
  "",
  "function hurt(amount)",
  "  local left = health - amount",
  "  health = left",
  "  return left",
  "end",
  "",
  "function outer()",
  "  local n = 0",
  "  local bump = function()",
  "    n = n + 1",
  "    return n",
  "  end",
  "  return bump()",
  "end",
  "",
  "scene start",
  "  First.",
  "  & hurt(25)",
  "  Hurt {health}.",
  "  Got {outer()}.",
  "  done",
  "end",
);

const CALLED_BACK = lines(
  "store t = {2, 1}",
  "store held = nil",
  "store n = 0",
  "",
  "function less(a, b)",
  "  return a < b",
  "end",
  "",
  "function warned(k)",
  "  if k == 0 then",
  "    return 0",
  "  end",
  "  table.sort(t, function(a, b)",
  "    if k == 2 then",
  "      local joined = __unjoined()",
  "      warned(1)",
  "      local missing = nil",
  "      return missing.name",
  "    end",
  "    return a > b",
  "  end)",
  "  n = n + 1",
  "  return n",
  "end",
  "",
  "scene start",
  "  First.",
  "  & held = table.sort",
  "  & held(t, less)",
  "  & held = less",
  "  & held(1, 2)",
  "  Held.",
  "  & local joined = __unjoined()",
  "  & warned(2)",
  "  Never.",
  "end",
);

const WATCHED = lines(
  "store calls = 0",
  "store held = {1}",
  "store kept = nil",
  "",
  "function counted(c)",
  "  calls = calls + 1",
  "  return c",
  "end",
  "",
  "function swapped(c)",
  "  kept = held",
  "  held = {2}",
  "  held = kept",
  "  return c",
  "end",
  "",
  "function total()",
  "  local sum = 0",
  "  for i = 1, 2 do",
  "    local step = i",
  "    step = step + 1",
  "    sum = sum + step",
  "  end",
  "  return sum",
  "end",
  "",
  "scene start",
  "  First.",
  '  & string.gsub("ab", "%a", counted)',
  '  & string.gsub("a", "%a", swapped)',
  "  & held = held",
  "  & held = {3}",
  "  & calls = calls",
  "  Counted {calls}.",
  "  Total {total()}.",
  "  done",
  "end",
);

const CAPTURED = lines(
  "store bump = nil",
  "",
  "function make()",
  "  local n = 0",
  "  local function raise(c)",
  "    n = n + 1",
  "    return c .. n",
  "  end",
  "  return raise",
  "end",
  "",
  "scene start",
  "  & bump = make()",
  '  First {bump("a")}.',
  '  & local second = string.gsub("bc", "%a", bump)',
  "  Second {second}.",
  '  & local third = string.gsub("d", "%a", bump)',
  "  Third {third}.",
  "  done",
  "end",
  "",
  "scene other",
  "  Elsewhere.",
  "end",
);

const THREADED = lines(
  "scene start",
  "  & local x = 1",
  "  & local raise = function() x = x + 1 end",
  "  First.",
  "  <- side",
  "  Back {x}.",
  "  -> start.nested ->",
  "  Again {x}.",
  "  done",
  "  branch nested",
  "    & raise()",
  "    Nested {x}.",
  "    ->->",
  "  end",
  "end",
  "",
  "scene side",
  "  & local y = 2",
  "  -> deeper ->",
  "  Side {y}.",
  "  done",
  "end",
  "",
  "scene deeper",
  "  & local z = 3",
  "  Deep {z}.",
  "  ->->",
  "end",
);

const COUNT = "main.sd:6:3";
const ADD_ONE = "main.sd:21:5";
const ADD_STEP = "main.sd:22:5";
const SAME_NAMES = lines(
  "scene start",
  "  & local x = 1",
  "  First.",
  "  do",
  "    local x = 2",
  "    Inner {x}.",
  "    & x = 3",
  "    Inner again {x}.",
  "  end",
  "  & x = 4",
  "  Outer {x}.",
  "  -> other",
  "end",
  "",
  "scene other",
  "  & local x = 10",
  "  Other {x}.",
  "  & x = 20",
  "  Other again {x}.",
  "  done",
  "end",
);

const SHARED_WITH_A_TUNNEL = lines(
  "scene start",
  "  & local x = 1",
  "  & local raise = function(c) x = x + 1 return c end",
  "  First.",
  "  -> start.nested ->",
  "  Back {x}.",
  '  & local raised = string.gsub("a", "%a", raise)',
  "  Again {x}.",
  "  done",
  "  branch nested",
  "    Nested {x}.",
  "    Deeper {x}.",
  "    ->->",
  "  end",
  "end",
);

const CHOSEN = lines(
  "store score = 0",
  "scene start",
  "  & local own = 1",
  "  choose",
  "    + [Go]",
  "      Went {score} {own}.",
  "  end",
  "end",
);

const ARMED = lines(
  "define weapon { power = 1 }",
  "define weapon.axe { power = 9 }",
  "store held = 0",
  "scene start",
  "  & local own = 0",
  "  Ready.",
  "  Holds {held.power} {own.power}.",
  "end",
);

const AXE = {
  entries: [
    { key: "$type", value: "weapon" },
    { key: "$name", value: "axe" },
  ],
};

const DEEP = "main.sd:26:1";
const NESTED = "main.sd:11:1";
const RAISE = "main.sd:3:30";

const LOCAL_LEFT = "main.sd:5:3";
const ASSIGN_HEALTH = "main.sd:6:3";
const RETURN_LEFT = "main.sd:7:3";
const RETURN_BUMP = "main.sd:16:3";
const WRITE_N = "main.sd:13:5";

const HIT = [{ kind: "write", watch: 0 }];

const watchRaise = (story: CorpusStory): (() => RecordOf<"run">) => {
  const check = () => story.perform({ op: "run", options: { watches: "check" } });
  story.perform({ op: "setWatches", watches: [{ scope: "make.raise", name: "n" }] });
  expect(check().breaks).toEqual(HIT);
  expect(check().stop).toMatchObject({ kind: "beat" });
  return check;
};

const variableNamed = (record: RecordOf<"variables">, name: string) =>
  record.variables?.find((variable) => variable.name === name)?.value;

describe("a debugged run", () => {
  test("stops after the instruction at a breakpoint", (context) => {
    const story = memoryStory(HURT, context);
    expect(runText(story)).toBe("First.");
    const stopped = story.perform({ op: "run", options: { breakpoints: [LOCAL_LEFT] } });
    expect(stopped.stop).toEqual({ kind: "breakpoint" });
    expect(stopped.breaks).toEqual([{ kind: "address", address: LOCAL_LEFT }]);
    expect(stopped.standing.status).toBe("paused");
    expect(stopped.standing.previous).toBe(LOCAL_LEFT);
    expect(runText(story)).toBe("Hurt 75.");
  });

  test("shows the threads, frames and variables of each scope at a stop", (context) => {
    const story = memoryStory(HURT, context);
    story.perform({ op: "run" });
    story.perform({ op: "run", options: { breakpoints: [ASSIGN_HEALTH] } });
    expect(story.perform({ op: "threads" }).threads).toEqual([{ current: true }]);
    const frames = story.perform({ op: "frames", thread: 0 }).frames!;
    expect(frames.at(-1)).toMatchObject({ kind: "function", name: "hurt", address: ASSIGN_HEALTH });
    const locals = story.perform({
      op: "variables",
      scope: { kind: "frame", thread: 0, frame: frames.length - 1 },
      as: "locals",
    });
    expect(variableNamed(locals, "amount")).toEqual({ kind: "value", value: 25 });
    expect(variableNamed(locals, "left")).toEqual({ kind: "value", value: 75 });
    const globals = story.perform({ op: "variables", scope: { kind: "globals" }, as: "globals" });
    expect(variableNamed(globals, "health")).toEqual({ kind: "value", value: 100 });
    expect(variableNamed(globals, "armor")).toEqual({ kind: "value", value: 5 });
    expect(story.perform({ op: "frames", thread: 1 }).frames).toBeNull();
  });

  test("sets a local and a global at a stop and reads them back", (context) => {
    const story = memoryStory(HURT, context);
    story.perform({ op: "run" });
    story.perform({ op: "run", options: { breakpoints: [RETURN_LEFT] } });
    story.perform({ op: "threads" });
    const innermost = story.perform({ op: "frames", thread: 0 }).frames!.length - 1;
    const frame = { kind: "frame", thread: 0, frame: innermost } as const;
    expect(story.perform({ op: "setVariable", scope: frame, name: "left", value: 10 })).toEqual({ op: "setVariable", ok: true });
    expect(story.perform({ op: "setVariable", scope: frame, name: "nothing", value: 1 })).toEqual({
      op: "setVariable",
      ok: false,
      failure: { kind: "unknownVariable" },
    });
    expect(story.perform({ op: "setVariable", scope: { kind: "globals" }, name: "health", value: 10 })).toEqual({
      op: "setVariable",
      ok: true,
    });
    expect(story.perform({ op: "setVariable", scope: { kind: "globals" }, name: "armor", value: 7 })).toEqual({
      op: "setVariable",
      ok: true,
    });
    expect(variableNamed(story.perform({ op: "variables", scope: frame, as: "after" }), "left")).toEqual({ kind: "value", value: 10 });
    expect(runText(story)).toBe("Hurt 10.");
    expect(story.perform({ op: "global", name: "armor" })).toEqual({ op: "global", ok: true, value: 7 });
  });

  test("stops where a watched global is assigned", (context) => {
    const story = memoryStory(HURT, context);
    story.perform({ op: "setWatches", watches: [{ scope: null, name: "health" }] });
    expect(runText(story)).toBe("First.");
    const hit = story.perform({ op: "run", options: { watches: "check" } });
    expect(hit.stop).toEqual({ kind: "breakpoint" });
    expect(hit.breaks).toEqual([{ kind: "write", watch: 0 }]);
    expect(hit.standing.previous).toBe(ASSIGN_HEALTH);
    expect(story.perform({ op: "global", name: "health" })).toEqual({ op: "global", ok: true, value: 75 });
  });

  test("stops where a closure writes a watched local it captured", (context) => {
    const story = memoryStory(HURT, context);
    story.perform({ op: "run" });
    story.perform({ op: "run" });
    story.perform({ op: "run", options: { breakpoints: [RETURN_BUMP] } });
    story.perform({ op: "threads" });
    const outer = story.perform({ op: "frames", thread: 0 }).frames!.at(-1)!;
    expect(outer.name).toBe("outer");
    story.perform({ op: "setWatches", watches: [{ scope: outer.scope, name: "n" }] });
    const hit = story.perform({ op: "run", options: { watches: "check" } });
    expect(hit.stop).toEqual({ kind: "breakpoint" });
    expect(hit.breaks).toEqual([{ kind: "write", watch: 0 }]);
    expect(hit.standing.previous).toBe(WRITE_N);
    expect(runText(story)).toBe("Got 1.");
  });

  test("logs the instructions a run executes and each beat's addresses", (context) => {
    const story = memoryStory(HURT, context);
    story.perform({ op: "run" });
    const logged = story.perform({ op: "run", options: { recordExecuted: true, recordBeatAddresses: true } });
    expect(logged.stop).toMatchObject({ kind: "beat" });
    const executed = logged.executed!;
    expect(executed.indexOf(LOCAL_LEFT)).toBeGreaterThanOrEqual(0);
    expect(executed.indexOf(ASSIGN_HEALTH)).toBeGreaterThan(executed.indexOf(LOCAL_LEFT));
    expect(executed.indexOf(RETURN_LEFT)).toBeGreaterThan(executed.indexOf(ASSIGN_HEALTH));
    expect(logged.beatAddresses!.length).toBeGreaterThan(0);
    expect(logged.instructionStarts!.executed).toEqual(executed.map((_, index) => index));
  });

  test("divides what a run executed by the story's own instructions, whether a call through a variable reaches the library or the script", (context) => {
    const story = memoryStory(CALLED_BACK, context);
    story.perform({ op: "run" });
    const { executed, instructionStarts } = story.perform({ op: "run", options: { recordExecuted: true } });
    const starts = instructionStarts!.executed;
    const inLess = executed!.flatMap((position, index) => (position.startsWith("main.sd:6:") ? [index] : []));
    const own = inLess.filter((index) => starts.includes(index));
    expect(own.length).toBeGreaterThan(0);
    expect(own.length).toBeLessThan(inLess.length);
    expect(own).toEqual(inLess.slice(-own.length));
  });

  test("keeps a callback that calls its own function again in one instruction, and says which instruction warned", (context) => {
    const story = memoryStory(CALLED_BACK, context);
    story.perform({ op: "run" });
    story.perform({ op: "run" });
    const { executed, instructionStarts, diagnostics } = story.perform({ op: "run", options: { recordExecuted: true } });
    const last = instructionStarts!.executed.at(-1)!;
    expect(executed![last]).toMatch(/^main\.sd:13:/);
    expect(executed!.slice(last)).toContain("main.sd:22:3");
    expect(diagnostics.map(({ severity }) => severity)).toEqual(["warning", "warning", "error"]);
    expect(instructionStarts!.diagnostics.at(-1)).toBe(1);
    expect(instructionStarts!.diagnostics[0]).toBe(0);
  });

  test("reports what a callback hit once the library function that called it has returned", (context) => {
    const story = memoryStory(WATCHED, context);
    story.perform({ op: "setWatches", watches: [{ scope: null, name: "calls" }] });
    run(story);
    const hit = story.perform({ op: "run", options: { breakpoints: [COUNT], watches: "check" } });
    expect(hit.stop).toEqual({ kind: "breakpoint" });
    expect(hit.breaks).toEqual([
      { kind: "address", address: COUNT },
      { kind: "address", address: COUNT },
      { kind: "write", watch: 0 },
    ]);
    expect(hit.standing.at).toBe("main.sd:30:1");
    expect(hit.standing.callDepth).toBe(1);
    expect(story.perform({ op: "global", name: "calls" })).toEqual({ op: "global", ok: true, value: 2 });
  });

  test("passes over a table that is assigned to the variable that held it, and over one that is swapped out and back in a callback", (context) => {
    const story = memoryStory(WATCHED, context);
    story.perform({ op: "setWatches", watches: [{ scope: null, name: "held" }, { scope: null, name: "calls" }] });
    run(story);
    const check = () => story.perform({ op: "run", options: { watches: "check" } });
    const counted = check();
    expect(counted.standing.at).toBe("main.sd:30:1");
    expect(counted.breaks).toEqual([{ kind: "write", watch: 1 }]);
    const replaced = check();
    expect(replaced.standing.previous).toBe("main.sd:32:1");
    expect(replaced.breaks).toEqual([{ kind: "write", watch: 0 }]);
    const equal = check();
    expect(equal.standing.previous).toBe("main.sd:33:1");
    expect(equal.breaks).toEqual([{ kind: "write", watch: 1 }]);
    expect(check().stop).toMatchObject({ kind: "beat" });
  });

  test("follows a watched local from its declaration, in each scope that declares one", (context) => {
    const story = memoryStory(WATCHED, context);
    story.perform({ op: "setWatches", watches: [{ scope: "total", name: "step" }, { scope: "total", name: "sum" }] });
    run(story);
    run(story);
    const hits: [string | null, unknown][] = [];
    for (;;) {
      const { stop, breaks, standing } = story.perform({ op: "run", options: { watches: "check" } });
      if (stop.kind !== "breakpoint") {
        break;
      }
      hits.push([standing.previous, breaks]);
    }
    const [step, sum] = [[{ kind: "write", watch: 0 }], [{ kind: "write", watch: 1 }]];
    expect(hits).toEqual([
      [ADD_ONE, step],
      [ADD_STEP, sum],
      [ADD_ONE, step],
      [ADD_STEP, sum],
    ]);
  });

  test("follows a captured local that no frame holds into a save, and out of it when the watch is handed back", (context) => {
    const story = memoryStory(CAPTURED, context);
    const check = watchRaise(story);
    story.perform({ op: "toSave", gameVersion: "", as: "saved" });
    expect(check().breaks).toEqual(HIT);
    expect(runText(story)).toBe("Second b2c3.");

    story.perform({ op: "loadSave", save: "saved", watched: true });
    expect(check().breaks).toEqual(HIT);
    expect(runText(story)).toBe("Second b2c3.");
    story.perform({ op: "toSave", gameVersion: "", as: "again" });
    story.perform({ op: "loadSave", save: "again", watched: true });
    expect(check().breaks).toEqual(HIT);
    expect(runText(story)).toBe("Third d4.");

    story.perform({ op: "loadSave", save: "saved" });
    expect([check(), check()].map(({ stop, breaks }) => [stop.kind, breaks])).toEqual([["beat", []], ["beat", []]]);
  });

  test("hands a watch of a captured local back with a save that is loaded into the next version of the program", (context) => {
    const story = memoryStory(CAPTURED, context);
    const check = watchRaise(story);
    story.perform({ op: "toSave", gameVersion: "", as: "saved" });
    story.edit(mainFile(CAPTURED.replace("Elsewhere", "Somewhere else")));
    story.perform({ op: "loadSave", save: "saved", watched: true });
    expect(check().breaks).toEqual(HIT);
    expect(runText(story)).toBe("Second b2c3.");
    expect(check().breaks).toEqual(HIT);
    expect(runText(story)).toBe("Third d4.");
  });

  test("shows the frames and the variables of a thread that waits and of a tunnel, and sets a local in each", (context) => {
    const story = memoryStory(THREADED, context);
    run(story);
    story.perform({ op: "run", options: { breakpoints: [DEEP] } });
    expect(story.perform({ op: "threads" }).threads).toEqual([{ current: false }, { current: true }]);
    const waiting = story.perform({ op: "frames", thread: 0 }).frames!;
    expect(waiting.map(({ kind, name, address }) => [kind, name, address])).toEqual([["tunnel", "start", "main.sd:5:3"]]);
    const running = story.perform({ op: "frames", thread: 1 }).frames!;
    expect(running.map(({ kind, name }) => [kind, name])).toEqual([["tunnel", "side"], ["tunnel", "deeper"]]);
    const inFrame = (thread: number, frame: number) => ({ kind: "frame", thread, frame }) as const;
    const held = (scope: ReturnType<typeof inFrame>, name: string, as: string) =>
      variableNamed(story.perform({ op: "variables", scope, as }), name);
    expect(held(inFrame(0, 0), "x", "waiting")).toEqual({ kind: "value", value: 1 });
    expect(held(inFrame(1, 0), "y", "outer")).toEqual({ kind: "value", value: 2 });
    expect(held(inFrame(1, 1), "z", "inner")).toEqual({ kind: "value", value: 3 });
    expect(story.perform({ op: "variables", scope: inFrame(1, 2), as: "none" }).variables).toBeNull();
    expect(story.perform({ op: "setVariable", scope: inFrame(1, 2), name: "z", value: 1 })).toMatchObject({
      failure: { kind: "noSuchFrame" },
    });
    for (const [scope, name, value] of [
      [inFrame(0, 0), "x", 10],
      [inFrame(1, 0), "y", 20],
    ] as const) {
      expect(story.perform({ op: "setVariable", scope, name, value })).toEqual({ op: "setVariable", ok: true });
    }
    expect([runText(story), runText(story), runText(story)]).toEqual(["Deep 3.", "Side 20.", "Back 10."]);
  });

  test("shows a scene's local in a tunnel of the scene and in a function that captured it, and sets it in the scene's frame alone", (context) => {
    const story = memoryStory(THREADED, context);
    for (let line = 0; line < 4; line += 1) {
      run(story);
    }
    const x = (frame: number, as: string) =>
      variableNamed(story.perform({ op: "variables", scope: { kind: "frame", thread: 0, frame }, as }), "x");
    const set = (frame: number, value: number) =>
      story.perform({ op: "setVariable", scope: { kind: "frame", thread: 0, frame }, name: "x", value });
    story.perform({ op: "run", options: { breakpoints: [NESTED] } });
    story.perform({ op: "threads" });
    expect(story.perform({ op: "frames", thread: 0 }).frames!.map(({ kind }) => kind)).toEqual(["tunnel", "tunnel"]);
    expect(set(1, 5)).toMatchObject({ failure: { kind: "boundElsewhere" } });
    expect(set(0, 5)).toMatchObject({ ok: true });
    expect([x(0, "scene"), x(1, "tunnel")]).toEqual([{ kind: "value", value: 5 }, { kind: "value", value: 5 }]);
    story.perform({ op: "run", options: { breakpoints: [RAISE] } });
    expect(story.perform({ op: "frames", thread: 0 }).frames!.map(({ kind }) => kind)).toEqual(["tunnel", "tunnel", "function"]);
    expect(x(2, "function")).toEqual({ kind: "value", value: 5 });
    expect(set(2, 6)).toMatchObject({ failure: { kind: "boundElsewhere" } });
    expect([runText(story), runText(story)]).toEqual(["Nested 6.", "Again 6."]);
  });

  test("keeps a watch to the scope it found while runs check none, whatever takes the place of the local", (context) => {
    const story = memoryStory(SAME_NAMES, context);
    const check = () => story.perform({ op: "run", options: { watches: "check" } });
    run(story);
    story.perform({ op: "setWatches", watches: [{ scope: "start", name: "x" }] });
    expect(runText(story)).toBe("Inner 2.");
    const inner = check();
    expect([inner.stop.kind, inner.breaks]).toEqual(["beat", []]);
    expect(check().breaks).toEqual(HIT);
    expect([runText(story), runText(story)]).toEqual(["Outer 4.", "Other 10."]);
    const other = check();
    expect([other.stop.kind, other.breaks]).toEqual(["beat", []]);
  });

  test("finds a watch's variable again when a save is loaded that hands no watch back", (context) => {
    const story = memoryStory(SHARED_WITH_A_TUNNEL, context);
    expect([runText(story), runText(story)]).toEqual(["First.", "Nested 1."]);
    story.perform({ op: "toSave", gameVersion: "", as: "nested" });
    story.perform({ op: "setWatches", watches: [{ scope: "start.nested", name: "x" }] });
    story.perform({ op: "loadSave", save: "nested" });
    expect([runText(story), runText(story)]).toEqual(["Deeper 1.", "Back 1."]);
    expect(story.perform({ op: "run", options: { watches: "check" } }).breaks).toEqual(HIT);
    expect(runText(story)).toBe("Again 2.");
  });

  test("hands a watch of a captured local back with a save whose values alone were taken before it is loaded", (context) => {
    const story = memoryStory(CAPTURED, context);
    const check = watchRaise(story);
    story.perform({ op: "toSave", gameVersion: "", as: "saved" });
    expect(story.perform({ op: "loadSaveValues", save: "saved" })).toMatchObject({ ok: true });
    story.perform({ op: "loadSave", save: "saved", watched: true });
    expect(check().breaks).toEqual(HIT);
    expect(runText(story)).toBe("Second b2c3.");
  });

  test("sets a global and a local to the definition that a literal names", (context) => {
    const story = memoryStory(ARMED, context);
    expect(runText(story)).toBe("Ready.");
    story.perform({ op: "threads" });
    const scopes = [[{ kind: "globals" }, "held"], [{ kind: "frame", thread: 0, frame: 0 }, "own"]] as const;
    for (const [scope, name] of scopes) {
      expect(story.perform({ op: "setVariable", scope, name, value: AXE })).toMatchObject({ ok: true });
    }
    expect(runText(story)).toBe("Holds 9 9.");
  });

  test("keeps in a save what a caller set right after a choice", (context) => {
    const story = memoryStory(CHOSEN, context);
    expect(run(story).stop.kind).toBe("choices");
    story.perform({ op: "choose", index: 0 });
    story.perform({ op: "threads" });
    const scope = { kind: "frame", thread: 0, frame: 0 } as const;
    expect(story.perform({ op: "setVariable", scope: { kind: "globals" }, name: "score", value: 42 })).toMatchObject({ ok: true });
    expect(story.perform({ op: "setVariable", scope, name: "own", value: 7 })).toMatchObject({ ok: true });
    story.perform({ op: "toSave", gameVersion: "", as: "chosen" });
    story.perform({ op: "captureBeat", kind: "delta", as: "here" });
    expect(story.perform({ op: "loadSnapshot", snapshot: "here" })).toEqual({ op: "loadSnapshot", ok: true });
    expect(runText(story)).toBe("Went 42 7.");
    expect(story.perform({ op: "loadSave", save: "chosen" })).toMatchObject({ ok: true, chose: null });
    expect(runText(story)).toBe("Went 42 7.");
  });
});
