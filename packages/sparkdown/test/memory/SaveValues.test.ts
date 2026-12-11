import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import type { CorpusStory } from "../corpus/CorpusStory";
import { choicesOf, lines, mainFile, memoryStory, run, runText } from "./memoryRecordingHarness";

const VALUES = lines(
  "store n = 0",
  "store t = { a = 1 }",
  "",
  "scene start",
  '  Round {n} {t.a} {cycle|"a"|"b"|"c"}.',
  "  & n = n + 1",
  "  choose",
  "    * [Once]",
  "      Took it once.",
  "    + [Again]",
  "      Took it again.",
  "  end",
  "  -> start",
  "end",
);

const CHOICE_KEY = "place:0:7:inmemory:///main.sd";
const CYCLE_KEY = "place:0:4:inmemory:///main.sd";

const LOCALS = lines(
  "store seen = 0",
  "",
  "scene start",
  "  local x = 1",
  "  local t = { a = 2 }",
  "  First {x} {t.a}.",
  "  & x = x + 1",
  "  Second {x} {t.a}.",
  "end",
);

const LOCALS_ELSEWHERE = lines(
  "store seen = 0",
  "",
  "scene start",
  "  -> inside",
  "end",
  "",
  "scene inside",
  "  local x = 1",
  "  local t = { a = 2 }",
  "  First {x} {t.a}.",
  "  Second {x} {t.a}.",
  "end",
);

const PARTIAL = lines("store t = { a = 1, f = function() return 1 end }", "", "scene start", "  Hello.", "end");

const RANDOM = lines("scene start", "  Drew {math.random(1, 1000)}.", "  Drew {math.random(1, 1000)}.", "end");

const INSTANCE = lines(
  "define hero as character with",
  '  name = "Hero"',
  "  store hp = 7",
  "end",
  "",
  "scene start",
  "  Health {character.hero.hp}.",
  "  & character.hero.hp = character.hero.hp - 2",
  "  Health {character.hero.hp}.",
  "end",
);

const DECLARED_ERROR = lines(
  "store n = 0",
  "store roll = math.random(1, 1000)",
  'store broken = roll == 383 and error("declared") or 0',
  "",
  "scene start",
  "  Count {n}.",
  "end",
);

const FIELDS = lines("store t = { a = 1, b = 2 }", "", "scene start", "  Has {t.a} {tostring(t.b)}.", "  Has {t.a} {tostring(t.b)}.", "end");

const TUNNEL = lines(
  "scene start",
  "  local a = 1",
  "  -> inner ->",
  "  After {a}.",
  "  done",
  "  branch inner",
  "    In {a}.",
  "    & a = a + 1",
  "    Still {a}.",
  "    ->->",
  "  end",
  "end",
);

const valueOf = (story: CorpusStory, key: string) =>
  story.perform({ op: "saveValues" }).values.find((value) => value.key === key)?.value;

const pastOnce = (story: CorpusStory) => {
  expect(runText(story)).toBe("Round 0 1 a.");
  expect(choicesOf(run(story).stop)).toEqual(["Once", "Again"]);
  story.perform({ op: "choose", index: 0 });
  expect(runText(story)).toBe("Took it once.");
  expect(runText(story)).toBe("Round 1 1 b.");
};

describe("the values of a save", () => {
  test("list the seed, every store and store field, every flow's visits and each visited once-only choice and alternator, sorted by key", (context) => {
    const story = memoryStory(VALUES, context);
    pastOnce(story);
    expect(story.perform({ op: "saveValues" }).values).toEqual([
      { key: CYCLE_KEY, value: 2 },
      { key: CHOICE_KEY, value: 1 },
      { key: "seed", value: 76 },
      { key: "store:n", value: 1 },
      { key: "store:t", value: { entries: [{ key: "a", value: 1 }] } },
      { key: "store:t.a", value: 1 },
      { key: "visits:start", value: 1 },
    ]);
  });

  test("list a store whose table holds an entry with no literal form as a partial table", (context) => {
    const story = memoryStory(PARTIAL, context);
    expect(runText(story)).toBe("Hello.");
    expect(valueOf(story, "store:t")).toEqual({ entries: [{ key: "a", value: 1 }], partial: true });
  });

  test("take a store: change, which the story then reads", (context) => {
    const story = memoryStory(VALUES, context);
    pastOnce(story);
    expect(story.perform({ op: "applySaveValues", changes: [{ key: "store:n", value: 40 }] })).toEqual({ op: "applySaveValues", skipped: [] });
    expect(story.perform({ op: "global", name: "n" })).toEqual({ op: "global", ok: true, value: 40 });
  });

  test("take a change to one field of a store's table", (context) => {
    const story = memoryStory(VALUES, context);
    pastOnce(story);
    story.perform({ op: "applySaveValues", changes: [{ key: "store:t.a", value: 9 }] });
    expect(valueOf(story, "store:t")).toEqual({ entries: [{ key: "a", value: 9 }] });
  });

  test("take a visits: change", (context) => {
    const story = memoryStory(VALUES, context);
    pastOnce(story);
    story.perform({ op: "applySaveValues", changes: [{ key: "visits:start", value: 7 }] });
    expect(valueOf(story, "visits:start")).toBe(7);
  });

  test("take a place: change, which offers a once-only choice again", (context) => {
    const story = memoryStory(VALUES, context);
    pastOnce(story);
    story.perform({ op: "applySaveValues", changes: [{ key: CHOICE_KEY, value: 0 }, { key: CYCLE_KEY, value: 0 }] });
    expect(valueOf(story, CHOICE_KEY)).toBe(undefined);
    expect(choicesOf(run(story).stop)).toEqual(["Once", "Again"]);
  });

  test("take a form: change, the count named by its saved form, which turns back into its place: key", (context) => {
    const story = memoryStory(VALUES, context);
    pastOnce(story);
    expect(story.perform({ op: "savedKey", key: CHOICE_KEY, as: "once" })).toEqual({ op: "savedKey", found: true });
    expect(story.perform({ op: "savedKey", key: "place:3:7:inmemory:///main.sd", as: "nowhere" })).toEqual({ op: "savedKey", found: false });
    expect(story.perform({ op: "placeSavedKey", form: "once" })).toEqual({ op: "placeSavedKey", key: CHOICE_KEY });
    expect(story.perform({ op: "applySaveValues", changes: [{ form: "once", value: 0 }] })).toEqual({ op: "applySaveValues", skipped: [] });
    expect(choicesOf(run(story).stop)).toEqual(["Once", "Again"]);
  });

  test("turn a form: key into the place: key its count has after an edit that moved its line", (context) => {
    const story = memoryStory(VALUES, context);
    pastOnce(story);
    expect(story.perform({ op: "savedKey", key: CHOICE_KEY, as: "once" })).toEqual({ op: "savedKey", found: true });
    story.edit(mainFile(VALUES.replace("scene start\n", "scene start\n  Opening.\n")));
    expect(story.perform({ op: "placeSavedKey", form: "once" })).toEqual({
      op: "placeSavedKey",
      key: "place:0:8:inmemory:///main.sd",
    });
  });

  test("turn a form: key into no place: key after an edit that removed its option", (context) => {
    const story = memoryStory(VALUES, context);
    pastOnce(story);
    expect(story.perform({ op: "savedKey", key: CHOICE_KEY, as: "once" })).toEqual({ op: "savedKey", found: true });
    story.edit(mainFile(VALUES.replace("    * [Once]\n      Took it once.\n", "")));
    expect(story.perform({ op: "placeSavedKey", form: "once" })).toEqual({ op: "placeSavedKey", key: null });
  });

  test("skip a form: change of the wrong kind, naming it by its form", (context) => {
    const story = memoryStory(VALUES, context);
    pastOnce(story);
    story.perform({ op: "savedKey", key: CHOICE_KEY, as: "once" });
    expect(story.perform({ op: "applySaveValues", changes: [{ form: "once", value: "never" }, { key: "store:n", value: 5 }] })).toEqual({
      op: "applySaveValues",
      skipped: [{ form: "once", reason: "wrongType" }],
    });
    expect(valueOf(story, CHOICE_KEY)).toBe(1);
  });

  test("take a local: change to a frame's local, and list each frame with its scopes", (context) => {
    const story = memoryStory(LOCALS, context);
    expect(runText(story)).toBe("First 1 2.");
    expect(story.perform({ op: "saveValues" }).frames).toEqual([
      {
        flow: "start",
        address: "main.sd:7:1",
        scopes: [[], [{ name: "x", value: 1 }, { name: "t", value: { entries: [{ key: "a", value: 2 }] } }]],
        scopeFlows: ["start"],
        links: [],
      },
    ]);
    expect(
      story.perform({
        op: "applySaveValues",
        changes: [
          { key: "local:0:x", value: 40 },
          { key: "local:0:t", value: { entries: [{ key: "a", value: 9 }] } },
        ],
      }),
    ).toEqual({ op: "applySaveValues", skipped: [] });
    expect(runText(story)).toBe("Second 41 9.");
  });

  test("take a seed change, which restarts the random draws", (context) => {
    const story = memoryStory(RANDOM, context);
    const first = runText(story);
    story.perform({ op: "reset" });
    expect(runText(story)).toBe(first);
    story.perform({ op: "reset" });
    expect(story.perform({ op: "applySaveValues", changes: [{ key: "seed", value: 5 }] })).toEqual({ op: "applySaveValues", skipped: [] });
    expect(valueOf(story, "seed")).toBe(5);
    expect(runText(story)).not.toBe(first);
  });

  test("skip a change under a key that names nothing or with a value of the wrong kind, and apply the rest", (context) => {
    const story = memoryStory(VALUES, context);
    pastOnce(story);
    expect(
      story.perform({
        op: "applySaveValues",
        changes: [
          { key: "store:missing", value: 1 },
          { key: "store:n", value: 3 },
          { key: "visits:start", value: "often" },
          { key: "seed", value: 1.5 },
          { key: "local:4:x", value: 1 },
          { key: "elsewhere", value: 1 },
        ],
      }),
    ).toEqual({
      op: "applySaveValues",
      skipped: [
        { key: "store:missing", reason: "unknownKey" },
        { key: "visits:start", reason: "wrongType" },
        { key: "seed", reason: "wrongType" },
        { key: "local:4:x", reason: "unknownKey" },
        { key: "elsewhere", reason: "unknownKey" },
      ],
    });
    expect(story.perform({ op: "global", name: "n" })).toEqual({ op: "global", ok: true, value: 3 });
  });

  test("of a save that cannot be placed are listed and edited all the same, its frames included", (context) => {
    const story = memoryStory(LOCALS_ELSEWHERE, context, { saveHistory: 1 });
    run(story);
    story.perform({ op: "toSave", gameVersion: "", as: "at-first" });
    story.edit(mainFile(lines("store seen = 0", "", "scene start", "  Something else.", "end")));
    expect(runText(story)).toBe("Something else.");
    expect(story.perform({ op: "loadSave", save: "at-first" })).toMatchObject({ ok: false, failure: { kind: "unplaced" } });
    expect(story.perform({ op: "loadSaveValues", save: "at-first" })).toEqual({ op: "loadSaveValues", ok: true });
    const values = story.perform({ op: "saveValues" });
    expect(values.frames[0]?.scopes[1]).toEqual([{ name: "x", value: 1 }, { name: "t", value: { entries: [{ key: "a", value: 2 }] } }]);
    expect(story.perform({ op: "applySaveValues", changes: [{ key: "local:0:x", value: 7 }] })).toEqual({ op: "applySaveValues", skipped: [] });
    expect(story.perform({ op: "saveValues" }).frames[0]?.scopes[1]?.[0]).toEqual({ name: "x", value: 7 });
    expect(story.perform({ op: "standing" })).toMatchObject({ status: "stopped" });
  });

  test("list a define instance's stored fields under its type and name, and take a change to one", (context) => {
    const story = memoryStory(INSTANCE, context);
    expect(runText(story)).toBe("Health 7.");
    const listed = story.perform({ op: "saveValues" }).values.filter((value) => value.key.startsWith("store:"));
    expect(listed).toEqual([{ key: "store:character.hero.hp", value: 7 }]);
    expect(story.perform({ op: "applySaveValues", changes: [{ key: "store:character.hero.hp", value: 40 }] })).toEqual({
      op: "applySaveValues",
      skipped: [],
    });
    expect(valueOf(story, "store:character.hero.hp")).toBe(40);
    expect(runText(story)).toBe("Health 38.");
  });

  test("take nil for a store's field, which removes the field", (context) => {
    const story = memoryStory(FIELDS, context);
    expect(runText(story)).toBe("Has 1 2.");
    expect(story.perform({ op: "applySaveValues", changes: [{ key: "store:t.b", value: null }] })).toEqual({
      op: "applySaveValues",
      skipped: [],
    });
    expect(story.perform({ op: "global", name: "t" })).toEqual({ op: "global", ok: true, value: { a: 1 } });
    expect(runText(story)).toBe("Has 1 nil.");
  });

  test("list a local a tunnel shares with the scene it left as a link to that scene's frame, and write a change to it through", (context) => {
    const story = memoryStory(TUNNEL, context);
    expect(runText(story)).toBe("In 1.");
    const { frames } = story.perform({ op: "saveValues" });
    expect(frames).toHaveLength(2);
    expect(frames[1]?.links).toEqual([{ name: "a", frame: 0, scope: 1 }]);
    expect(story.perform({ op: "applySaveValues", changes: [{ key: "local:1:a", value: 10 }] })).toEqual({
      op: "applySaveValues",
      skipped: [],
    });
    expect(runText(story)).toBe("Still 11.");
    expect(runText(story)).toBe("After 11.");
  });

  test("of a shipped save are listed without placing it", (context) => {
    const fixtures = join(dirname(fileURLToPath(import.meta.url)), "..", "program", "fixtures");
    const story = memoryStory(readFileSync(join(fixtures, "program-save.sd"), "utf-8"), context);
    const save = story.store("format-3", readFileSync(join(fixtures, "program-save-v3.json"), "utf-8"));
    expect(story.perform({ op: "loadSaveValues", save })).toEqual({ op: "loadSaveValues", ok: true });
    expect(valueOf(story, "store:picks")).toBe(1);
  });
});

const DRAWN = lines("store roll = math.random(1, 1000)", "", "scene start", "  Rolled {roll}.", "end");

const SEEDING = lines(
  "store pinned = pin()",
  "",
  "function pin()",
  "  math.randomseed(42)",
  "  return 1",
  "end",
  "",
  "scene start",
  "  Drew {math.random(1, 1000)}.",
  "end",
);

const DRAWN_THEN_SEEDING = lines(
  "store roll = math.random(1, 1000)",
  "store pinned = pin()",
  "",
  "function pin()",
  "  math.randomseed(42)",
  "  return 1",
  "end",
  "",
  "scene start",
  "  Rolled {roll}.",
  "end",
);

describe("a reseed", () => {
  test("gives an untouched story a new seed and leaves it untouched, so it draws as a story reset under that seed", (context) => {
    const story = memoryStory(RANDOM, context);
    expect(story.perform({ op: "reseed", seed: 5 })).toEqual({ op: "reseed", ok: true });
    expect(story.perform({ op: "standing" })).toMatchObject({ status: "ready", untouched: true });
    expect(story.perform({ op: "reseed", seed: 9 })).toEqual({ op: "reseed", ok: true });
    expect(valueOf(story, "seed")).toBe(9);
    const reseeded = [runText(story), runText(story)];
    story.perform({ op: "reset", seed: 9 });
    expect([runText(story), runText(story)]).toEqual(reseeded);
  });

  test("declines for a story that has run, keeping its seed", (context) => {
    const story = memoryStory(RANDOM, context);
    expect(runText(story)).not.toBe(null);
    expect(story.perform({ op: "reseed", seed: 5 })).toEqual({ op: "reseed", ok: false, failure: { kind: "touched" } });
    expect(valueOf(story, "seed")).toBe(76);
  });

  test("declines a new seed for a story whose declarations drew, and takes the seed it already has", (context) => {
    const story = memoryStory(DRAWN, context);
    expect(story.perform({ op: "reseed", seed: 5 })).toEqual({ op: "reseed", ok: false, failure: { kind: "drawn" } });
    expect(story.perform({ op: "reseed", seed: 76 })).toEqual({ op: "reseed", ok: true });
    expect(story.perform({ op: "standing" })).toMatchObject({ untouched: true });
    const rolled = runText(story);
    story.perform({ op: "reset", seed: 76 });
    expect(runText(story)).toBe(rolled);
  });

  test("declines a new seed for a story whose declarations seeded the random generator", (context) => {
    const story = memoryStory(SEEDING, context);
    expect(valueOf(story, "seed")).toBe(42);
    expect(story.perform({ op: "reseed", seed: 5 })).toEqual({ op: "reseed", ok: false, failure: { kind: "drawn" } });
    const drew = runText(story);
    story.perform({ op: "reset", seed: 5 });
    expect(runText(story)).toBe(drew);
  });

  test("declines a new seed for a story whose declarations seeded the random generator with the seed they ran under", (context) => {
    const story = memoryStory(SEEDING, context);
    story.perform({ op: "reset", seed: 42 });
    expect(story.perform({ op: "reseed", seed: 5 })).toEqual({ op: "reseed", ok: false, failure: { kind: "drawn" } });
    const drew = runText(story);
    story.perform({ op: "reset", seed: 5 });
    expect(runText(story)).toBe(drew);
  });

  test("declines the seed the declarations seeded for a story whose declarations drew before seeding, and takes the seed they ran under", (context) => {
    const story = memoryStory(DRAWN_THEN_SEEDING, context);
    expect(valueOf(story, "seed")).toBe(42);
    expect(story.perform({ op: "reseed", seed: 42 })).toEqual({ op: "reseed", ok: false, failure: { kind: "drawn" } });
    expect(story.perform({ op: "reseed", seed: 76 })).toEqual({ op: "reseed", ok: true });
    const rolled = runText(story);
    story.perform({ op: "reset", seed: 76 });
    expect(runText(story)).toBe(rolled);
    story.perform({ op: "reset", seed: 42 });
    const rolledUnder42 = runText(story);
    expect(rolledUnder42).not.toBe(rolled);
    story.perform({ op: "reset", seed: 76 });
    expect(story.perform({ op: "start", target: { kind: "beginning" }, preset: { seed: 42, values: [] } })).toMatchObject({ op: "start", ok: true });
    expect(runText(story)).toBe(rolledUnder42);
  });

  test("declines a new seed for a story whose declarations drew, even when the generator's last value is zero", (context) => {
    const story = memoryStory(DRAWN, context);
    story.perform({ op: "reset", seed: -2147483646 });
    expect(story.perform({ op: "reseed", seed: 5 })).toEqual({ op: "reseed", ok: false, failure: { kind: "drawn" } });
    expect(valueOf(story, "seed")).toBe(-2147483646);
  });

  test("gives a snapshot or save taken afterwards the new seed, though one was captured before it", (context) => {
    const story = memoryStory(RANDOM, context);
    story.perform({ op: "capture", kind: "keyframe", as: "before" });
    expect(story.perform({ op: "reseed", seed: 5 })).toEqual({ op: "reseed", ok: true });
    story.perform({ op: "captureBeat", kind: "delta", as: "reseeded" });
    expect(story.perform({ op: "toSave", gameVersion: "", as: "saved" })).toEqual({ op: "toSave", ok: true });
    expect(valueOf(story, "seed")).toBe(5);
    const reseeded = runText(story);
    story.perform({ op: "restore", snapshot: "reseeded" });
    expect(runText(story)).toBe(reseeded);
    story.perform({ op: "reset", seed: 5 });
    expect(runText(story)).toBe(reseeded);
    story.perform({ op: "loadSave", save: "saved" });
    expect(runText(story)).toBe(reseeded);
  });
});

describe("a start with preset values", () => {
  test("starts from the declared values under the preset's seed with its store:, visits: and place: values, and skips any other key", (context) => {
    const story = memoryStory(VALUES, context);
    pastOnce(story);
    expect(
      story.perform({
        op: "start",
        target: { kind: "beginning" },
        preset: {
          seed: 7,
          values: [
            { key: "store:n", value: 9 },
            { key: "visits:start", value: 4 },
            { key: CYCLE_KEY, value: 2 },
            { key: "local:0:x", value: 1 },
          ],
        },
      }),
    ).toEqual({ op: "start", ok: true, diagnostics: [], skipped: [{ key: "local:0:x", reason: "unknownKey" }] });
    expect(valueOf(story, "seed")).toBe(7);
    expect(valueOf(story, CHOICE_KEY)).toBe(undefined);
    expect(runText(story)).toBe("Round 9 1 c.");
  });

  test("starts an untouched story under the preset's seed with its values without running its declarations again, and resets a story that has run", (context) => {
    const story = memoryStory(DECLARED_ERROR, context);
    const reset = story.perform({ op: "reset", seed: 42 });
    expect(reset.diagnostics).toHaveLength(1);
    expect(reset.diagnostics[0]).toMatchObject({ severity: "error" });
    expect(story.perform({ op: "standing" })).toMatchObject({ untouched: true });
    expect(
      story.perform({
        op: "start",
        target: { kind: "beginning" },
        preset: { seed: 42, values: [{ key: "store:n", value: 9 }] },
      }),
    ).toEqual({ op: "start", ok: true, diagnostics: [], skipped: [] });
    expect(valueOf(story, "seed")).toBe(42);
    expect(runText(story)).toBe("Count 9.");
    const restarted = story.perform({ op: "start", target: { kind: "beginning" }, preset: { seed: 42, values: [] } });
    expect(restarted).toMatchObject({ ok: true, diagnostics: [{ severity: "error" }], skipped: [] });
    expect(runText(story)).toBe("Count 0.");
  });

  test("applies a store's value before its field's, though the preset lists the field first", (context) => {
    const story = memoryStory(VALUES, context);
    pastOnce(story);
    expect(
      story.perform({
        op: "start",
        target: { kind: "beginning" },
        preset: {
          seed: 7,
          values: [
            { key: "store:t.a", value: 5 },
            { key: "store:t", value: { entries: [{ key: "a", value: 3 }] } },
          ],
        },
      }),
    ).toEqual({ op: "start", ok: true, diagnostics: [], skipped: [] });
    expect(valueOf(story, "store:t")).toEqual({ entries: [{ key: "a", value: 5 }] });
    expect(runText(story)).toBe("Round 0 5 a.");
  });
});
