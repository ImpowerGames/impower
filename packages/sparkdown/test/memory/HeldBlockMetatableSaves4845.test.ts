import { describe, expect, test } from "vitest";
import type { CorpusStory } from "../corpus/CorpusStory";
import type { RecordingContext } from "../corpus/recordedStory";
import { lines, memoryStory, playOn, runText } from "./memoryRecordingHarness";

const save = (story: CorpusStory, as: string) => expect(story.perform({ op: "toSave", gameVersion: "", as })).toEqual({ op: "toSave", ok: true });

const load = (story: CorpusStory, name: string) => {
  expect(story.perform({ op: "loadSave", save: name })).toMatchObject({ ok: true });
  return playOn(story).beats;
};

const loadsAlike = (source: string, shown: string, context: RecordingContext) => {
  const story = memoryStory(source, context);
  const restart = () => story.ResetState();
  expect(runText(story)).toBe("One.");
  save(story, "before");
  expect(runText(story)).toBe("Two.");
  save(story, "after");
  expect(playOn(story).beats).toEqual([shown]);
  expect(load(story, "after")).toEqual([shown]);
  expect(load(story, "before")).toEqual(["Two.", shown]);
  restart();
  expect(load(story, "after")).toEqual([shown]);
  restart();
  expect(load(story, "before")).toEqual(["Two.", shown]);
  restart();
  expect(story.perform({ op: "loadSave", save: "after" })).toMatchObject({ ok: true });
  save(story, "again");
  restart();
  expect(load(story, "again")).toEqual([shown]);
};

const WEAPON = "define weapon { power = 1, speed = 5, marks { a = 5, b = 6, deep { x = 1, y = 2 } } }";

const scene = (item: string, calls: readonly string[]) =>
  lines(
    "scene start",
    "  One.",
    ...calls.map((call) => `  & ${call}`),
    "  Two.",
    `  {${item}.marks.a} {${item}.marks.b} {${item}.marks.deep.x} {${item}.marks.deep.y} P {${item}.power} {${item}.speed} {${item}.extra} {getmetatable(${item}) == nil}.`,
    "end",
  );

const GIVEN = "setmetatable(bag.one.item, { __index = { extra = 3 } })";

describe.each(["item", "store item"])("a save of a held definition that setmetatable changed, in the property `%s`", (property) => {
  test.for([
    ["has another metatable", [GIVEN], "7 6 1 2 P 4 nil 3 false."],
    ["was given nil", ["setmetatable(bag.one.item, nil)"], property === "item" ? "7 6 1 2 P 4 5 nil true." : "7 6 1 2 P 4 nil nil true."],
    ["had one that a scene took away", [GIVEN, "setmetatable(bag.one.item, nil)"], "7 6 1 2 P 4 nil nil true."],
    ["had a scene write to the block in it", [GIVEN, "bag.one.item.marks.deep.x = 10"], "7 6 10 2 P 4 nil 3 false."],
    ["had a scene remove a field of the block in it", [GIVEN, "bag.one.item.marks.a = nil"], "5 6 1 2 P 4 nil 3 false."],
    ["had a scene remove its own field", [GIVEN, "bag.one.item.power = nil"], "7 6 1 2 P nil nil 3 false."],
  ] as const)("loads to the same fields when it %s", ([, calls, shown], context) => {
    const definitions = [
      WEAPON,
      "define weapon.axe { }",
      `define bag { ${property} = weapon.axe }`,
      "define bag.one { item { marks { a = 1 } } }",
      "override bag.one { item { power = 4, marks { a = 7, deep { y = 2 } } } }",
      "store kept = bag.one.item",
    ];
    loadsAlike(lines(...definitions, scene("bag.one.item", calls)), shown, context);
  });
});

test.for([
  ["another metatable", "setmetatable(weapon.axe, { __index = { extra = 3 } })", "7 6 1 2 P 4 nil 3 false."],
  ["no metatable", "setmetatable(weapon.axe, nil)", "7 6 1 2 P 4 nil nil true."],
] as const)("a save of a definition that setmetatable gave %s loads to the same fields", ([, call, shown], context) => {
  const definitions = ["define weapon { power = 1, speed = 5, store marks { a = 5, b = 6, deep { x = 1, y = 2 } } }", "define weapon.axe { power = 4, marks { a = 7 } }"];
  loadsAlike(lines(...definitions, scene("weapon.axe", [call])), shown, context);
});
