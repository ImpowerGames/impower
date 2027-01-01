import { describe, expect, test, vi } from "vitest";
import { makeRuntimeStoryFromFiles, runToEnd } from "../runtime/runtimeRecordingHarness";
import { inScene, livingSession, newSessionReports, reports, STRICT } from "./typeReports";
import { lines, MAIN, OTHER } from "./undeclaredPropertyReports";

vi.setConfig({ testTimeout: 120000 });

const KINDS: Readonly<Record<string, string>> = {
  "with a written type": lines("define item {", "  stats: { strength: number, luck: number } = { strength = 3, luck = 5 }", "}"),
  "without a written type": lines("define item {", "  stats = { strength = 3, luck = 5 }", "}"),
};
const AXE = lines("define item.axe {", "  stats = mine", "}");
const SCENE = inScene("Hi.");

const ofType = (type: string, first: string) => lines("define item {", `  stats: ${type} = ${first}`, "}") + AXE + SCENE;

const places = (found: readonly string[]) => found.map((report) => report.split(": ")[0]);

const inBothModes = async (text: string, other: string): Promise<string[]> => {
  const found = await reports(text, { [OTHER]: other });
  expect(await reports(STRICT + text, { [OTHER]: other })).toEqual(found);
  return found;
};

describe("a definition's table from a store of another file is checked as one of its own file is (I-4693)", () => {
  describe.each(Object.entries(KINDS))("a block %s", (_name, kind) => {
    const text = kind + AXE + SCENE;

    test.each([
      ["a field is missing", "store mine = { strength = 1 }"],
      ["a field has another type", 'store mine = { strength = "x", luck = 1 }'],
      ["a field is nil", "store mine = { strength = 1, luck = nil }"],
      ["a field is story text", "store mine = { strength = @`a`, luck = 1 }"],
      ["a field is joined text", 'store mine = { strength = "a" .. 1, luck = 1 }'],
      ["a field is a definition", "define tool {\n  power = 1\n}\ndefine tool.saw { }\nstore mine = { strength = tool.saw, luck = 1 }"],
      ["a field is a new one", "define tool {\n  power = 1\n}\ndefine tool.saw { }\nstore mine = { strength = new tool.saw, luck = 1 }"],
      ["it is empty", "store mine = {}"],
      ["it is a list", "store mine = { 1, 2 }"],
      ["it is a list with names", "store mine = { 1, strength = 2 }"],
      ["its keys are numbers", "store mine = { [1] = 1, [2] = 3 }"],
      ["its key is quoted", 'store mine = { ["strength"] = 1 }'],
      ["it is in brackets", "store mine = ({ strength = 1 })"],
      ["it starts with another store", "store first = { strength = 1 }\nstore mine = first"],
      ["it is a field of another store", "store first = { inner = { strength = 1 } }\nstore mine = first.inner"],
      ["its type is written", "store mine: { strength: number } = { strength = 1 }"],
      ["its type may be nil", "store mine: { strength: number }? = { strength = 1 }"],
      ["it is cast", "store mine = { strength = 1 } :: { strength: number }"],
      ["a scene adds the field later", "store mine = { strength = 1 }\nscene grow\n  & mine.luck = 2\nend"],
    ])("is reported where %s", async (_case, store) => {
      const own = await reports(`${store}\n${text}`);
      expect(places(own)).toEqual(["mine"]);
      expect(await inBothModes(text, `${store}\n`)).toEqual(own);
    });

    test.each([
      ["has every field", "store mine = { strength = -1, luck = 1 + 2 }"],
      ["has one more", "store mine = { strength = 1, luck = 2, extra = true }"],
      ["has a type with every field", "type Both = { strength: number, luck: number }\nstore mine: Both = { strength = 1, luck = 2 }"],
      ["is any", "store mine: any = { strength = 1 }"],
      ["is cast to any", "store mine = { strength = 1 } :: any"],
      ["has a computed key", 'store key = "luck"\nstore mine = { [key] = 1, strength = 1 }'],
      ["gets the field in a function of its file", "store mine = { strength = 1 }\nfunction grow()\n  mine.luck = 2\nend"],
      ["has a field that a function gives", "function one()\n  return 1\nend\nstore mine = { strength = one(), luck = one() }"],
      ["is what a function gives", "function make()\n  return { strength = 1 }\nend\nstore mine = make()"],
    ])("has no warning where it %s", async (_case, store) => {
      expect(await inBothModes(text, `${store}\n`)).toEqual([]);
    });

    test("has no warning where the store is declared in two files, in a scene or nowhere", async () => {
      const store = "store mine = { strength = 1 }\n";
      const third = "inmemory:///third.sd";
      expect(await reports(text, { [OTHER]: store, [third]: store })).toEqual([]);
      expect(places(await reports(text, { [OTHER]: inScene("& store mine = { strength = 1 }") }))).not.toContain("mine: Expected this to be");
    });
  });

  test("a constant, and a type with a name, are shown by what they hold", async () => {
    for (const other of ["const mine = { strength = 1 }\n", "type Part = { strength: number }\nstore mine: Part = { strength = 1 }\n", "type Part = { strength: number, next: Part? }\nstore mine: Part = { strength = 1 }\n"]) {
      expect(places(await inBothModes(KINDS["with a written type"]! + AXE + SCENE, other))).toEqual(["mine"]);
    }
  });

  test.each([
    ["words", '{ mood: "calm" | "angry", name: string }', '{ mood = "calm", name = "a" }', '{ mood = "angry", name = "b" }', '{ mood = "loud", name = "b" }'],
    ["words in a list", '{ tags: { "a" | "b" } }', '{ tags = { "a" } }', '{ tags = { "b", "a" } }', '{ tags = { "b", "c" } }'],
    ["true beside a number", "{ x: true | number }", "{ x = 1 }", "{ x = true }", "{ x = false }"],
    ["a wider type", "{ x: number | string }", "{ x = 1 }", "{ x = 1 }", "{ x = true }"],
    ["a field that may be left out", "{ x: number, y: number? }", "{ x = 1 }", "{ x = 1 }", "{ y = 1 }"],
    ["an empty list in it", "{ points: { { x: number } } }", "{ points = { { x = 1 } } }", "{ points = {} }", "{ points = { { y = 1 } } }"],
    ["a map", "{ [string]: number }", "{ a = 1 }", "{ b = 1, c = 2 }", "{ 1 }"],
    ["a list", "{ number }", "{ 1 }", "{ 2, 3 }", '{ "a" }'],
    ["no table", "number | { x: number }", "1", "{ x = 1 }", "{ y = 1 }"],
  ])("a written type with %s", async (_case, type, first, right, wrong) => {
    const own = lines("define bag {", `  stats: ${type} = mine`, "}") + SCENE;
    for (const text of [ofType(type, first), own]) {
      expect(await inBothModes(text, `store mine = ${right}\n`)).toEqual([]);
      expect(places(await inBothModes(text, `store mine = ${wrong}\n`))).toEqual(["mine"]);
    }
  });

  test("an alias of words in the kind's file", async () => {
    const text = lines('type Mood = "calm" | "angry"', "type Stats = { mood: Mood }") + ofType("Stats", '{ mood = "calm" }');
    expect(await inBothModes(text, 'store mine = { mood = "angry" }\n')).toEqual([]);
    expect(places(await inBothModes(text, 'store mine = { mood = "loud" }\n'))).toEqual(["mine"]);
  });

  test("words that a field of the kind's block has as its type", async () => {
    const text = lines("define item {", "  stats {", '    mood: "calm" | "angry" = "calm"', '    deep { look: "up" | "down" = "up" }', '    name = ""', "  }", "}") + AXE + SCENE;
    expect(await inBothModes(text, 'store mine = { mood = "angry", deep = { look = "down" }, name = "a" }\n')).toEqual([]);
    expect(places(await inBothModes(text, 'store mine = { mood = "angry", deep = { look = "left" }, name = "a" }\n'))).toEqual(["mine"]);
  });

  test("the words of a built-in block", async () => {
    const text = lines("define animation.my_pulse {", "  timing = mine", "}") + SCENE;
    const all = (direction: string) => `store mine = { duration = 1, delay = 0, easing = "linear", iterations = 1, fill = "both", direction = "${direction}" }\n`;
    expect(await inBothModes(text, all("normal"))).toEqual([]);
    expect(places(await inBothModes(text, all("norml")))).toEqual(["mine"]);
  });

  test.each([
    ["in a block", ["define item.axe {", "  stats { deep = mine }", "}"], "{ one = 1 }"],
    ["in a table", ["define item.axe {", "  stats = { strength = 1, deep = mine }", "}"], "{ one = 1 }"],
    ["by a field", ["define item.axe {", "  stats { deep = mine.part }", "}"], "{ part = { one = 1 } }"],
    ["by a quoted field", ["define item.axe {", '  stats { deep = mine["part"] }', "}"], "{ part = { one = 1 } }"],
    ["in brackets", ["define item.axe {", "  stats { deep = (mine) }", "}"], "{ one = 1 }"],
    ["in an override", ["define item.axe { }", "override item.axe {", "  stats { deep = mine }", "}"], "{ one = 1 }"],
    ["in a replace", ["define item.axe { }", "replace item.axe {", "  stats { deep = mine }", "}"], "{ one = 1 }"],
  ])("given %s", async (_case, defines, table) => {
    const text = lines("define item {", "  stats = { strength = 3, deep = { one = 1, two = 2 } }", "}", ...defines) + SCENE;
    const store = `store mine = ${table}\n`;
    const own = (await reports(store + text)).filter((report) => report.startsWith("mine") || report.startsWith("(mine"));
    expect(own).toHaveLength(1);
    expect((await reports(text, { [OTHER]: store })).filter((report) => report.includes(": Expected this to be"))).toEqual(own);
  });

  test("an override that leaves out what its own definition writes", async () => {
    const text = (own: string) => KINDS["without a written type"]! + lines("define item.axe {", own, "}", "override item.axe {", "  stats = mine", "}") + SCENE;
    expect(await inBothModes(text("  stats { luck = 1 }"), "store mine = { strength = 1 }\n")).toEqual([]);
    expect(places(await inBothModes(text(""), "store mine = { strength = 1 }\n"))).toEqual(["mine"]);
  });

  test("a type written again on the kind's property has one warning", async () => {
    const text = KINDS["with a written type"]! + lines("define item.axe {", "  stats: { strength: number } = mine", "}") + SCENE;
    const found = await inBothModes(text, "store mine = { strength = 1 }\n");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^\{ strength: number \}: /);
  });
});

describe("what `new` is given (I-4693)", () => {
  const made = KINDS["without a written type"]! + inScene("& local made = new item { stats = mine }", "{made.stats.luck}");

  test("a table is held to the type its store writes, since a scene may have changed any other", async () => {
    expect(places(await inBothModes(made, "store mine: { strength: number } = { strength = 1 }\n"))).toEqual(["mine"]);
    expect(await inBothModes(made, "store mine: { strength: number, luck: number } = { strength = 1, luck = 1 }\n")).toEqual([]);
    expect(await inBothModes(made, "store mine = { strength = 1 }\nscene grow\n  & mine.luck = 2\nend\n")).toEqual([]);
  });
});

test("a definition of another script reads nil where the table of main.sd lacks the field, and is told so (I-4693)", async (context) => {
  const main = "store mine = { strength = 1 }\n" + inScene("S {item.axe.stats.strength} L {item.axe.stats.luck}.");
  const other = KINDS["without a written type"]! + AXE;
  const { story, errorMessages } = makeRuntimeStoryFromFiles(new Map([["main.sd", main], ["other.sd", other]]), context);
  expect(errorMessages).toEqual([]);
  expect(runToEnd(story)).toBe("S 1 L nil.\n");
  expect(places((await newSessionReports({ [MAIN]: main, [OTHER]: other }))[OTHER]!)).toEqual(["mine"]);
});

test("an edit of either file updates the warning (I-4693)", async () => {
  const { edit, step } = livingSession({ [MAIN]: KINDS["with a written type"]! + AXE + SCENE, [OTHER]: "type Part = { strength: number }\nstore first = { strength = 1, luck = 1 }\nstore mine = first\n" });
  const found = async () => places((await step()).found);
  expect(await found()).toEqual([]);
  edit(OTHER, "strength = 1, luck = 1", "strength = 1");
  expect(await found()).toEqual(["mine"]);
  edit(OTHER, "store mine = first", "store mine: Part = first");
  expect(await found()).toEqual(["mine"]);
  edit(OTHER, "{ strength: number }", "{ strength: number, luck: number }");
  expect(await found()).toEqual([]);
  edit(OTHER, "store mine: Part = first", "store mine = first");
  expect(await found()).toEqual(["mine"]);
  edit(MAIN, "luck: number }", "luck: number? }");
  expect(await found()).toEqual([]);
  edit(MAIN, "luck: number? }", "luck: number }");
  edit(OTHER, "store mine = first\n", "store mine = first\nfunction grow()\n  first.luck = 1\nend\n");
  expect(await found()).toEqual([]);
  edit(OTHER, "first.luck", "first.strength");
  expect(await found()).toEqual(["mine"]);
  edit(OTHER, "store first", "store firsts");
  expect(await found()).toEqual([]);
});
