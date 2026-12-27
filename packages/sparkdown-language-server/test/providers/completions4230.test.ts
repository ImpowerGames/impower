import { expect, test } from "vitest";
import { SCRIPT, typedDocument } from "./typedCompletionHarness";

const DEFINITIONS = "define item {\n  sharpness = 1\n  label = \"\"\n}\n\ndefine item.sword {\n  sharpness = 2\n}\n\ndefine item.axe {\n  sharpness = 3\n}\n";
const inScene = (...lines: string[]) => `${DEFINITIONS}\nscene start\n${lines.map((line) => `  ${line}\n`).join("")}end\n`;
const listed = async (marked: string, others?: Record<string, string>) => (await (await typedDocument(marked, SCRIPT, others)).at("1")).labels;

test.each([
  ["at the dot", inScene("local a = new item.@1")],
  ["before a call", inScene("local a = new item.@1()")],
  ["with a part of the name", inScene("local a = new item.s@1()")],
  ["with the whole name", inScene("local a = new item.sword@1 { sharpness = 1 }")],
  ["in a function", `${DEFINITIONS}function run()\n  return new item.@1\nend\n`],
  ["in a store", `${DEFINITIONS}store held = new item.@1\n`],
  ["in a story line", inScene("A {new item.@1}.")],
])("`new item.` lists the definitions of the kind, and none of its properties, %s (I-4230)", async (_place, marked) => {
  expect(await listed(marked)).toEqual(["axe", "sword"]);
});

test("`new item.` lists the definitions of another file (I-4230)", async () => {
  expect(await listed('include "items"\n\nfunction run()\n  return new item.@1\nend\n', { "file:///proj/items.sd": DEFINITIONS })).toEqual(["axe", "sword"]);
});

test("`new` lists no definitions for a name that is no kind, or in a comment (I-4230)", async () => {
  expect(await listed(inScene("local a = new nothing.@1"))).toEqual([]);
  expect(await listed(inScene("local a = 1 -- new item.@1"))).toEqual([]);
});

test.each(["The blade {sword.@1} shines.", "The blade {sword.@1", "The blade {1 + sword.@1} shines.", "HERO: The blade {sword.sh@1} shines."])(
  "a story line's `%s` lists the members with their types (I-4230)",
  async (line) => {
    const list = await (await typedDocument(inScene("local sword = new item()", line))).at("1");
    expect(list.asked).toBe(true);
    expect([list.item("sharpness")?.detail, list.item("label")?.detail]).toEqual(["number", "string"]);
  },
);
