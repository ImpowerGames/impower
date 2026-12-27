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
    ["a scene had written to that table after the first beat of the save", WRITTEN_THROUGH, "program-save-pre-4443-beats.json", "K 9 false true 2 true M 2 true A 4 2 axe."],
  ] as const)("loads with the definitions in the properties when %s", ([, writes, file, shown], context) => {
    const story = memoryStory(script(writes), context);
    expect(load(story, story.store("before", fixture(file)))).toEqual([shown]);
  });
});

test("a save written after a scene wrote to that table loads into a script with a block for the property, and saves to the same again", (context) => {
  const story = memoryStory(
    lines(
      "define weapon { store power = 1 }",
      'define weapon.axe { power = 4, wood = "yew" }',
      "define weapon.bow { power = 2 }",
      "define soldier {",
      "  store held = weapon.axe",
      "  store gear = { weapon.axe, weapon.bow }",
      "  store kit = { main = weapon.axe }",
      "}",
      "define soldier.kim { }",
      "define soldier.max { held = weapon.bow }",
      'override soldier { held { wood = "elm" } }',
      "scene start",
      "  One.",
      "  Two.",
      "  K {soldier.kim.held.power} {soldier.kim.held.wood} {soldier.kim.held['$name']} A {weapon.axe.power}.",
      "end",
    ),
    context,
  );
  const before = story.store("before", fixture("program-save-pre-4443.json"));
  expect(load(story, before)).toEqual(["K 9 yew axe A 4."]);
  expect(story.perform({ op: "loadSave", save: before })).toMatchObject({ ok: true });
  expect(story.perform({ op: "toSave", gameVersion: "", as: "again" })).toEqual({ op: "toSave", ok: true });
  expect(load(story, "again")).toEqual(["K 9 yew axe A 4."]);
});

test("a save written when a block had put definitions in a held one loads with those definitions", (context) => {
  const story = memoryStory(
    lines(
      "define weapon { store power = 1 }",
      "define weapon.axe { power = 4 }",
      "define weapon.bow { power = 2 }",
      "define soldier { store held = weapon.bow }",
      "define soldier.max { held = weapon.bow }",
      "override soldier.max { held { spare = weapon.axe, kit = { weapon.axe, { main = weapon.bow } } } }",
      "scene start",
      "  One.",
      "  Two.",
      "  M {soldier.max.held.power} {soldier.max.held.spare.power} {soldier.max.held.spare == weapon.axe} {soldier.max.held.kit[1].power} {soldier.max.held.kit[1] == weapon.axe} {soldier.max.held.kit[2].main == weapon.bow}.",
      "end",
    ),
    context,
  );
  expect(load(story, story.store("before", fixture("program-save-pre-4443-block.json")))).toEqual(["M 2 4 true 4 true true."]);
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

describe("a save of a changed definition loads its values", () => {
  const armed = (property: readonly string[]): string =>
    lines(
      "define weapon {",
      "  store power = 1",
      "}",
      'define weapon.bow { power = 2, wood = "yew", grip = { color = "red", size = 3 } }',
      'define weapon.axe { power = 4, wood = "oak", grip = { color = "tan", size = 6 } }',
      "define soldier {",
      "  store held = weapon.bow",
      "}",
      ...property,
      "scene start",
      "  One.",
      "  & soldier.max.held.power = 7",
      "  Two.",
      "  M {soldier.max.held.power} {soldier.max.held.wood} {soldier.max.held.grip.color} {soldier.max.held.grip.size} {soldier.max.held['$name']} {soldier.max.held == weapon.bow} A {weapon.axe.power} B {weapon.bow.power}.",
      "end",
    );
  const BLOCK = 'override soldier.max { held { power = 5, wood = "elm", grip { size = 9 } } }';
  const SAVED = armed(["define soldier.max { held = weapon.bow }", BLOCK]);

  test.for([
    ["without the block", ["define soldier.max { held = weapon.bow }"], "M 7 elm red 9 bow false A 4 B 2."],
    ["with another definition in the property and no block", ["define soldier.max { held = weapon.axe }"], "M 7 elm red 9 bow false A 4 B 2."],
    ["with another definition in the property and a block", ["define soldier.max { held = weapon.axe }", "override soldier.max { held { power = 5 } }"], "M 7 elm red 9 bow false A 4 B 2."],
    ["with a plain table in the property", ["define soldier.max { held = { power = 1 } }"], "M 7 elm red 9 bow false A 4 B 2."],
    ["with a block that changes another field", ["define soldier.max { held = weapon.bow }", 'override soldier.max { held { wood = "ash" } }'], "M 7 elm red 9 bow false A 4 B 2."],
  ] as const)("into the script %s", ([, property, shown], context) => {
    for (const options of [{}, { rewindBeats: 16 }]) {
      const story = memoryStory(SAVED, context, options);
      save(story);
      expect(story.edit(mainFile(armed(property)))).toMatchObject({ ok: true });
      expect(load(story)).toEqual([shown]);
    }
  });

  test("into the script without its definition, by the name it had", (context) => {
    const text = (weapons: readonly string[], property: readonly string[]) =>
      lines(
        "define weapon { store power = 1 }",
        ...weapons,
        'define weapon.axe { power = 4, wood = "oak" }',
        "define soldier { store held = weapon.axe }",
        ...property,
        "scene start",
        "  One.",
        "  & soldier.max.held.power = 7",
        "  Two.",
        "  M {soldier.max.held.power} {soldier.max.held.wood} {soldier.max.held['$name']} {soldier.max.held == weapon.axe} A {weapon.axe.power}.",
        "end",
      );
    const story = memoryStory(
      text(['define weapon.bow { power = 2, wood = "yew" }'], ["define soldier.max { held = weapon.bow }", 'override soldier.max { held { wood = "elm" } }']),
      context,
    );
    save(story);
    const edited = text([], ["define soldier.max { held = weapon.axe }", 'override soldier.max { held { wood = "ash" } }']);
    expect(story.edit(mainFile(edited))).toMatchObject({ ok: true });
    expect(load(story)).toEqual(["M 7 elm bow false A 4."]);
  });

  test("into the script where the properties hold the definition itself", (context) => {
    const text = (...blocks: string[]) =>
      lines(
        "define weapon { store power = 1 }",
        'define weapon.bow { power = 2, grip = { color = "red", size = 3 } }',
        "define soldier { store held = weapon.bow }",
        "define soldier.kim { held = weapon.bow }",
        "define soldier.max { held = weapon.bow }",
        ...blocks,
        "scene start",
        "  One.",
        "  Two.",
        "  K {soldier.kim.held.power} {soldier.kim.held.grip.size} M {soldier.max.held.power} {soldier.max.held.grip.size} B {weapon.bow.grip.size}.",
        "end",
      );
    const story = memoryStory(text("override soldier.kim { held { power = 8 } }", "override soldier.max { held { grip { size = 9 } } }"), context);
    save(story);
    expect(playOn(story).beats).toEqual(["K 8 3 M 2 9 B 3."]);
    expect(story.edit(mainFile(text()))).toMatchObject({ ok: true });
    expect(load(story)).toEqual(["K 8 3 M 2 9 B 3."]);
  });

  test.for([
    ["a field that the block does not list", 'soldier.max.held.wood = "ash"', "M 2 ash red 9."],
    ["a field of a table that the block changes", "soldier.max.held.grip.size = 12", "M 2 yew red 12."],
    ["no value over the one that the block gives", "soldier.max.held.grip = nil", "M 2 yew red 3."],
  ] as const)("when a scene wrote %s", ([, write, shown], context) => {
    for (const options of [{}, { rewindBeats: 16 }]) {
      const story = memoryStory(
        lines(
          "define weapon { store power = 1 }",
          'define weapon.bow { power = 2, wood = "yew", grip = { color = "red", size = 3 } }',
          "define soldier { store held = weapon.bow }",
          "define soldier.max { held = weapon.bow }",
          "override soldier.max { held { grip { size = 9 } } }",
          "scene start",
          "  One.",
          `  & ${write}`,
          "  Two.",
          "  M {soldier.max.held.power} {soldier.max.held.wood} {soldier.max.held.grip.color} {soldier.max.held.grip.size}.",
          "end",
        ),
        context,
        options,
      );
      save(story);
      expect(playOn(story).beats).toEqual([shown]);
      expect(load(story)).toEqual([shown]);
    }
  });

  test("and the definition itself where the script changed it only after the save", (context) => {
    const story = memoryStory(armed(["define soldier.max { held = weapon.bow }"]), context);
    save(story);
    expect(story.edit(mainFile(SAVED))).toMatchObject({ ok: true });
    expect(load(story)).toEqual(["M 7 yew red 3 bow true A 4 B 7."]);
  });
});

describe("a save loads into a script that declares a holder above the definitions", () => {
  const WEAPONS = ["define weapon {", "  store power = 1", "}", "define weapon.axe { power = 4 }", "define weapon.club { power = 2 }"];
  const SOLDIER = ["define soldier {", "  store held = weapon.club", "}"];
  const SCENE = [
    "scene start",
    "  One.",
    "  Two.",
    "  X {soldier.x.held.power} {soldier.x.held['$name']} Z {soldier.z.held.power} {soldier.z.held['$name']} {soldier.z.held == soldier.x.held} club {weapon.club.power} {weapon.club['$name']} axe {weapon.axe.power}.",
    "end",
  ];
  const EDITED = lines("define soldier.z { }", ...WEAPONS, ...SOLDIER, "define soldier.x { }", ...SCENE);

  test.for([
    ["a changed definition that two holders share", ["override soldier.x {", "  held { power = 9 }", "}"], "X 9 axe Z 9 axe true club 2 club axe 4."],
    ["a definition that two holders share", [], "X 4 axe Z 4 axe true club 2 club axe 4."],
  ] as const)("with %s", ([, block, shown], context) => {
    const story = memoryStory(
      lines(...WEAPONS, ...SOLDIER, "define soldier.x { held = weapon.axe }", "define soldier.z as x { }", ...block, ...SCENE),
      context,
    );
    save(story);
    expect(playOn(story).beats).toEqual([shown]);
    expect(story.edit(mainFile(EDITED))).toMatchObject({ ok: true });
    expect(load(story)).toEqual([shown]);
  });
});

test("a table that a script writes with a definition's $type and $name stays that table in a save", (context) => {
  const story = memoryStory(
    lines(
      "define weapon { store power = 1 }",
      "define weapon.axe { power = 4 }",
      'store plain = { ["$type"] = "weapon", ["$name"] = "axe" }',
      "scene start",
      "  One.",
      "  Two.",
      "  {plain == weapon.axe} {type(plain.power)} {plain['$name']}.",
      "end",
    ),
    context,
  );
  save(story);
  expect(playOn(story).beats).toEqual(["false nil axe."]);
  expect(load(story)).toEqual(["false nil axe."]);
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

  test("give a changed definition by its name and its changed and stored fields, and take it back", (context) => {
    const story = memoryStory(
      lines(
        "define weapon {",
        "  store power = 1",
        "}",
        'define weapon.bow { power = 2, wood = "yew", grip = 3 }',
        "define soldier {",
        "  store held = weapon.bow",
        "}",
        "define soldier.max { held = weapon.bow }",
        'override soldier.max { held { wood = "elm" } }',
        "scene start",
        "  One.",
        "  Two.",
        "  M {soldier.max.held.power} {soldier.max.held.wood} {soldier.max.held.grip} {soldier.max.held['$name']} {soldier.max.held == weapon.bow} B {weapon.bow.power}.",
        "end",
      ),
      context,
    );
    expect(runText(story)).toBe("One.");
    const value = (power: number) => ({
      entries: [...named("bow").entries, { key: "wood", value: "elm" }, { key: "power", value: power }],
    });
    const held = () => story.perform({ op: "saveValues" }).values.find(({ key }) => key === KEY)?.value;
    expect(held()).toEqual(value(2));
    story.perform({ op: "applySaveValues", changes: [{ key: KEY, value: value(8) }] });
    expect(held()).toEqual(value(8));
    expect(playOn(story).beats).toEqual(["Two.", "M 8 elm 3 bow false B 2."]);
  });

  test("leave out a field that a scene took from a changed definition", (context) => {
    const story = memoryStory(
      lines(
        "define weapon { store power = 1 }",
        'define weapon.bow { power = 2, wood = "yew" }',
        "define soldier { store held = weapon.bow }",
        "define soldier.max { held = weapon.bow }",
        'override soldier.max { held { wood = "elm" } }',
        "scene start",
        "  One.",
        "  & soldier.max.held.power = nil",
        "  & soldier.max.held.wood = nil",
        "  Two.",
        "  M {soldier.max.held.power} {soldier.max.held.wood}.",
        "end",
      ),
      context,
    );
    expect([runText(story), runText(story)]).toEqual(["One.", "Two."]);
    const { values } = story.perform({ op: "saveValues" });
    expect(values.find(({ key }) => key === KEY)).toEqual({ key: KEY, value: named("bow") });
    expect(playOn(story).beats).toEqual(["M 2 yew."]);
  });

  test("give a store that starts with a held definition", (context) => {
    const story = memoryStory(
      lines(
        "define weapon {",
        "  store power = 1",
        "}",
        "define weapon.axe { power = 4 }",
        "define weapon.bow { power = 2 }",
        "define soldier.kim { equipped = weapon.axe, spare = weapon.bow }",
        "override soldier.kim { spare { power = 6 } }",
        "define soldier { }",
        "function pick(name) return soldier.kim[name] end",
        'store chosen = pick("equipped")',
        'store second = pick("spare")',
        "scene start",
        "  One.",
        "  Two.",
        "  {chosen.power} {chosen == weapon.bow} {second.power} {weapon.bow.power}.",
        "end",
      ),
      context,
    );
    expect(runText(story)).toBe("One.");
    const { values } = story.perform({ op: "saveValues" });
    expect(values.filter(({ key }) => /^store:(chosen|second)/.test(key))).toEqual([
      { key: "store:chosen", value: named("axe") },
      { key: "store:chosen.power", value: 4 },
      { key: "store:second", value: { entries: [...named("bow").entries, { key: "power", value: 6 }] } },
      { key: "store:second.power", value: 6 },
    ]);
    const changes = [
      { key: "store:chosen", value: named("bow") },
      { key: "store:second.power", value: 11 },
    ];
    expect(story.perform({ op: "applySaveValues", changes })).toEqual({ op: "applySaveValues", skipped: [] });
    expect(playOn(story).beats).toEqual(["Two.", "2 true 11 2."]);
  });
});
