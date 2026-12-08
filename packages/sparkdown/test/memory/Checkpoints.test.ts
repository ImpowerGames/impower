import { describe, expect, test } from "vitest";
import { choicesOf, lines, memoryStory, run, runText } from "./memoryRecordingHarness";

const STEPS = lines(
  "store n = 0",
  "store t = { a = 1 }",
  "",
  "scene start",
  "  One {n} {t.a}.",
  "  & n = n + 1",
  "  & t.a = t.a * 2",
  "  Two {n} {t.a} {math.random(1, 1000)}.",
  "  & n = n + 10",
  "  & t.a = t.a * 2",
  "  Three {n} {t.a}.",
  "  & n = n + 100",
  "  Four {n} {t.a}.",
  "end",
);

const MENU = lines(
  "store picked = 0",
  "",
  "scene start",
  "  Before.",
  "  choose",
  "    * [Left]",
  "      & picked = 1",
  "      Went left.",
  "    * [Right]",
  "      & picked = 2",
  "      Went right.",
  "  end",
  "  After {picked}.",
  "end",
);

const COUNTED_MENU = lines(
  "store picked = 0",
  "",
  "scene start",
  "  Before.",
  "  & picked = picked + 10",
  "  choose",
  "    * [Left]",
  "      & picked = picked + 1",
  "      Went left.",
  "    * [Right]",
  "      & picked = picked + 2",
  "      Went right.",
  "  end",
  "  After {picked}.",
  "end",
);

describe("capturing and restoring the story", () => {
  test("a keyframe captured at a beat restores the globals and tables it held, and the run draws again what it drew", (context) => {
    const story = memoryStory(STEPS, context);
    expect(runText(story)).toBe("One 0 1.");
    expect(story.perform({ op: "capture", kind: "keyframe", as: "one" })).toEqual({ op: "capture", snapshot: "one" });
    const two = run(story);
    expect(two.draws).toBe(1);
    expect(runText(story)).toBe("Three 11 4.");
    expect(story.perform({ op: "restore", snapshot: "one" })).toEqual({ op: "restore", ok: true });
    expect(run(story)).toEqual(two);
    expect(runText(story)).toBe("Three 11 4.");
  });

  test("a delta captured after a keyframe restores its own beat, and the keyframe before it still restores", (context) => {
    const story = memoryStory(STEPS, context);
    run(story);
    story.perform({ op: "capture", kind: "keyframe", as: "one" });
    const two = runText(story);
    story.perform({ op: "capture", kind: "delta", as: "two" });
    expect(runText(story)).toBe("Three 11 4.");
    expect(runText(story)).toBe("Four 111 4.");
    expect(story.perform({ op: "restore", snapshot: "two" })).toEqual({ op: "restore", ok: true });
    expect(runText(story)).toBe("Three 11 4.");
    expect(story.perform({ op: "restore", snapshot: "one" })).toEqual({ op: "restore", ok: true });
    expect(runText(story)).toBe(two);
  });

  test("capturing the beat a run ended twice, with nothing changed between, gives one snapshot, which the history lists for that beat", (context) => {
    const story = memoryStory(STEPS, context);
    run(story);
    expect(story.perform({ op: "captureBeat", kind: "keyframe", as: "one" })).toEqual({ op: "captureBeat", snapshot: "one" });
    expect(story.perform({ op: "captureBeat", kind: "keyframe", as: "one-again" })).toEqual({ op: "captureBeat", snapshot: "one" });
    run(story);
    const history = story.perform({ op: "history", as: "h" });
    expect(history.beats.map((beat) => beat.snapshot)).toEqual(["h-1", "one", "h-3"]);
    expect(history.beats.map((beat) => beat.waited)).toEqual([false, true, true]);
  });

  test("capturing the beat at a menu gives the beat before it, whose restore runs the menu's logic again and raises the menu", (context) => {
    const story = memoryStory(COUNTED_MENU, context);
    expect(runText(story)).toBe("Before.");
    const menu = run(story);
    expect(menu.standing.status).toBe("choosing");
    expect(story.perform({ op: "captureBeat", kind: "delta", as: "at-menu" })).toEqual({ op: "captureBeat", snapshot: "at-menu" });
    expect(story.perform({ op: "captureBeat", kind: "delta", as: "at-menu-again" })).toEqual({ op: "captureBeat", snapshot: "at-menu" });
    story.perform({ op: "choose", index: 1 });
    expect([runText(story), runText(story)]).toEqual(["Went right.", "After 12."]);
    expect(story.perform({ op: "restore", snapshot: "at-menu" })).toEqual({ op: "restore", ok: true });
    expect(story.perform({ op: "standing" })).toMatchObject({ status: "ready" });
    expect(story.perform({ op: "global", name: "picked" })).toEqual({ op: "global", ok: true, value: 0 });
    expect(run(story).stop).toEqual(menu.stop);
  });

  test("capturing the beat while a run is paused inside it gives the beat's start, whose restore runs the whole beat again", (context) => {
    const story = memoryStory(COUNTED_MENU, context);
    expect(story.perform({ op: "run", options: { steps: 2 } }).standing.status).toBe("paused");
    story.perform({ op: "captureBeat", kind: "keyframe", as: "paused" });
    expect(runText(story)).toBe("Before.");
    expect(story.perform({ op: "restore", snapshot: "paused" })).toEqual({ op: "restore", ok: true });
    expect(story.perform({ op: "standing" })).toMatchObject({ status: "ready", at: "main.sd:4:1" });
    expect(runText(story)).toBe("Before.");
  });

  test("a released snapshot that nothing else holds is stale, and so is a released beat once a reset empties the history", (context) => {
    const story = memoryStory(STEPS, context);
    story.perform({ op: "capture", kind: "keyframe", as: "first" });
    run(story);
    story.perform({ op: "capture", kind: "delta", as: "after-one" });
    story.perform({ op: "releaseSnapshot", snapshot: "after-one" });
    expect(story.perform({ op: "restore", snapshot: "after-one" })).toEqual({
      op: "restore",
      ok: false,
      failure: { kind: "staleSnapshot" },
    });
    expect(story.perform({ op: "restore", snapshot: "first" })).toEqual({ op: "restore", ok: true });
    run(story);
    story.perform({ op: "captureBeat", kind: "delta", as: "beat" });
    story.perform({ op: "releaseSnapshot", snapshot: "beat" });
    expect(story.perform({ op: "restore", snapshot: "beat" })).toEqual({ op: "restore", ok: true });
    story.perform({ op: "reset", seed: 1 });
    expect(story.perform({ op: "history", as: "h" }).beats).toEqual([]);
    expect(story.perform({ op: "restore", snapshot: "beat" })).toEqual({
      op: "restore",
      ok: false,
      failure: { kind: "staleSnapshot" },
    });
  });

  test("a snapshot taken at the beat before a menu raises the menu again, and the history keeps the decision taken there", (context) => {
    const story = memoryStory(MENU, context);
    expect(runText(story)).toBe("Before.");
    story.perform({ op: "captureBeat", kind: "keyframe", as: "before" });
    const menu = run(story);
    expect(choicesOf(menu.stop)).toEqual(["Left", "Right"]);
    expect(story.perform({ op: "choose", index: 1 })).toEqual({ op: "choose", ok: true });
    expect(runText(story)).toBe("Went right.");
    expect(runText(story)).toBe("After 2.");
    const before = story.perform({ op: "history", as: "h" }).beats.find((beat) => beat.snapshot === "before");
    expect(before?.decisions).toEqual(["main.sd:9:5"]);
    expect(story.perform({ op: "restore", snapshot: "before" })).toEqual({ op: "restore", ok: true });
    expect(run(story)).toEqual(menu);
    expect(story.perform({ op: "global", name: "picked" })).toEqual({ op: "global", ok: true, value: 0 });
    expect(story.perform({ op: "history", as: "g" }).beats.map((beat) => beat.snapshot)).toEqual(["h-1", "before"]);
  });

  test("a released snapshot that the history still holds restores", (context) => {
    const story = memoryStory(STEPS, context);
    run(story);
    story.perform({ op: "captureBeat", kind: "keyframe", as: "one" });
    run(story);
    expect(story.perform({ op: "releaseSnapshot", snapshot: "one" })).toEqual({ op: "releaseSnapshot" });
    expect(story.perform({ op: "restore", snapshot: "one" })).toEqual({ op: "restore", ok: true });
    expect(runText(story)).toMatch(/^Two 1 2 /);
  });

  test("the history keeps the last rewindBeats beats, and an older one stays restorable from it", (context) => {
    const story = memoryStory(STEPS, context, { rewindBeats: 2 });
    run(story);
    run(story);
    run(story);
    const history = story.perform({ op: "history", as: "h" });
    expect(history.beats.map((beat) => beat.snapshot)).toEqual(["h-1", "h-2"]);
    expect(story.perform({ op: "restore", snapshot: "h-1" })).toEqual({ op: "restore", ok: true });
    expect(runText(story)).toBe("Three 11 4.");
  });

  test("a capture in the middle of a beat restores there, and no save can be written from it", (context) => {
    const story = memoryStory(STEPS, context);
    run(story);
    expect(story.perform({ op: "run", options: { steps: 2 } }).stop).toEqual({ kind: "stepLimit" });
    story.perform({ op: "capture", kind: "delta", as: "inside" });
    const two = runText(story);
    expect(story.perform({ op: "restore", snapshot: "inside" })).toEqual({ op: "restore", ok: true });
    expect(story.perform({ op: "toSave", gameVersion: "", as: "inside-save" })).toEqual({
      op: "toSave",
      ok: false,
      failure: { kind: "noBeatStart" },
    });
    expect(runText(story)).toBe(two);
  });
});
