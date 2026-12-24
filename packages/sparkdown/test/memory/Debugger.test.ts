import { describe, expect, test } from "vitest";
import type { RecordOf } from "../corpus/caseFormat";
import { lines, memoryStory, runText } from "./memoryRecordingHarness";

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
  "    return a < b",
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

const LOCAL_LEFT = "main.sd:5:3";
const ASSIGN_HEALTH = "main.sd:6:3";
const RETURN_LEFT = "main.sd:7:3";
const RETURN_BUMP = "main.sd:16:3";
const WRITE_N = "main.sd:13:5";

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
});
