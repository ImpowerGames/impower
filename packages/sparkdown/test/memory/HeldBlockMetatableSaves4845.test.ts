import { describe, expect, test } from "vitest";
import type { CorpusStory } from "../corpus/CorpusStory";
import { lines, memoryStory, playOn, runText } from "./memoryRecordingHarness";

const save = (story: CorpusStory, as: string) => expect(story.perform({ op: "toSave", gameVersion: "", as })).toEqual({ op: "toSave", ok: true });

const load = (story: CorpusStory, name: string) => {
  expect(story.perform({ op: "loadSave", save: name })).toMatchObject({ ok: true });
  return playOn(story).beats;
};

const source = (property: string, writes: readonly string[]) =>
  lines(
    "define weapon { power = 1, marks { a = 5, b = 6, deep { x = 1, y = 2 } } }",
    "define weapon.axe { }",
    `define bag { ${property} = weapon.axe }`,
    "define bag.one { item { marks { a = 1 } } }",
    "override bag.one { item { marks { a = 7, deep { y = 2 } } } }",
    "store kept = bag.one.item",
    "scene start",
    "  One.",
    "  & setmetatable(bag.one.item, { __index = { extra = 3 } })",
    ...writes.map((write) => `  & ${write}`),
    "  Two.",
    "  {bag.one.item.marks.a} {bag.one.item.marks.b} {bag.one.item.marks.deep.x} {bag.one.item.marks.deep.y} {bag.one.item.extra} K {kept.marks.a} {kept.marks.b} {kept.extra}.",
    "end",
  );

describe.each(["item", "store item"])("a save of a held definition that setmetatable gave a metatable, in the property `%s`", (property) => {
  test.for([
    ["nothing else changed", [], "7 6 1 2 3 K 7 6 3."],
    ["a scene wrote to the block in it", ["bag.one.item.marks.deep.x = 10"], "7 6 10 2 3 K 7 6 3."],
    ["a scene removed a field of the block in it", ["bag.one.item.marks.a = nil"], "5 6 1 2 3 K 5 6 3."],
    ["a scene took the metatable away", ["setmetatable(bag.one.item, nil)"], "7 6 1 2 nil K 7 6 nil."],
  ] as const)("loads to the same fields when %s", ([, writes, shown], context) => {
    const story = memoryStory(source(property, writes), context);
    expect(runText(story)).toBe("One.");
    save(story, "before");
    expect(runText(story)).toBe("Two.");
    save(story, "after");
    expect(playOn(story).beats).toEqual([shown]);
    expect(load(story, "after")).toEqual([shown]);
    expect(load(story, "before")).toEqual(["Two.", shown]);
    expect(story.perform({ op: "loadSave", save: "after" })).toMatchObject({ ok: true });
    save(story, "again");
    expect(load(story, "again")).toEqual([shown]);
  });
});
