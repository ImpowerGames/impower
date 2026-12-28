import { describe, expect, test } from "vitest";
import { mainFile, choicesOf, lines, memoryStory, playOn, run, runText } from "./memoryRecordingHarness";

const COUNTED = (deleted: boolean) =>
  lines(
    "store n = 0",
    "store t = { k = 0 }",
    "",
    "function tick()",
    "  return 0",
    "end",
    "",
    "scene start",
    "  One {n}.",
    "  & n = n + 1",
    "  & t.k = t.k + 10",
    "  & tick()",
    "  Two {n} {t.k}.",
    "  & n = n + 1",
    "  & t.k = t.k + 10",
    "  & tick()",
    "  Three {n} {t.k}.",
    ...(deleted ? [] : ["  & n = n + 5"]),
    "  Four {n} {t.k}.",
    "end",
  );

const OPTIONS = lines(
  "store rounds = 0",
  "",
  "scene start",
  '  Round {rounds} {cycle|"a"|"b"|"c"}.',
  "  & rounds = rounds + 1",
  "  choose",
  "    * [Once]",
  "      Took it once.",
  "    + [Again]",
  "      Took it again.",
  "    * [Leave]",
  "      -> done",
  "  end",
  "  -> start",
  "end",
  "",
  "scene done",
  "  Left after {rounds}.",
  "end",
);

const WRAP = lines("store k = 0", "", "scene start", "  Intro.", "  W1.", "  W2.", "  W3.", "  W4.", "  Outro.", "end");

const OTHER = lines("scene start", "  -> other", "end", "", "scene other", "  L1.", "  L2.", "  L3.", "end");

const CALLED = lines(
  "store f = nil",
  "store t = {}",
  "store got = nil",
  "",
  "function replace()",
  '  f = function(x) return "new" .. x end',
  "  t = { f = f }",
  "  type = f",
  "  math = { floor = f }",
  '  display("Replaced.")',
  "  return 1",
  "end",
  "",
  "scene start",
  '  & f = function(x) return "old" .. x end',
  "  & t = { f = f }",
  "  Before.",
  "  & got = f(replace()) .. t.f(2)",
  "  Got {got}.",
  '  & t = { f = function(x) return "held" .. x end }',
  "  & got = t.f(replace()) .. f(2)",
  "  Got {got}.",
  "  & type = nil",
  "  & math = nil",
  "  & got = type(replace())",
  "  Got {got}.",
  "  & math = nil",
  "  & got = math.floor(replace())",
  "  Got {got}.",
  "  & math = nil",
  "  & got = math:floor(replace())",
  "  Got {got} {type(1)} {math.floor(1)}.",
  "end",
);

describe("a save written and loaded into the same program", () => {
  test("written while a call's argument runs, keeps the function the call read before it", (context) => {
    const story = memoryStory(CALLED, context);
    expect([runText(story), runText(story)]).toEqual(["Before.", "Replaced."]);
    story.perform({ op: "toSave", gameVersion: "", as: "in-variable-call" });
    expect(story.perform({ op: "loadSave", save: "in-variable-call" })).toMatchObject({ ok: true, report: { exact: true, warnings: [] } });
    expect([runText(story), runText(story)]).toEqual(["Got old1new2.", "Replaced."]);
    story.perform({ op: "toSave", gameVersion: "", as: "in-field-call" });
    expect(story.perform({ op: "loadSave", save: "in-field-call" })).toMatchObject({ ok: true, report: { exact: true, warnings: [] } });
    expect(runText(story)).toBe("Got held1new2.");
    for (const [call, shown] of [
      ["builtin", "Got number."],
      ["library", "Got 1."],
      ["colon", "Got 1 new1 new1."],
    ]) {
      const save = `in-${call}-call`;
      expect(runText(story)).toBe("Replaced.");
      story.perform({ op: "toSave", gameVersion: "", as: save });
      expect(story.perform({ op: "loadSave", save })).toMatchObject({ ok: true, report: { exact: true, warnings: [] } });
      expect(runText(story)).toBe(shown);
    }
  });

  test("continues to the beats and state the story had when it was written", (context) => {
    const story = memoryStory(COUNTED(false), context);
    expect([runText(story), runText(story)]).toEqual(["One 0.", "Two 1 10."]);
    expect(story.perform({ op: "toSave", gameVersion: "1.2.0", as: "at-two" })).toEqual({ op: "toSave", ok: true });
    const rest = playOn(story);
    expect(rest.beats).toEqual(["Three 2 20.", "Four 7 20."]);
    const loaded = story.perform({ op: "loadSave", save: "at-two" });
    expect(loaded).toMatchObject({ ok: true, report: { exact: true, warnings: [], chosen: null }, chose: null });
    expect(story.perform({ op: "global", name: "n" })).toEqual({ op: "global", ok: true, value: 1 });
    expect(playOn(story)).toEqual(rest);
  });

  test("written at a menu, raises the menu again and keeps the counts of the once-only choice and the alternator", (context) => {
    const story = memoryStory(OPTIONS, context);
    expect(runText(story)).toBe("Round 0 a.");
    expect(choicesOf(run(story).stop)).toEqual(["Once", "Again", "Leave"]);
    story.perform({ op: "choose", index: 0 });
    expect(runText(story)).toBe("Took it once.");
    expect(runText(story)).toBe("Round 1 b.");
    const menu = run(story);
    expect(choicesOf(menu.stop)).toEqual(["Again", "Leave"]);
    expect(story.perform({ op: "toSave", gameVersion: "", as: "at-menu" })).toEqual({ op: "toSave", ok: true });
    story.perform({ op: "choose", index: 1 });
    expect(runText(story)).toBe("Left after 2.");
    expect(story.perform({ op: "loadSave", save: "at-menu" })).toMatchObject({ ok: true, report: { exact: true } });
    expect(run(story)).toEqual(menu);
    story.perform({ op: "choose", index: 0 });
    expect(runText(story)).toBe("Took it again.");
    expect(runText(story)).toBe("Round 2 c.");
  });

  test("written just after a choice, takes that choice again when it loads", (context) => {
    const story = memoryStory(OPTIONS, context);
    run(story);
    run(story);
    story.perform({ op: "choose", index: 1 });
    expect(story.perform({ op: "toSave", gameVersion: "", as: "after-choice" })).toEqual({ op: "toSave", ok: true });
    expect(runText(story)).toBe("Took it again.");
    const loaded = story.perform({ op: "loadSave", save: "after-choice" });
    expect(loaded).toMatchObject({ ok: true, report: { chosen: "taken" }, chose: { index: 1 } });
    expect(runText(story)).toBe("Took it again.");
  });
});

describe("a save loaded into an edited program", () => {
  test("is placed exactly at the beat it was written at when a line was inserted above it", (context) => {
    const story = memoryStory(COUNTED(false), context);
    run(story);
    run(story);
    story.perform({ op: "toSave", gameVersion: "", as: "at-two" });
    story.edit(mainFile(COUNTED(false).replace("scene start\n", "scene start\n  Zero.\n")));
    const loaded = story.perform({ op: "loadSave", save: "at-two" });
    expect(loaded).toMatchObject({ ok: true, report: { beat: 2, beats: 3, exact: true, warnings: [] } });
    expect(playOn(story).beats).toEqual(["Three 2 20.", "Four 7 20."]);
  });

  test("is placed with a warning after the loop its newest position was newly wrapped in", (context) => {
    const story = memoryStory(WRAP, context, { saveHistory: 1 });
    expect([runText(story), runText(story)]).toEqual(["Intro.", "W1."]);
    story.perform({ op: "toSave", gameVersion: "", as: "at-w1" });
    story.edit(mainFile(WRAP.replace("  W1.\n  W2.\n  W3.\n  W4.\n", "  while k < 1 do\n    W1.\n    W2.\n    W3.\n    W4.\n    & k = k + 1\n  end\n")));
    const loaded = story.perform({ op: "loadSave", save: "at-w1" });
    expect(loaded).toMatchObject({ ok: true, report: { exact: false } });
    expect(loaded.ok && loaded.report.warnings.join(" ")).toMatch(/loop/);
    expect(playOn(story).beats).toEqual(["Outro."]);
  });

  test("is placed at the newest earlier beat whose position remains when its newest statement was deleted, with that beat's state", (context) => {
    const story = memoryStory(COUNTED(false), context);
    expect([runText(story), runText(story), runText(story)]).toEqual(["One 0.", "Two 1 10.", "Three 2 20."]);
    story.perform({ op: "toSave", gameVersion: "", as: "at-three" });
    story.edit(mainFile(COUNTED(true)));
    const loaded = story.perform({ op: "loadSave", save: "at-three" });
    expect(loaded).toMatchObject({ ok: true, report: { beat: 2, beats: 4, exact: true } });
    expect(story.perform({ op: "global", name: "n" })).toEqual({ op: "global", ok: true, value: 1 });
    expect(playOn(story).beats).toEqual(["Three 2 20.", "Four 2 20."]);
  });

  test("written just after a choice that an edit removed, stands at the menu's beat and reports the choice unplaced", (context) => {
    const story = memoryStory(OPTIONS, context);
    expect(runText(story)).toBe("Round 0 a.");
    run(story);
    story.perform({ op: "choose", index: 1 });
    expect(story.perform({ op: "toSave", gameVersion: "", as: "after-choice" })).toEqual({ op: "toSave", ok: true });
    story.edit(mainFile(OPTIONS.replace("    + [Again]\n      Took it again.\n", "")));
    const loaded = story.perform({ op: "loadSave", save: "after-choice" });
    expect(loaded).toMatchObject({ ok: true, report: { chosen: "unplaced" }, chose: null });
    expect(choicesOf(run(story).stop)).toEqual(["Once", "Leave"]);
  });

  test("is refused, naming the flow, when no beat it holds can be placed", (context) => {
    const story = memoryStory(OTHER, context, { saveHistory: 3 });
    expect([runText(story), runText(story), runText(story)]).toEqual(["L1.", "L2.", "L3."]);
    story.perform({ op: "toSave", gameVersion: "", as: "in-other" });
    story.edit(mainFile(lines("scene start", "  Something else.", "end")));
    expect(story.perform({ op: "loadSave", save: "in-other" })).toMatchObject({
      ok: false,
      failure: { kind: "unplaced", flow: "other" },
    });
  });
});
