import { describe, expect, test } from "vitest";
import { continueBeats, makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

const lines = (...rows: string[]): string => `${rows.join("\n")}\n`;

const play = (definitions: readonly string[], body: readonly string[], context: RecordingContext): string[] => {
  const source = lines(...definitions, "scene start", ...body.map((line) => `  ${line}`), "end");
  const { story, errorMessages } = makeRuntimeStoryFromSource(source, context);
  const errors = [...errorMessages];
  story.onError = (message: string) => errors.push(message);
  const texts = continueBeats(story).map(({ text }) => text.trim());
  expect(errors).toEqual([]);
  return texts;
};

const WEAPON = "define weapon { power = 1, marks { a = 5, b = 6, deep { x = 1, y = 2 } } }";
const HELD = [WEAPON, "define weapon.axe { }", "define bag { item = weapon.axe }"];
const ONE = "define bag.one { item = weapon.axe }";
const OVERRIDE = "override bag.one { item { marks { a = 7 } } }";
const MARKS = "{bag.one.item.marks.a} {bag.one.item.marks.b} {bag.one.item.marks.deep.x} {bag.one.item.marks.deep.y}";

const around = (shown: string, ...calls: string[]): string[] => [shown, ...calls.flatMap((call) => [`& ${call}`, shown])];

describe("setmetatable on a definition that a property holds leaves the blocks in it as they were", () => {
  test.for<[string, string[], string]>([
    ["when an override writes the block", [...HELD, ONE, OVERRIDE], "7 6 1 2"],
    ["when an override writes a block of the block", [...HELD, ONE, "override bag.one { item { marks { deep { x = 9 } } } }"], "5 6 9 2"],
    ["when an override writes both", [...HELD, ONE, "override bag.one { item { marks { a = 7, deep { y = 9 } } } }"], "7 6 1 9"],
    ["when the definition writes the block", [...HELD, "define bag.one { item { marks { a = 7 } } }"], "7 6 1 2"],
    ["when a stored property holds the definition", [WEAPON, "define weapon.axe { }", "define bag { store item = weapon.axe }", "define bag.one { item { marks { a = 7 } } }"], "7 6 1 2"],
    ["when the definition's parent holds the definition", [...HELD, "define bag.base { item = weapon.axe }", "define bag.one as base { }", OVERRIDE], "7 6 1 2"],
    ["when the held definition has a parent", [WEAPON, "define weapon.big { marks { b = 60 } }", "define weapon.axe as big { marks { deep { y = 20 } } }", "define bag { item = weapon.axe }", ONE, OVERRIDE], "7 60 1 20"],
    ["when the held definition writes the block itself", [WEAPON, "define weapon.axe { marks { a = 7 } }", "define bag { item = weapon.axe }", ONE], "7 6 1 2"],
    ["when the property holds the kind", [WEAPON, "define bag { item = weapon }", "define bag.one { item = weapon }", OVERRIDE], "7 6 1 2"],
  ])("%s", ([, definitions, shown], context) => {
    const calls = ["setmetatable(bag.one.item, {})", "setmetatable(bag.one.item, { __index = { extra = 3, marks = { b = 0 } } })", "setmetatable(bag.one.item, nil)"];
    expect(play(definitions, around(MARKS, ...calls), context)).toEqual([shown, shown, shown, shown]);
  });

  test("and they follow what the scene later writes to the held definition's kind", (context) => {
    const body = ["& setmetatable(bag.one.item, {})", "& weapon.marks.b = 60", "& bag.one.item.marks.a = 70", MARKS, "{weapon.marks.a} {weapon.axe.marks.b}"];
    expect(play([...HELD, ONE, OVERRIDE], body, context)).toEqual(["70 60 1 2", "5 60"]);
  });

  test("and a field that the override cleared stays cleared", (context) => {
    const cleared = "override bag.one { item { marks { a = 7, b = nil } } }";
    expect(play([...HELD, ONE, cleared], around(MARKS, "setmetatable(bag.one.item, {})"), context)).toEqual(["7 nil 1 2", "7 nil 1 2"]);
  });

  test("while the definition itself loses what its metatable gave and has the new one", (context) => {
    const shown = "{bag.one.item.power} {bag.one.item.extra} {getmetatable(bag.one.item) == given} {bag.one.item.marks == marks}";
    const body = ["& local given = { __index = { extra = 3 } }", "& local marks = bag.one.item.marks", ...around(shown, "setmetatable(bag.one.item, given)"), "{weapon.axe.power}"];
    expect(play([...HELD, ONE, OVERRIDE], body, context)).toEqual(["1 nil false true", "nil 3 true true", "1"]);
  });

  test("and giving it the metatable that it has changes nothing", (context) => {
    const shown = `${MARKS} {bag.one.item.power} {bag.one.item['$name']}`;
    expect(play([...HELD, ONE, OVERRIDE], around(shown, "setmetatable(bag.one.item, getmetatable(bag.one.item))"), context)).toEqual(["7 6 1 2 1 axe", "7 6 1 2 1 axe"]);
  });

  test("when a function that gives a variable its first value calls it", (context) => {
    const changes = ["function change()", "  setmetatable(bag.one.item, {})", "  return bag.one.item.marks.b", "end", "store first = change()"];
    expect(play([...HELD, ONE, OVERRIDE, ...changes], [`{first} ${MARKS}`], context)).toEqual(["6 7 6 1 2"]);
  });
});

test("a held definition that no block is written over loses what its metatable gave", (context) => {
  const definitions = [WEAPON, "define weapon.axe { }", "define bag { item = weapon.axe }", ONE];
  expect(play(definitions, around("{bag.one.item.power} {bag.one.item.marks == nil}", "setmetatable(bag.one.item, {})"), context)).toEqual(["1 false", "nil true"]);
});

test("setmetatable on an instance leaves the blocks that new gave it as they were", (context) => {
  const shown = "{made.marks.a} {made.marks.b} {made.marks.deep.y} {made.extra}";
  const calls = ["setmetatable(made, { __index = { extra = 3 } })", "setmetatable(made, nil)"];
  expect(play([WEAPON, "store made = new weapon { marks = { a = 7 } }"], around(shown, ...calls), context)).toEqual(["7 6 2 nil", "7 6 2 3", "7 6 2 nil"]);
});
