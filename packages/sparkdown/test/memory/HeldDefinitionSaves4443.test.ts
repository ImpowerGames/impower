import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import type { CorpusStory } from "../corpus/CorpusStory";
import { lines, mainFile, memoryStory, playOn, runText } from "./memoryRecordingHarness";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "..", "program", "fixtures");

const fixture = (name: string): string => readFileSync(join(FIXTURES, name), "utf-8");

const script = (writes: readonly string[], { above = [] as string[], held = "weapon.axe" } = {}): string =>
  lines(
    ...above,
    "define weapon {",
    "  store power = 1",
    "}",
    "define weapon.axe { power = 4 }",
    "define weapon.bow { power = 2 }",
    "define soldier {",
    `  store held = ${held}`,
    "  store gear = { weapon.axe, weapon.bow }",
    "  store kit = { main = weapon.axe }",
    "}",
    "define soldier.kim { }",
    "define soldier.max { held = weapon.bow }",
    "scene start",
    "  One.",
    ...writes.map((write) => `  & ${write}`),
    "  Two.",
    "  K {soldier.kim.held.power} {soldier.kim.held == weapon.axe} {soldier.kim.gear[1] == weapon.axe} {soldier.kim.gear[2].power} {soldier.kim.kit.main == weapon.axe} M {soldier.max.held.power} {soldier.max.held == weapon.bow} A {weapon.axe.power} {weapon.bow.power} {soldier.kim.held['$name']}.",
    "end",
  );

const NOTHING: string[] = [];
const REASSIGNED = ["soldier.kim.held = weapon.bow", "weapon.bow.power = 8", "weapon.axe.power = 6"];
const WRITTEN_THROUGH = ["soldier.kim.held.power = 9", "table.insert(soldier.kim.gear, weapon.bow)"];

const save = (story: CorpusStory) => {
  expect([runText(story), runText(story)]).toEqual(["One.", "Two."]);
  expect(story.perform({ op: "toSave", gameVersion: "", as: "at-two" })).toEqual({ op: "toSave", ok: true });
};

const load = (story: CorpusStory, name = "at-two") => {
  expect(story.perform({ op: "loadSave", save: name })).toMatchObject({ ok: true });
  return playOn(story).beats;
};

describe("a save of a definition that holds another", () => {
  test.for([
    ["nothing changed", NOTHING, "K 4 true true 2 true M 2 true A 4 2 axe."],
    ["a scene gave the property another definition", REASSIGNED, "K 8 false true 8 true M 8 true A 6 8 bow."],
    ["a scene wrote through the property", WRITTEN_THROUGH, "K 9 true true 2 true M 2 true A 9 2 axe."],
  ] as const)("loads to the same definitions when %s", ([, writes, shown], context) => {
    const story = memoryStory(script(writes), context);
    save(story);
    expect(playOn(story).beats).toEqual([shown]);
    expect(load(story)).toEqual([shown]);
  });

  test("loads into the script with another definition written in the property", (context) => {
    const story = memoryStory(script(["weapon.axe.power = 6"]), context);
    save(story);
    expect(story.edit(mainFile(script(["weapon.axe.power = 6"], { held: "weapon.bow" })))).toMatchObject({ ok: true });
    expect(load(story)).toEqual(["K 6 true true 2 true M 2 true A 6 2 axe."]);
  });

  test("loads into the script with a definition that holds the same ones added above", (context) => {
    const story = memoryStory(script(REASSIGNED), context);
    save(story);
    const above = ["define chest.first { item = weapon.bow, other = weapon.axe }", "define chest { }"];
    expect(story.edit(mainFile(script(REASSIGNED, { above })))).toMatchObject({ ok: true });
    expect(load(story)).toEqual(["K 8 false true 8 true M 8 true A 6 8 bow."]);
  });
});

describe("a save written when the property held a table that named the definition", () => {
  test.for([
    ["a scene had given the property another definition", REASSIGNED, "program-save-pre-4443-reassigned.json", "K 8 false true 8 true M 8 true A 6 8 bow."],
    ["a scene had written to that table", WRITTEN_THROUGH, "program-save-pre-4443.json", "K 9 false true 2 true M 2 true A 4 2 axe."],
  ] as const)("loads with the definitions in the properties when %s", ([, writes, file, shown], context) => {
    const story = memoryStory(script(writes), context);
    expect(load(story, story.store("before", fixture(file)))).toEqual([shown]);
  });
});

describe("a save of a definition that a block changed for one property", () => {
  test("loads to the changed values, and leaves the definition alone", (context) => {
    const story = memoryStory(
      lines(
        "define weapon {",
        "  store power = 1",
        "}",
        'define weapon.bow { power = 2, wood = "yew" }',
        "define soldier {",
        "  store held = weapon.bow",
        "}",
        "define soldier.max { held = weapon.bow }",
        "override soldier.max { held { power = 5 } }",
        "scene start",
        "  One.",
        "  & soldier.max.held.power = 7",
        "  Two.",
        "  M {soldier.max.held.power} {soldier.max.held.wood} {soldier.max.held['$name']} B {weapon.bow.power}.",
        "end",
      ),
      context,
    );
    save(story);
    expect(playOn(story).beats).toEqual(["M 7 yew bow B 2."]);
    expect(load(story)).toEqual(["M 7 yew bow B 2."]);
  });
});

describe("a snapshot", () => {
  test("restores the property and the definition it holds", (context) => {
    const story = memoryStory(script(REASSIGNED), context);
    expect(runText(story)).toBe("One.");
    story.perform({ op: "captureBeat", kind: "keyframe", as: "one" });
    expect(playOn(story).beats).toEqual(["Two.", "K 8 false true 8 true M 8 true A 6 8 bow."]);
    expect(story.perform({ op: "restore", snapshot: "one", placement: "exact" })).toEqual({ op: "restore", ok: true });
    expect(playOn(story).beats).toEqual(["Two.", "K 8 false true 8 true M 8 true A 6 8 bow."]);
  });
});

describe("the save values", () => {
  const KEY = "store:soldier.max.held";
  const named = (name: string) => ({
    entries: [
      { key: "$type", value: "weapon" },
      { key: "$name", value: name },
    ],
  });

  test("give the held definition by its name, and a change to another name gives the property that one", (context) => {
    const story = memoryStory(script(NOTHING), context);
    expect(runText(story)).toBe("One.");
    const { values } = story.perform({ op: "saveValues" });
    expect(values.find(({ key }) => key === KEY)).toEqual({ key: KEY, value: named("bow") });
    expect(story.perform({ op: "applySaveValues", changes: [{ key: KEY, value: named("axe") }] })).toEqual({
      op: "applySaveValues",
      skipped: [],
    });
    expect(playOn(story).beats).toEqual(["Two.", "K 4 true true 2 true M 4 false A 4 2 axe."]);
  });
});
