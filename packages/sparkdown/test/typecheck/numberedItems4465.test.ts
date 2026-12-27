import { describe, expect, it } from "vitest";
import { inScene, livingSession, reports, SCENE, wrong } from "./typeReports";
import { lines, MAIN } from "./undeclaredPropertyReports";

const QUEST = lines(
  "type Point = { x: number, y: number }",
  "define quest {",
  '  steps = { { title = "a", goal = 1 } }',
  '  names = { "x" }',
  "  points: { Point } = { { x = 1, y = 2 } }",
  "  spots: { [number]: Point } = { [10] = { x = 1, y = 2 } }",
  "  marks = { [10] = { hp = 1 } }",
  "}",
);

const table = (kind: string, list: string, items: string) => lines(`define ${kind}.probe {`, `  ${list} = { ${items} }`, "}");
const block = (kind: string, list: string, ...items: string[]) => lines(`define ${kind}.probe {`, `  ${list} {`, ...items.map((item) => `    ${item}`), "  }", "}");

const inBoth = async (kind: string, list: string, ...items: string[]) => {
  const inTable = await reports(QUEST + table(kind, list, items.join(", ")) + SCENE);
  expect(await reports(QUEST + block(kind, list, ...items) + SCENE)).toEqual(inTable);
  return inTable;
};

const OPACITY = wrong('"x"', "number?", "string");
const GOAL = wrong('"x"', "number", "string");

describe("a list item of a definition written with its number (I-4465)", () => {
  it.each([
    ["without its number", ['{ opacity = "x" }']],
    ["first", ['[1] = { opacity = "x" }']],
    ["after an item without a number", ["{ x = 1 }", '[2] = { opacity = "x" }']],
    ["out of order", ['[2] = { opacity = "x" }', "[1] = { x = 5 }"]],
    ["as a sum", ['[0 + 1] = { opacity = "x" }']],
  ])("is held to the item's type: %s", async (_, items) => {
    expect(await inBoth("shadow", "layers", ...items)).toEqual([OPACITY]);
  });

  it.each([
    ["a number left out before it", "2"],
    ["0", "0"],
    ["a negative number", "-1"],
    ["a fraction", "1.5"],
  ])("is held to the item's type where its number is out of the list's run: %s", async (_, number) => {
    expect((await inBoth("shadow", "layers", `[${number}] = { opacity = "x" }`)).sort()).toEqual([OPACITY, `${number}: The numbers of a list must run from 1 without a gap.`].sort());
  });

  it("is held to the item's type in a nested block that has no `=`", async () => {
    expect(await reports(block("shadow", "layers", '[1] { opacity = "x" }') + SCENE)).toEqual([OPACITY]);
  });

  it("is held to the types that an own kind's default gives", async () => {
    expect(await inBoth("quest", "steps", '[1] = { goal = "x" }')).toEqual([GOAL]);
    expect(await inBoth("quest", "names", "[1] = 5")).toEqual([wrong("5", "string", "number")]);
  });

  it("is checked for misspelt names", async () => {
    const misspelt = (kind: string, name: string, meant: string, remedy: string) => [`${name}: Cannot add property \`${name}\` to ${kind} \`probe\`. Did you mean \`${meant}\`? To add it on purpose, ${remedy}.`];
    const inBlock = (written: string) => `write it in a block instead of a table: \`${written}\``;
    expect(await reports(QUEST + table("quest", "steps", "[1] = { gaol = 1 }") + SCENE)).toEqual(misspelt("quest", "gaol", "goal", inBlock("steps { [1] { declare gaol = … } }")));
    expect(await reports(QUEST + block("quest", "steps", "[1] = { gaol = 1 }") + SCENE)).toEqual(misspelt("quest", "gaol", "goal", inBlock("[1] { declare gaol = … }")));
    expect(await reports(QUEST + block("shadow", "layers", "[1] = { opacty = 1 }") + SCENE)).toEqual(misspelt("shadow", "opacty", "opacity", inBlock("[1] { declare opacty = … }")));
    expect(await reports(QUEST + block("shadow", "layers", "[1] { opacty = 1 }") + SCENE)).toEqual(misspelt("shadow", "opacty", "opacity", "write `declare opacty`"));
  });

  it("has no report where the advice for a misspelt name is followed", async () => {
    expect(await reports(QUEST + block("quest", "steps", "[1] { declare gaol = 1 }") + SCENE)).toEqual([]);
    expect(await reports(QUEST + block("shadow", "layers", "{ x = 1 }", "[2] { declare opacty = 1 }") + SCENE)).toEqual([]);
  });

  it("has no report where it is right", async () => {
    expect(await inBoth("shadow", "layers", "[1] = { opacity = 0.5 }", "[2] = { x = 1 }")).toEqual([]);
    expect(await inBoth("quest", "steps", '[2] = { title = "b" }', "[1] = { goal = 2 }")).toEqual([]);
    expect(await inBoth("quest", "names", '[1] = "b"', '[4] = "c"')).toEqual([]);
    expect(await inBoth("quest", "marks", "[10] = { hp = 5 }", "[30] = { hp = 6 }")).toEqual([]);
  });

  it("needs every field of its type in a list, and none where the story lays the table over the kind's", async () => {
    const whole = await inBoth("quest", "points", "{ x = 1 }");
    expect(whole).toHaveLength(1);
    expect(await inBoth("quest", "points", "[1] = { x = 1 }")).toHaveLength(1);
    expect(await inBoth("quest", "spots", "[10] = { x = 5 }")).toEqual([]);
    expect(await inBoth("quest", "spots", '[10] = { x = "x" }')).toEqual([GOAL]);
  });

  it("changes its report with an edit of its value or its number", async () => {
    const session = livingSession({ [MAIN]: QUEST + table("quest", "steps", "[1] = { goal = 1 }") + inScene("A coin.") });
    expect((await session.step()).found).toEqual([]);
    session.edit(MAIN, "[1] = { goal = 1 }", '[1] = { goal = "x" }');
    expect((await session.step()).found).toEqual([GOAL]);
    session.edit(MAIN, "[1] = { goal", "[3] = { goal");
    expect((await session.step()).found).toEqual([GOAL]);
    session.edit(MAIN, '[3] = { goal = "x" }', "[3] = { goal = 4 }");
    expect((await session.step()).found).toEqual([]);
  });
});
