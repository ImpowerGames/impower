import { describe, expect, test } from "vitest";
import type { Files } from "../corpus/caseFormat";
import { lines, mainFile, memoryStory, playOn, run, runText } from "./memoryRecordingHarness";

const STEPS = lines(
  "store n = 0",
  "store boosted = boost()",
  "",
  "function boost()",
  "  return 2",
  "end",
  "",
  "scene start",
  "  One {n} {boosted}.",
  "  & n = n + 1",
  "  Two {n}.",
  "  & n = n + 10",
  "  Three {n}.",
  "  & n = n + 100",
  "  Four {n}.",
  "end",
  "",
  "scene other",
  "  Elsewhere.",
  "end",
);

const edited = (from: string, to: string): Files => {
  if (!STEPS.includes(from)) {
    throw new Error(`The script holds no ${from}.`);
  }
  return mainFile(STEPS.replace(from, to));
};

describe("a program update", () => {
  test("that changes no code a declaration runs carries the declared globals over, and the story plays again from its beginning with them", (context) => {
    const story = memoryStory(STEPS, context);
    expect([runText(story), runText(story)]).toEqual(["One 0 2.", "Two 1."]);
    expect(story.edit(edited("  Three {n}.", "  Three, now {n}."))).toEqual({
      op: "setProgram",
      ok: true,
      declarations: "carried",
      diagnostics: [],
    });
    expect(story.perform({ op: "global", name: "n" })).toEqual({ op: "global", ok: true, value: 1 });
    expect(playOn(story).beats).toEqual(["One 1 2.", "Two 2.", "Three, now 12.", "Four 112."]);
  });

  test("that changes a global's initial value runs the declarations again", (context) => {
    const story = memoryStory(STEPS, context);
    run(story);
    expect(story.edit(edited("store n = 0", "store n = 5"))).toMatchObject({ ok: true, declarations: "rerun" });
    expect(story.perform({ op: "global", name: "n" })).toEqual({ op: "global", ok: true, value: 5 });
  });

  test("that changes a function a declaration calls runs the declarations again", (context) => {
    const story = memoryStory(STEPS, context);
    run(story);
    expect(story.perform({ op: "global", name: "boosted" })).toEqual({ op: "global", ok: true, value: 2 });
    expect(story.edit(edited("  return 2", "  return 7"))).toMatchObject({ ok: true, declarations: "rerun" });
    expect(story.perform({ op: "global", name: "boosted" })).toEqual({ op: "global", ok: true, value: 7 });
  });

  test("keeps the history, and a checkpoint taken before it restores exactly where its statement was not emitted again", (context) => {
    const story = memoryStory(STEPS, context);
    run(story);
    run(story);
    story.perform({ op: "captureBeat", kind: "keyframe", as: "two" });
    run(story);
    const before = story.perform({ op: "history", as: "before" });
    story.edit(edited("scene other\n  Elsewhere.", "scene other\n  Somewhere else."));
    expect(story.perform({ op: "history", as: "after" })).toEqual({ ...before, op: "history" });
    expect(story.perform({ op: "restore", snapshot: "two", placement: "exact" })).toEqual({ op: "restore", ok: true });
    expect(runText(story)).toBe("Three 11.");
  });

  test("leaves a checkpoint whose statement was emitted again to be translated, which an exact restore refuses", (context) => {
    const story = memoryStory(STEPS, context);
    run(story);
    run(story);
    story.perform({ op: "captureBeat", kind: "keyframe", as: "two" });
    run(story);
    story.edit(edited("  & n = n + 10", "  & n = n + 20"));
    expect(story.perform({ op: "restore", snapshot: "two", placement: "exact" })).toEqual({
      op: "restore",
      ok: false,
      failure: { kind: "unplaced", flow: "start" },
    });
    expect(story.perform({ op: "restore", snapshot: "two", placement: "translated" })).toEqual({ op: "restore", ok: true });
    expect(playOn(story).beats).toEqual(["Three 21.", "Four 121."]);
  });

  test("leaves a checkpoint in a flow it deleted unplaced, naming the flow", (context) => {
    const story = memoryStory(STEPS, context);
    story.perform({ op: "start", target: { kind: "flow", name: "other" } });
    expect(runText(story)).toBe("Elsewhere.");
    story.perform({ op: "captureBeat", kind: "keyframe", as: "elsewhere" });
    story.edit(edited("\nscene other\n  Elsewhere.\nend\n", ""));
    expect(story.perform({ op: "restore", snapshot: "elsewhere" })).toEqual({
      op: "restore",
      ok: false,
      failure: { kind: "unplaced", flow: "other" },
    });
  });

  test("lets a save written before it load after it, placed exactly", (context) => {
    const story = memoryStory(STEPS, context);
    run(story);
    run(story);
    story.perform({ op: "toSave", gameVersion: "", as: "at-two" });
    story.edit(edited("  Four {n}.", "  Four {n}.\n  Five."));
    expect(story.perform({ op: "loadSave", save: "at-two" })).toMatchObject({ ok: true, report: { exact: true } });
    expect(playOn(story).beats).toEqual(["Three 11.", "Four 111.", "Five."]);
  });
});
