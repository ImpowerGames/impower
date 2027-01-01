import { describe, expect, test } from "vitest";
import type { SaveHistory } from "../../src/vm";
import type { RecordOf } from "../corpus/caseFormat";
import type { CorpusStory } from "../corpus/CorpusStory";
import { choicesOf, lines, mainFile, memoryStory, playOn, run, runText } from "./memoryRecordingHarness";

const PAY_SITE = "main.sd:8:5";
const LEAVE_SITE = "main.sd:11:5";

const TOLL = lines(
  "store total = 0",
  "",
  "scene start",
  "  First {total}.",
  "  & total = total + 1",
  "  Second {total}.",
  "  choose",
  "    * [Pay]",
  "      & total = total + 10",
  "      Paid {total}.",
  "    * [Leave]",
  "      & total = total + 100",
  "      Left {total}.",
  "  end",
  "  After {total}.",
  "end",
);

const OTHER = lines(
  "store total = 0",
  "",
  "scene start",
  "  Here {total}.",
  "  -> other",
  "end",
  "",
  "scene other",
  "  & total = total + 1",
  "  There {total}.",
  "  Beyond {total}.",
  "end",
);

const HISTORIES: readonly SaveHistory[] = ["beat", "history", "reached"];

const saveAt = (story: CorpusStory, snapshot: string, history: SaveHistory, as: string): void => {
  const before = story.perform({ op: "standing" });
  expect(story.perform({ op: "canSaveAt", snapshot })).toEqual({ op: "canSaveAt", savable: true });
  expect(story.perform({ op: "toSaveAt", snapshot, gameVersion: "", history, as })).toEqual({ op: "toSaveAt", ok: true });
  expect(story.perform({ op: "standing" })).toEqual(before);
};

const load = (story: CorpusStory, save: string) => {
  const loaded = story.perform({ op: "loadSave", save });
  if (!loaded.ok) {
    throw new Error(`The save ${save} failed to load: ${loaded.failure.message}`);
  }
  const { beats } = story.perform({ op: "history", as: `loaded-${save}` });
  return { loaded, beats, decisions: beats.map((beat) => beat.decisions) };
};

const playToMenu = (story: CorpusStory): RecordOf<"run"> => {
  expect([runText(story), runText(story)]).toEqual(["First 0.", "Second 1."]);
  const menu = run(story);
  expect(choicesOf(menu.stop)).toEqual(["Pay", "Leave"]);
  return menu;
};

describe("a save written at a snapshot", () => {
  test.for(HISTORIES)("at a menu, before and after a choice there, with history %s", (history, context) => {
    const story = memoryStory(TOLL, context);
    const menu = playToMenu(story);
    story.perform({ op: "captureBeat", kind: "keyframe", as: "at-menu" });
    saveAt(story, "at-menu", history, "before-choice");
    story.perform({ op: "choose", index: 0 });
    expect(playOn(story).beats).toEqual(["Paid 11.", "After 11."]);
    saveAt(story, "at-menu", history, "after-choice");

    const earlier = history === "history" ? [[], []] : [];
    for (const save of ["before-choice", "after-choice"]) {
      const { loaded, decisions } = load(story, save);
      expect(loaded).toMatchObject({ report: { exact: true, chosen: null }, chose: null });
      expect(decisions).toEqual([...earlier, save === "after-choice" && history !== "reached" ? [PAY_SITE] : []]);
      expect(story.perform({ op: "global", name: "total" })).toEqual({ op: "global", ok: true, value: 1 });
      expect(run(story).stop).toEqual(menu.stop);
    }
    story.perform({ op: "choose", index: 1 });
    expect(playOn(story).beats).toEqual(["Left 101.", "After 101."]);
  });

  test.for(HISTORIES)("after a choice that another choice replaces, with history %s", (history, context) => {
    const story = memoryStory(TOLL, context);
    playToMenu(story);
    story.perform({ op: "captureBeat", kind: "keyframe", as: "at-menu" });
    story.perform({ op: "choose", index: 0 });
    story.perform({ op: "captureBeat", kind: "delta", as: "after-pay" });
    saveAt(story, "after-pay", history, "before-leave");
    expect(playOn(story).beats).toEqual(["Paid 11.", "After 11."]);
    expect(story.perform({ op: "restore", snapshot: "at-menu" })).toEqual({ op: "restore", ok: true });
    run(story);
    story.perform({ op: "choose", index: 1 });
    expect(playOn(story).beats).toEqual(["Left 101.", "After 101."]);
    saveAt(story, "after-pay", history, "after-leave");
    saveAt(story, "at-menu", history, "menu-after-leave");

    for (const save of ["before-leave", "after-leave"]) {
      const { loaded } = load(story, save);
      expect(loaded).toMatchObject({ report: { exact: true, chosen: "taken" }, chose: { index: 0 } });
      expect(playOn(story).beats).toEqual(["Paid 11.", "After 11."]);
    }
    expect(load(story, "menu-after-leave").decisions.at(-1)).toEqual(history === "reached" ? [] : [LEAVE_SITE]);
  });

  test.for(HISTORIES)("of a beat the story has played past, with history %s", (history, context) => {
    const story = memoryStory(TOLL, context);
    expect(runText(story)).toBe("First 0.");
    story.perform({ op: "captureBeat", kind: "keyframe", as: "at-first" });
    expect(runText(story)).toBe("Second 1.");
    saveAt(story, "at-first", history, "first");
    const { loaded, beats } = load(story, "first");
    expect(loaded).toMatchObject({ report: { exact: true, chosen: null } });
    expect(beats.map((beat) => beat.waited)).toEqual(history === "history" ? [false, true] : [true]);
    expect(playOn(story).beats).toEqual(["Second 1."]);
  });

  test("after a choice first captured by capture holds the choice", (context) => {
    const story = memoryStory(TOLL, context);
    playToMenu(story);
    story.perform({ op: "choose", index: 0 });
    story.perform({ op: "capture", kind: "keyframe", as: "after-pay" });
    expect(story.perform({ op: "captureBeat", kind: "keyframe", as: "after-pay-beat" })).toEqual({
      op: "captureBeat",
      snapshot: "after-pay",
    });
    saveAt(story, "after-pay", "reached", "paid");
    expect(playOn(story).beats).toEqual(["Paid 11.", "After 11."]);
    expect(load(story, "paid").loaded).toMatchObject({ report: { chosen: "taken" }, chose: { index: 0 } });
    expect(playOn(story).beats).toEqual(["Paid 11.", "After 11."]);
  });

  test("as reached at a plain capture, before and after a later run", (context) => {
    const story = memoryStory(TOLL, context);
    expect(runText(story)).toBe("First 0.");
    story.perform({ op: "capture", kind: "keyframe", as: "after-first" });
    saveAt(story, "after-first", "reached", "before-run");
    expect(runText(story)).toBe("Second 1.");
    saveAt(story, "after-first", "reached", "after-run");
    for (const save of ["before-run", "after-run"]) {
      const { loaded, beats } = load(story, save);
      expect(loaded).toMatchObject({ report: { exact: true, chosen: null } });
      expect(beats).toMatchObject([{ waited: save === "after-run", rewindFloor: false, decisionsFixed: false, decisions: [] }]);
      expect(runText(story)).toBe("Second 1.");
    }
  });

  test("of a released snapshot is declined as stale", (context) => {
    const story = memoryStory(TOLL, context);
    expect(runText(story)).toBe("First 0.");
    story.perform({ op: "capture", kind: "delta", as: "first" });
    saveAt(story, "first", "beat", "held");
    story.perform({ op: "releaseSnapshot", snapshot: "first" });
    expect(story.perform({ op: "canSaveAt", snapshot: "first" })).toEqual({ op: "canSaveAt", savable: false });
    for (const history of HISTORIES) {
      expect(story.perform({ op: "toSaveAt", snapshot: "first", gameVersion: "", history, as: `stale-${history}` })).toEqual({
        op: "toSaveAt",
        ok: false,
        failure: { kind: "staleSnapshot" },
      });
    }
    expect(runText(story)).toBe("Second 1.");
  });

  test("of a snapshot whose scene an edit removed is unrestorable", (context) => {
    const story = memoryStory(OTHER, context);
    expect(runText(story)).toBe("Here 0.");
    story.perform({ op: "captureBeat", kind: "keyframe", as: "here" });
    expect(runText(story)).toBe("There 1.");
    story.perform({ op: "captureBeat", kind: "keyframe", as: "there" });
    story.edit(mainFile(OTHER.replace("scene other\n", "scene other\n  Inserted.\n")));
    saveAt(story, "there", "reached", "moved");
    story.edit(mainFile(lines("store total = 0", "", "scene start", "  Here {total}.", "  Alone {total}.", "end")));
    expect(story.perform({ op: "canSaveAt", snapshot: "there" })).toEqual({ op: "canSaveAt", savable: false });
    for (const history of HISTORIES) {
      expect(story.perform({ op: "toSaveAt", snapshot: "there", gameVersion: "", history, as: `gone-${history}` })).toEqual({
        op: "toSaveAt",
        ok: false,
        failure: { kind: "unrestorable" },
      });
    }
    saveAt(story, "here", "reached", "still-here");
    expect(load(story, "still-here").loaded).toMatchObject({ report: { exact: true } });
    expect(runText(story)).toBe("Alone 0.");
    story.edit(mainFile(OTHER));
    expect(load(story, "moved").loaded).toMatchObject({ report: { exact: true } });
    expect(runText(story)).toBe("Beyond 1.");
  });
});
