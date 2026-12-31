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

const BUSY = lines(
  "store rounds = 0",
  "store seen = {}",
  "store add = nil",
  "store read = nil",
  "",
  "scene start",
  "  & make()",
  "  -> hub",
  "end",
  "",
  "scene hub",
  "  local here = rounds",
  "  & rounds = rounds + 1",
  "  & seen[rounds] = add()",
  '  Round {rounds} of {#seen}: {read()}, {cycle|"odd"|"even"}, {math.random(1, 1000)}.',
  "  <- aside",
  "  choose",
  "    + [Stay {here}]",
  "      & seen[rounds] = seen[rounds] * 10",
  "      Stayed at {here}: {seen[rounds]}.",
  "    * [Rest once]",
  "      & add()",
  "      Rested: {read()}.",
  "  end",
  "  -> hub",
  "end",
  "",
  "scene aside",
  "  local bonus = rounds * 100",
  "  choose",
  "    + [Take {bonus}]",
  "      & rounds = rounds + 1",
  "      Took {bonus}.",
  "  end",
  "  -> hub",
  "end",
  "",
  "function make()",
  "  local count = 0",
  "  add = function() count = count + 1 return count end",
  "  read = function() return count end",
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

  test("loading a snapshot makes its own beat the whole history, and the story plays on from it as it did", (context) => {
    const story = memoryStory(STEPS, context);
    run(story);
    story.perform({ op: "capture", kind: "keyframe", as: "one" });
    const two = run(story);
    story.perform({ op: "capture", kind: "delta", as: "two" });
    expect(story.perform({ op: "canRestore", snapshot: "one", placement: "exact" })).toEqual({ op: "canRestore", restorable: true });
    expect(story.perform({ op: "snapshotNeeds", snapshot: "one" })).toEqual({ op: "snapshotNeeds", needs: [] });
    expect(story.perform({ op: "snapshotNeeds", snapshot: "two" })).toEqual({ op: "snapshotNeeds", needs: ["one"] });
    expect(story.perform({ op: "snapshotsSize", snapshots: ["one", "two"] })).toEqual({ op: "snapshotsSize", measured: true });
    expect(story.perform({ op: "loadSnapshot", snapshot: "one" })).toEqual({ op: "loadSnapshot", ok: true });
    expect(story.perform({ op: "global", name: "t" })).toEqual({ op: "global", ok: true, value: { a: 1 } });
    expect(story.perform({ op: "history", as: "loaded" }).beats).toMatchObject([{ snapshot: "loaded-1", waited: true }]);
    expect(run(story)).toEqual(two);
    expect(story.perform({ op: "history", as: "played" }).beats).toMatchObject([{ snapshot: "loaded-1" }, { snapshot: "played-2" }]);
  });

  test("a snapshot after a choice needs the menu's and cannot be loaded, and going back to it plays the choice on", (context) => {
    const story = memoryStory(MENU, context);
    run(story);
    run(story);
    story.perform({ op: "captureBeat", kind: "delta", as: "menu" });
    story.perform({ op: "choose", index: 1 });
    story.perform({ op: "captureBeat", kind: "keyframe", as: "after" });
    const taken = run(story);
    expect(story.perform({ op: "snapshotNeeds", snapshot: "after" })).toEqual({ op: "snapshotNeeds", needs: ["menu"] });
    expect(story.perform({ op: "loadSnapshot", snapshot: "after" })).toEqual({ op: "loadSnapshot", ok: false, failure: { kind: "unloadable" } });
    expect(story.perform({ op: "restore", snapshot: "after", placement: "exact" })).toEqual({ op: "restore", ok: true });
    expect(run(story)).toEqual(taken);
    expect(story.perform({ op: "loadSnapshot", snapshot: "menu" })).toEqual({ op: "loadSnapshot", ok: true });
    expect(story.perform({ op: "history", as: "loaded" }).beats).toMatchObject([{ snapshot: "loaded-1", decisions: ["main.sd:9:5"] }]);
  });

  test("a released snapshot is declined by every operation that names it", (context) => {
    const story = memoryStory(STEPS, context);
    story.perform({ op: "capture", kind: "keyframe", as: "kept" });
    run(story);
    story.perform({ op: "capture", kind: "keyframe", as: "released" });
    story.perform({ op: "capture", kind: "keyframe", as: "after" });
    story.perform({ op: "reset", seed: 1 });
    story.perform({ op: "releaseSnapshot", snapshot: "released" });
    expect(story.perform({ op: "canRestore", snapshot: "released" })).toEqual({ op: "canRestore", restorable: false });
    expect(story.perform({ op: "loadSnapshot", snapshot: "released" })).toEqual({
      op: "loadSnapshot",
      ok: false,
      failure: { kind: "staleSnapshot" },
    });
    expect(story.perform({ op: "snapshotNeeds", snapshot: "released" })).toEqual({ op: "snapshotNeeds", needs: null });
    expect(story.perform({ op: "snapshotsSize", snapshots: ["kept", "released"] })).toEqual({ op: "snapshotsSize", measured: false });
    expect(story.perform({ op: "snapshotsSize", snapshots: ["kept", "after"] })).toEqual({ op: "snapshotsSize", measured: true });
    expect(story.perform({ op: "canRestore", snapshot: "kept" })).toEqual({ op: "canRestore", restorable: true });
  });

  test("a run that skips the history records nothing and keeps no start of its beat, so a menu it stops at is captured as it stands", (context) => {
    const story = memoryStory(COUNTED_MENU, context);
    story.perform({ op: "run", options: { history: "skip" } });
    const menu = story.perform({ op: "run", options: { history: "skip" } });
    expect(menu.standing.status).toBe("choosing");
    expect(story.perform({ op: "history", as: "h" })).toEqual({ op: "history", beats: [] });
    story.perform({ op: "captureBeat", kind: "delta", as: "showing" });
    story.perform({ op: "choose", index: 0 });
    const taken = story.perform({ op: "run", options: { history: "skip" } });
    expect(story.perform({ op: "restore", snapshot: "showing" })).toEqual({ op: "restore", ok: true });
    expect(story.perform({ op: "global", name: "picked" })).toEqual({ op: "global", ok: true, value: 10 });
    expect(run(story).stop).toEqual(menu.stop);
    story.perform({ op: "choose", index: 0 });
    expect(story.perform({ op: "run", options: { history: "skip" } })).toEqual(taken);
  });

  test("going back puts counts, alternators, a thread's choices and a captured variable where they were, whichever snapshot the story comes from", (context) => {
    const story = memoryStory(BUSY, context);
    const taken: { as: string; next: ReturnType<typeof run> }[] = [];
    for (let at = 0; at < 12; at += 1) {
      const as = `at-${at + 1}`;
      story.perform({ op: "capture", kind: at % 4 === 0 ? "keyframe" : "delta", as });
      const next = run(story);
      taken.push({ as, next });
      if (next.stop.kind === "choices") {
        story.perform({ op: "choose", index: at % next.stop.choices.length });
      }
    }
    expect(new Set(taken.map(({ next }) => JSON.stringify(next))).size).toBeGreaterThan(8);
    for (const at of [10, 3, 7, 0, 5, 11, 1]) {
      const { as, next } = taken[at]!;
      expect(story.perform({ op: "restore", snapshot: as })).toEqual({ op: "restore", ok: true });
      expect(run(story)).toEqual(next);
    }
  });
});
