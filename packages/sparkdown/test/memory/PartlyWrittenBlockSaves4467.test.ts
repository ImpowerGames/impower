import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import type { CorpusStory } from "../corpus/CorpusStory";
import { lines, mainFile, memoryStory, playOn, runText } from "./memoryRecordingHarness";

const PRE_4467 = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "program", "fixtures", "program-save-pre-4467.json"), "utf-8");

const save = (story: CorpusStory, as = "at-two") => {
  expect([runText(story), runText(story)]).toEqual(["One.", "Two."]);
  expect(story.perform({ op: "toSave", gameVersion: "", as })).toEqual({ op: "toSave", ok: true });
};

const load = (story: CorpusStory, name = "at-two") => {
  expect(story.perform({ op: "loadSave", save: name })).toMatchObject({ ok: true });
  return playOn(story).beats;
};

const SHOWN =
  "A {item.axe.stats.strength} {item.axe.stats.luck} {item.axe.stats.deep.two} M {made.stats.strength} {made.stats.luck} {made.stats.deep.one} {made.stats.deep.two} K {kept.strength} {kept.luck} {kept == item.axe.stats} I {item.stats.strength} {item.stats.luck}.";

const script = (writes: readonly string[], axe = "stats { strength = 4 }"): string =>
  lines(
    "define item {",
    "  store stats { strength = 3, luck = 5, deep { one = 1, two = 2 } }",
    "}",
    `define item.axe { ${axe} }`,
    "define item.bow { }",
    "store made = new item { stats = { strength = 7, deep = { one = 8 } } }",
    "store kept = item.axe.stats",
    "scene start",
    "  One.",
    ...writes.map((write) => `  & ${write}`),
    "  Two.",
    `  ${SHOWN}`,
    "end",
  );

const WRITES = ["item.axe.stats.strength = 6", "made.stats.deep.two = 20", "made.stats.luck = 50"];

describe("a save of a block written in part", () => {
  test.for([
    ["nothing changed", [], "A 4 5 2 M 7 5 8 2 K 4 5 true I 3 5."],
    ["a scene wrote to the blocks", WRITES, "A 6 5 2 M 7 50 8 20 K 6 5 true I 3 5."],
    ["a scene wrote to the block through a variable", ["kept.luck = 55"], "A 4 55 2 M 7 5 8 2 K 4 55 true I 3 5."],
    ["a scene gave the property another table", ["item.axe.stats = { strength = 1, deep = { two = 3 } }"], "A 1 nil 3 M 7 5 8 2 K 4 5 false I 3 5."],
  ] as const)("loads to the same fields when %s", ([, writes, shown], context) => {
    const story = memoryStory(script(writes), context);
    save(story);
    expect(playOn(story).beats).toEqual([shown]);
    expect(load(story)).toEqual([shown]);
    expect(story.perform({ op: "loadSave", save: "at-two" })).toMatchObject({ ok: true });
    expect(story.perform({ op: "toSave", gameVersion: "", as: "again" })).toEqual({ op: "toSave", ok: true });
    expect(load(story, "again")).toEqual([shown]);
  });

  test("loads into the script with another block of the definition", (context) => {
    const story = memoryStory(script(WRITES), context);
    save(story);
    expect(story.edit(mainFile(script(WRITES, "stats { luck = 40 }")))).toMatchObject({ ok: true });
    expect(load(story)).toEqual(["A 6 5 2 M 7 50 8 20 K 6 5 true I 3 5."]);
  });

  test("written before the blocks were filled loads with the kind's other fields", (context) => {
    const story = memoryStory(script(["item.axe.stats.strength = 6"]), context);
    expect(load(story, story.store("before", PRE_4467))).toEqual(["A 6 5 2 M 7 5 8 2 K 6 5 true I 3 5."]);
  });
});

describe("a save of a block that setmetatable gave a metatable", () => {
  const source = (writes: readonly string[]) =>
    lines(
      "define weapon { power = 1, speed = 5 }",
      "define weapon.axe { power = 4 }",
      "define item { store stats { strength = 3, luck = 5, deep { one = 1, two = 2, held = weapon.axe } } }",
      "define item.axe { stats { strength = 4, deep { one = 8, held { power = 9 } } } }",
      "scene start",
      "  One.",
      "  & setmetatable(item.axe.stats, { __index = { extra = 6 } })",
      ...writes.map((write) => `  & ${write}`),
      "  Two.",
      "  {item.axe.stats.strength} {item.axe.stats.luck} {item.axe.stats.extra} D {item.axe.stats.deep.one} {item.axe.stats.deep.two} H {item.axe.stats.deep.held.power} {item.axe.stats.deep.held.speed} {item.axe.stats.deep.held['$name']}.",
      "end",
    );

  test.for([
    ["nothing else changed", [], "4 5 6 D 8 2 H 9 5 axe."],
    ["a scene removed a field", ["item.axe.stats.luck = nil"], "4 nil 6 D 8 2 H 9 5 axe."],
    ["a scene took the metatable away and removed a field", ["setmetatable(item.axe.stats, nil)", "item.axe.stats.luck = nil"], "4 nil nil D 8 2 H 9 5 axe."],
    ["a scene wrote to the block in it", ["item.axe.stats.deep.two = 20"], "4 5 6 D 8 20 H 9 5 axe."],
  ] as const)("loads to the same fields when %s", ([, writes, shown], context) => {
    const story = memoryStory(source(writes), context);
    save(story);
    expect(playOn(story).beats).toEqual([shown]);
    expect(load(story)).toEqual([shown]);
    expect(story.perform({ op: "loadSave", save: "at-two" })).toMatchObject({ ok: true });
    expect(story.perform({ op: "toSave", gameVersion: "", as: "again" })).toEqual({ op: "toSave", ok: true });
    expect(load(story, "again")).toEqual([shown]);
  });
});

describe("a save of a block for a held definition", () => {
  const soldier = (held: string, block: readonly string[]) =>
    lines(
      "define weapon { store power = 1, store speed = 5 }",
      "define weapon.axe { power = 4 }",
      "define weapon.bow { power = 29, speed = 7 }",
      `define soldier { ${held} }`,
      ...block,
      "scene start",
      "  One.",
      "  & soldier.kim.held.speed = 6",
      "  Two.",
      "  K {soldier.kim.held.power} {soldier.kim.held.speed} {soldier.kim.held['$name']} {soldier.kim.held == weapon.axe} A {weapon.axe.power} {weapon.axe.speed}.",
      "end",
    );

  test.for([
    ["that a definition writes", "store held = weapon.axe", ["define soldier.kim { held { power = 9 } }"]],
    ["that an override writes", "store held = weapon.axe", ["define soldier.kim { }", "override soldier.kim { held { power = 9 } }"]],
  ] as const)("%s loads to the same fields and name", ([, held, block], context) => {
    const story = memoryStory(soldier(held, block), context);
    save(story);
    expect(playOn(story).beats).toEqual(["K 9 6 axe false A 4 5."]);
    expect(load(story)).toEqual(["K 9 6 axe false A 4 5."]);
  });
});
