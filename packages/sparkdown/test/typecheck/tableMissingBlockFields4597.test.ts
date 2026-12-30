import { describe, expect, test, vi } from "vitest";
import { reportText } from "../reportText";
import { continueBeats, makeRuntimeStoryFromSource } from "../runtime/runtimeTestHarness";
import { compileTyped } from "./compiledTypes";
import { inScene, livingSession, reports, STRICT, withoutUnused, written, wrong } from "./typeReports";
import { compilerOf, lines, MAIN } from "./undeclaredPropertyReports";

vi.setConfig({ testTimeout: 60000 });

const VALUE = "{ strength = 3, luck = 5, deep = { one = 1, two = 2 } }";
const TYPE = "{ deep: { one: number, two: number }, luck: number, strength: number }";
const KINDS: Readonly<Record<string, string>> = {
  "without a written type": lines("define item {", `  stats = ${VALUE}`, "}"),
  "with a written type": lines("define item {", `  stats: ${TYPE} = ${VALUE}`, "}"),
};
const STORES = lines(
  "store mine = { strength = 1, deep = { one = 1, two = 2 } }",
  "store other = { luck = 9 }",
  "store same = { strength = 8 }",
  "store full = { strength = 1, luck = 2, deep = { one = 1, two = 2 } }",
  "store part = { strength = 1, luck = 2, deep = { one = 9 } }",
  "store ones = { one = 9 }",
  "store list = { 1, 2 }",
  "store empty = {}",
  "store gapped = { [2] = 1 }",
  "const fixed = { strength = 4, deep = { one = 1, two = 2 } }",
  "const fixed_list = { 1, 2 }",
  "function make()",
  "  return { strength = 7 }",
  "end",
  "store made = make()",
);
const READS = (owner: string) => `S {${owner}.stats.strength} L {${owner}.stats.luck}.`;

const messagesOf = async (text: string): Promise<string[]> => {
  const { program } = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
  return withoutUnused(program.diagnostics?.[MAIN]).map((diagnostic) => `${written(text, diagnostic)} | ${reportText(diagnostic)}`);
};

const storyOf = (text: string): string[] => {
  const { story, errorMessages } = makeRuntimeStoryFromSource(text);
  expect(errorMessages).toEqual([]);
  return continueBeats(story).map(({ text }) => text.trim());
};

interface Row {
  defines: readonly string[];
  body?: readonly string[];
  reads?: string;
  story: string;
  reported?: string;
  strictOnly?: true;
}

const check = async ({ defines, body = [], reads = READS("item.axe"), story, reported, strictOnly }: Row) => {
  const found: string[][] = [];
  for (const kind of Object.values(KINDS)) {
    const text = kind + STORES + lines(...defines) + inScene(...body, reads);
    expect(storyOf(text)).toEqual([story]);
    const byDefault = await messagesOf(text);
    const strict = await messagesOf(STRICT + text);
    expect(strict.map((message) => message.split(" | ")[0])).toEqual(reported === undefined ? [] : [reported]);
    expect(byDefault).toEqual(strictOnly ? [] : strict);
    found.push(strict);
  }
  expect(found[0]).toEqual(found[1]);
};

describe("a table that lacks fields of the kind's block is reported where the story reads nil (I-4597)", () => {
  test.each<[string, Row]>([
    ["define", { defines: ["define item.axe { stats = mine }"], story: "S 1 L nil.", reported: "mine" }],
    ["define … as", { defines: ["define item.big { stats { strength = 6 } }", "define item.axe as big { stats = mine }"], story: "S 1 L nil.", reported: "mine" }],
    ["override of a definition without the block", { defines: ["define item.axe { }", "override item.axe { stats = mine }"], story: "S 1 L nil.", reported: "mine" }],
    ["override of a definition whose parent writes the block", { defines: ["define item.big { stats { strength = 6 } }", "define item.axe as big { }", "override item.axe { stats = mine }"], story: "S 1 L nil.", reported: "mine" }],
    ["replace", { defines: ["define item.axe { stats { strength = 6 } }", "replace item.axe { stats = mine }"], story: "S 1 L nil.", reported: "mine" }],
    ["override after a replace that leaves the block out", { defines: ["define item.axe { stats { strength = 6 } }", "replace item.axe { }", "override item.axe { stats = mine }"], story: "S 1 L nil.", reported: "mine" }],
    ["new", { defines: [], body: ["& local made = new item { stats = mine }"], reads: READS("made"), story: "S 1 L nil.", reported: "mine" }],
    ["new, from what a function returns", { defines: ["function make_stats()", "  return { strength = 7 }", "end"], body: ["& local made = new item { stats = make_stats() }"], reads: READS("made"), story: "S 7 L nil.", reported: "make_stats()" }],
    ["a variable in a block in place", { defines: ["define item.axe { stats { deep = ones } }"], reads: "{item.axe.stats.luck} {item.axe.stats.deep.two}", story: "5 nil", reported: "ones" }],
    ["a variable in a table in place with a type", { defines: ["define item.axe { stats = { strength = 1, deep = ones } :: { strength: number, deep: { one: number } } }"], reads: "{item.axe.stats.luck} {item.axe.stats.deep.two}", story: "5 nil", reported: "{ strength = 1, deep = ones } :: { strength: number, deep: { one: number } }" }],
    ["a block in the table", { defines: ["define item.axe { stats = part }"], reads: "{item.axe.stats.deep.two}", story: "nil", reported: "part" }],
    ["two tables that both lack a field have one message", { defines: ["define item.axe { stats = mine }", "override item.axe { stats = same }"], story: "S 8 L nil.", reported: "mine" }],
    ["an override in place of another field", { defines: ["define item.axe { stats = mine }", "override item.axe { stats { strength = 4 } }"], story: "S 4 L nil.", reported: "mine" }],
    ["two constants that both lack a field have one message", { defines: ["define item.axe { stats = fixed }", "override item.axe { stats = fixed }"], story: "S 4 L nil.", reported: "fixed" }],
    ["a table and then what a function returned", { defines: ["define item.axe { stats = mine }", "override item.axe { stats = made }"], story: "S 7 L nil.", reported: "made" }],
    ["what a function returned and then a table", { defines: ["define item.axe { stats = made }", "override item.axe { stats = mine }"], story: "S 1 L nil.", reported: "made" }],
    ["a variable that starts with an empty table", { defines: ["define item.axe { stats = empty }"], story: "S nil L nil.", reported: "empty" }],
    ["a block in the table, in an override of a definition that writes only the block around it", { defines: ["define item.axe { stats { strength = 6 } }", "override item.axe { stats = part }"], reads: "{item.axe.stats.luck} {item.axe.stats.deep.two}", story: "2 nil", reported: "part" }],
    ["an override in place with a number that makes no list", { defines: ["define item.axe { stats = mine }", "override item.axe { stats { [2] = 1 } }"], story: "S 1 L nil.", reported: "mine" }],
    ["a scene's assignment, in strict", { defines: ["define item.axe { }"], body: ["& item.axe.stats = mine"], story: "S 1 L nil.", reported: "mine", strictOnly: true }],
    ["a scene's assignment in place, in strict", { defines: ["define item.axe { }"], body: ["& item.axe.stats = { strength = 1, deep = full.deep }"], story: "S 1 L nil.", reported: "{ strength = 1, deep = full.deep }", strictOnly: true }],
  ])("%s", (_name, row) => check(row));
});

describe("a list given to a block with named fields is reported (I-4597)", () => {
  test.each<[string, Row]>([
    ["in place", { defines: ["define item.axe { stats = { 1, 2 } }"], story: "S nil L nil.", reported: "{ 1, 2 }" }],
    ["by a variable", { defines: ["define item.axe { stats = list }"], story: "S nil L nil.", reported: "list" }],
    ["in place, in an override of a definition that writes the block", { defines: ["define item.axe { stats { strength = 6 } }", "override item.axe { stats = { 1, 2 } }"], story: "S nil L nil.", reported: "{ 1, 2 }" }],
    ["by a variable, in an override of a definition that writes the block", { defines: ["define item.axe { stats { strength = 6 } }", "override item.axe { stats = list }"], story: "S nil L nil.", reported: "list" }],
    ["by a constant, in an override of a definition that writes the block", { defines: ["define item.axe { stats { strength = 6 } }", "override item.axe { stats = fixed_list }"], story: "S nil L nil.", reported: "fixed_list" }],
    ["in a block of the block", { defines: ["define item.axe { stats { deep = { 1, 2 } } }"], reads: "{item.axe.stats.luck} {item.axe.stats.deep.two}", story: "5 nil", reported: "{ 1, 2 }" }],
    ["in place, with a type", { defines: ["define item.axe { stats = { 1, 2 } :: { number } }"], story: "S nil L nil.", reported: "{ 1, 2 } :: { number }" }],
    ["to new, with a type", { defines: [], body: ["& local made = new item { stats = { 1, 2 } :: { number } }"], reads: READS("made"), story: "S nil L nil.", reported: "{ 1, 2 } :: { number }" }],
    ["in place, with a name whose nil has a type", { defines: ["define item.axe { stats = { 1, 2, strength = nil :: any } }"], story: "S nil L nil.", reported: "{ 1, 2, strength = nil :: any }" }],
    ["in place, with a sum for a number", { defines: ["define item.axe { stats = { [1] = 1, [1 + 1] = 2 } }"], story: "S nil L nil.", reported: "{ [1] = 1, [1 + 1] = 2 }" }],
    ["in place, with a sum for a number and a type", { defines: ["define item.axe { stats = { [1] = 1, [1 + 1] = 2 } :: { number } }"], story: "S nil L nil.", reported: "{ [1] = 1, [1 + 1] = 2 } :: { number }" }],
    ["to new, with a sum for a number and a type", { defines: [], body: ["& local made = new item { stats = { [1] = 1, [1 + 1] = 2 } :: { number } }"], reads: READS("made"), story: "S nil L nil.", reported: "{ [1] = 1, [1 + 1] = 2 } :: { number }" }],
    ["to new", { defines: [], body: ["& local made = new item { stats = { 1, 2 } }"], reads: READS("made"), story: "S nil L nil.", reported: "{ 1, 2 }" }],
    ["by a scene's assignment, in strict", { defines: ["define item.axe { }"], body: ["& item.axe.stats = { 1, 2 }"], story: "S nil L nil.", reported: "{ 1, 2 }", strictOnly: true }],
  ])("%s", (_name, row) => check(row));

  test.each([
    ["{ 1, 2, strength = nil }", []],
    ["{ strength = 1, strength = nil, 2 }", ["strength"]],
  ])("in place, with a name that has no value: %s", async (value, others) => {
    const text = KINDS["without a written type"]! + lines(`define item.axe { stats = ${value} }`) + inScene(READS("item.axe"));
    expect(storyOf(text)).toEqual(["S nil L nil."]);
    expect((await reports(text)).map((report) => report.split(":")[0])).toEqual([...others, value]);
  });
});

describe("nothing is reported where the story holds every field (I-4597)", () => {
  test.each(["steps = { { x = 9 }, [k] = { x = 1, y = 2 } }", "steps { [1] = { x = 9 }, [k] = { x = 1, y = 2 } }"])("an item beside a computed name: %s", async (steps) => {
    const kind = lines('const k = "extra"', "type Step = { x: number, y: number }", "define item { steps: { [number]: Step, a: Step } = { [1] = { x = 1, y = 2 }, a = { x = 3, y = 4 } } }");
    const text = kind + lines(`define item.axe { ${steps} }`) + inScene("{item.axe.steps[1].x} {item.axe.steps[1].y}");
    expect(storyOf(text)).toEqual(["9 2"]);
    expect(await reports(text)).toEqual([]);
  });

  test.each<[string, Row]>([
    ["a block in place", { defines: ["define item.axe { stats { strength = 1, deep { one = 4 } } }"], story: "S 1 L 5." }],
    ["a table in place", { defines: ["define item.axe { stats = { strength = 1 } }"], story: "S 1 L 5." }],
    ["a table in place with a type", { defines: ["define item.axe { stats = { strength = 1 } :: { strength: number } }"], story: "S 1 L 5." }],
    ["a table in place whose first item is nil", { defines: ["define item.axe { stats = { nil, 2 } }"], story: "S 3 L 5." }],
    ["a table in place whose only item is nil", { defines: ["define item.axe { stats = { nil } }"], story: "S 3 L 5." }],
    ["a table in place whose first item is a nil with a type", { defines: ["define item.axe { stats = { nil :: any, 2 } }"], story: "S 3 L 5." }],
    ["a table in place whose only item is a nil with a type", { defines: ["define item.axe { stats = { (nil :: number?) } }"], story: "S 3 L 5." }],
    ["a table in place with a type and a sum for a number that makes no list", { defines: ["define item.axe { stats = { [1] = 1, [1 + 2] = 2 } :: { number } }"], story: "S 3 L 5." }],
    ["a table in place with an item and a computed name", { defines: ['const k = "strength"', "define item.axe { stats = { 1, [k] = 2 } }"], story: "S 2 L 5." }],
    ["a table in place with a type, over blocks that the definition writes", { defines: ["define item.axe { stats { deep { one = 6 } } }", "override item.axe { stats = { deep = ones } :: { deep: { one: number } } }"], reads: "{item.axe.stats.deep.one} {item.axe.stats.deep.two}", story: "9 2" }],
    ["a variable with a type, over a block that the definition writes", { defines: ["define item.axe { stats { luck = 6 } }", "override item.axe { stats = full :: { strength: number } }"], story: "S 1 L 2." }],
    ["a table in place given to new", { defines: [], body: ["& local made = new item { stats = { strength = 1 } }"], reads: READS("made"), story: "S 1 L 5." }],
    ["a variable that has every field", { defines: ["define item.axe { stats = full }"], story: "S 1 L 2." }],
    ["an override of a block that the definition writes", { defines: ["define item.axe { stats { strength = 6 } }", "override item.axe { stats = mine }"], story: "S 1 L 5." }],
    ["an override of a block and of the block inside it that the definition writes", { defines: ["define item.axe { stats { deep { one = 6 } } }", "override item.axe { stats = part }"], reads: "{item.axe.stats.deep.one} {item.axe.stats.deep.two}", story: "9 2" }],
    ["an override of a block that the definition writes, with a variable that starts with an empty table", { defines: ["define item.axe { stats { strength = 6 } }", "override item.axe { stats = empty }"], story: "S 6 L 5." }],
    ["an override of a block that the definition writes, as its parent does", { defines: ["define item.big { stats { strength = 6 } }", "define item.axe as big { stats { strength = 7 } }", "override item.axe { stats = mine }"], story: "S 1 L 5." }],
    ["an override of a block that the kind writes", { defines: ["override item { stats = mine }", "define item.axe { }"], story: "S 1 L 5." }],
    ["an override in place of the field that is missing", { defines: ["define item.axe { stats = mine }", "override item.axe { stats { luck = 4 } }"], story: "S 1 L 4." }],
    ["an override in place of the field that is missing from a constant", { defines: ["define item.axe { stats = fixed }", "override item.axe { stats { luck = 9 } }"], story: "S 4 L 9." }],
    ["an override with a table that has the field that is missing", { defines: ["define item.axe { stats = mine }", "override item.axe { stats = other }"], story: "S 1 L 9." }],
    ["an override in place inside the block that is missing", { defines: ["define item.axe { stats = part }", "override item.axe { stats { deep { two = 5 } } }"], reads: "{item.axe.stats.deep.one} {item.axe.stats.deep.two}", story: "9 5" }],
    ["an override of a table in place with a number that makes no list", { defines: ["define item.axe { stats = { [2] = 1 } }", "override item.axe { stats = mine }"], story: "S 1 L 5." }],
    ["an override with a table whose number makes no list", { defines: ["define item.axe { stats { strength = 6 } }", "override item.axe { stats = gapped }"], story: "S 6 L 5." }],
    ["a replace that takes the table away", { defines: ["define item.axe { stats = mine }", "replace item.axe { stats { strength = 6 } }"], story: "S 6 L 5." }],
    ["an override in place of a list", { defines: ["define item.axe { stats = { 1, 2 } }", "override item.axe { stats { strength = 4 } }"], story: "S 4 L 5." }],
  ])("%s", (_name, row) => check(row));

  test("a field that may be nil, in a kind with and without a written type", async () => {
    const kinds = [lines("define hero {", "  bag { size = 1, label = nil }", "}"), lines("define hero {", "  bag: { size: number, label: string? } = { size = 1 }", "}")];
    for (const kind of kinds) {
      const text = kind + lines("store small = { size = 2 }", "define hero.ann { bag = small }") + inScene("{hero.ann.bag.size}");
      expect(storyOf(text)).toEqual(["2"]);
      expect(await reports(text)).toEqual([]);
      expect(await reports(STRICT + text + inScene("& hero.ann.bag = small").replace("start", "after"))).toEqual([]);
    }
  });
});

describe("a misspelt name in a block in place keeps its one message (I-4597)", () => {
  test.each(Object.entries(KINDS))("in a kind %s", async (_name, kind) => {
    for (const define of ["define item.axe { stats { strenght = 1 } }", "define item.axe { stats = { strenght = 1 } }", "define item.axe { stats { deep { onne = 1 } } }", "define item.axe { }\noverride item.axe { stats { strenght = 1 } }"]) {
      const text = kind + lines(define) + inScene("Hi.");
      const found = await messagesOf(text);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatch(/^(strenght|onne) \| unknown-property(-in-table)?-with-match .*"match":".*(strength|one)/);
    }
  });
});

describe("every kind of field counts (I-4597)", () => {
  test.each([
    ["a function", "twice = function(n: number): number return n * 2 end"],
    ["a function without types", "twice = function(n) return n end"],
    ["a list", 'twice = { "a" }'],
    ["a definition", "twice = item.other"],
  ])("%s", async (_name, field) => {
    const text = lines("define item { }", "define item.other { }", "define bag {", "  stats {", "    size = 1", `    ${field}`, "  }", "}", "store small = { size = 2 }", "define bag.a { stats = small }") + inScene("{bag.a.stats.size} {bag.a.stats.twice}");
    expect(storyOf(text)).toEqual(["2 nil"]);
    expect((await reports(text)).map((report) => report.split(":")[0])).toEqual(["small"]);
  });

  test("a field that a parent declares, and not one that the definition declares itself", async () => {
    const start = KINDS["without a written type"]! + STORES;
    const parent = lines("define item.big { stats { declare extra = 1 } }", "define item.axe as big { stats = full }");
    const own = lines("define item.axe { stats { declare extra = 1 } }", "override item.axe { stats = full }");
    expect((await reports(start + parent + inScene("Hi."))).map((report) => report.split(":")[0])).toEqual(["full"]);
    expect(await reports(start + own + inScene("Hi."))).toEqual([]);
    expect((await reports(start + own.replace("override", "replace") + inScene("Hi."))).map((report) => report.split(":")[0])).toEqual(["full"]);
  });

  test("a block of the built-in animation", async () => {
    const text = lines("store shared = { duration = 2 }", "define animation.mine { timing = shared }", "define animation.own { timing { duration = 2 } }", "override animation.own { timing = shared }") + inScene("Hi.");
    expect((await reports(text)).map((report) => report.split(":")[0])).toEqual(["shared"]);
  });
});

describe("a block with a function in it, or with a variable (I-4597)", () => {
  const TWICE = "twice = function(n: number): number return n * 2 end";

  test.each([
    ["a function", TWICE, `store part = { ${TWICE} }`],
    ["a constant", "twice = two", "store part = { twice = 4 }"],
  ])("needs its other fields too: %s", async (_name, field, part) => {
    const text = lines("const two = 2", "define bag {", "  stats {", "    size = 1", `    ${field}`, "  }", "}", part, "store small = { size = 2 }", "define bag.a { stats = part }", "define bag.b { stats = small }") + inScene("{bag.a.stats.size} {bag.b.stats.twice}");
    expect(storyOf(text)).toEqual(["nil nil"]);
    expect((await reports(text)).map((report) => report.split(":")[0])).toEqual(["part", "small"]);
  });

  const PARENT = ["define bag.big { stats { size = 9, declare deep { one = 1, DEEP } } }", "define bag.a as big { stats = small }"] as const;
  const AMENDED = ["override bag { stats { declare deep { one = 1, DEEP } } }", "define bag.a { stats = small }"] as const;

  test.each([
    ["a parent", TWICE, ...PARENT],
    ["an override of the kind", TWICE, ...AMENDED],
    ["a parent, with a computed name,", `[k] = 2, ${TWICE}`, ...PARENT],
    ["an override of the kind, with a computed name,", `[k] = 2, ${TWICE}`, ...AMENDED],
  ])("in a block that %s declares", async (_name, deep, declares, gives) => {
    const text = lines('const k = "x"', "define bag { stats { size = 1 } }", declares.replace("DEEP", deep), "store small = { size = 2 }", gives) + inScene("{bag.a.stats.size} {bag.a.stats.deep}");
    expect(storyOf(text)).toEqual(["2 nil"]);
    expect((await reports(text)).map((report) => report.split(":")[0])).toEqual(["small"]);
  });

  test("no message names a type that only the checker has", async () => {
    const text = lines("define bag {", "  stats {", "    size = 1", `    ${TWICE}`, "  }", "}", "store bad = { size = 2, twice = nil }", "define bag.a { stats = bad }") + inScene("Hi.");
    const [message, ...others] = await messagesOf(text);
    expect(others).toEqual([]);
    expect(message).toContain("'{ size: any, twice: any }'");
    expect(message).not.toContain("~nil");
  });
});

describe("a type written with the table is believed (I-4597)", () => {
  test.each(Object.entries(KINDS))("in a kind %s", async (_name, kind) => {
    for (const value of [`{} :: ${TYPE}`, `({} :: ${TYPE})`]) expect(await reports(kind + lines(`store typed = ${value}`, "define item.axe { stats = typed }") + inScene("Hi."))).toEqual([]);
    for (const type of [TYPE, "any"]) expect(await reports(kind + lines("store empty = {}", `define item.axe { stats = empty :: ${type} }`) + inScene("Hi."))).toEqual([]);
  });
});

describe("a block that has its fields from a written type only (I-4597)", () => {
  test.each([
    ["an empty table, and a kind without a value", "define item { stats: Stats? = nil }", "empty"],
    ["an empty table, and a kind with a variable", "define item { stats: Stats = shared }", "empty"],
    ["a list, and a type with other names", "define item { stats: { [string]: number, strength: number } = { strength = 3 } }", "{ 1, 2 }"],
    ["a list, and a type with numbers", "define item { stats: { [number]: number, strength: number } = { strength = 3 } }", "{ 1, 2 }"],
    ["a list, and a type with numbers, which may be nil", "define item { stats: { [number]: number, strength: number }? = { strength = 3 } }", "{ 1, 2 }"],
    ["a list, and a type with numbers in another part", "define item { stats: { number } & { strength: number } = { strength = 3 } }", "{ 1, 2 }"],
    ["a list, and a type with other names in another part", "define item { stats: { [string]: number } & { strength: number } = { strength = 3 } }", "{ 1, 2 }"],
    ["a list, and a type with other names in each of two choices", "define item { stats: { [string]: number, strength: number } | { [string]: number, strength: number, luck: number } = { strength = 3 } }", "{ 1, 2 }"],
  ])("%s", async (_name, kind, value) => {
    const text = lines("type Stats = { strength: number, luck: number }", "store shared = { strength = 3, luck = 5 }", "store empty = {}", kind, `define item.axe { stats = ${value} }`) + inScene("{item.axe.stats.strength}");
    expect(storyOf(text)).toEqual(["nil"]);
    expect((await reports(text)).map((report) => report.split(":")[0])).toEqual([value]);
  });

  test.each<[string, string[]]>([
    ["{ [string]: number, strength: number? }", ["1", "2"]],
    ["{ [number]: number, strength: number? }", []],
    ["{ number } | { strength: number }", []],
  ])("a list as a whole is no mistake where no name is needed: %s", async (type, items) => {
    const found = await reports(lines(`define item { stats: ${type} = { strength = 3 } }`, "define item.axe { stats = { 1, 2 } }") + inScene("Hi."));
    expect(found.map((report) => report.split(":")[0])).toEqual(items);
  });
});

describe("a table that a scene gives to a block may be written afterwards (I-4597)", () => {
  test.each(["{ [string]: any }", "{ [string]: number, strength: number }", "{ [string]: number } & { strength: number }"])("a block of the type %s", async (type) => {
    const text = STRICT + lines(`define item { stats: ${type} = { strength = 3 } }`, "define item.axe { }") + inScene("& local own = { strength = 1 }", "& item.axe.stats = own", "& own.other = 2", "{item.axe.stats.other}");
    expect(storyOf(text)).toEqual(["2"]);
    expect(await reports(text)).toEqual([]);
  });
});

describe("a definition that adds to a block of its kind is still one of that kind (I-4597)", () => {
  const TAKERS = lines(
    "store cond = true",
    "define item { a: tool = tool.saw, b: tool | hero = tool.band, c: tool? = tool.saw }",
    "define box { a = tool.base, list: { tool } = { tool.saw, tool.band }, gear { t: tool = tool.saw } }",
    "define box.one { a = tool.saw, gear { t = tool.band } }",
    "override box.one { a = tool.band }",
    "define box.two { list = { tool.saw } }",
    "define box.three { gear = { t = tool.saw } }",
    "define pair { a: typeof(tool.saw) = tool.band }",
    "function use(t: tool): number",
    "  return 1",
    "end",
    "function give(): tool",
    "  return tool.saw",
    "end",
    "store held: tool = give()",
  );
  const BODY = [
    "& local made = new box { a = tool.saw, gear = { t = tool.band } }",
    "& local one: tool = tool.saw",
    "& one = tool.band",
    "& local other: { tool } = { tool.saw, new tool.band { } }",
    "& local either: tool | hero = if cond then tool.saw else tool.base",
    "& local list = { tool.saw }",
    "& list[1] = tool.band",
    "& local same: typeof(tool.saw) = tool.band",
    "& held = tool.band",
    "& box.one.a = tool.saw",
    "& box.one.gear = { t = tool.saw }",
  ];
  const FN = "function(n: number): number return n * 2 end";
  const GRIP = "grip { length = 1, deep { one = 1 } }";
  const ITEMS = "steps { { x = 1 }, { x = 2 } }";

  test.each<[string, kind: string, defines: string[], reads: string, story: string]>([
    ["a value", GRIP, ["define tool.saw { grip { declare colour = 3 } }", "define tool.band as saw { }"], "{tool.band.grip.length} {tool.band.grip.colour}", "1 3"],
    ["a value, in a definition made from another", GRIP, ["define tool.saw { grip { declare colour = 3 } }", "define tool.band as saw { grip { declare edge = 4 } }"], "{tool.band.grip.colour} {tool.band.grip.edge}", "3 4"],
    ["a value, in an override", GRIP, ["define tool.saw { }", "override tool.saw { grip { declare colour = 3 } }", "define tool.band as saw { }"], "{tool.band.grip.colour}", "3"],
    ["a value, in a replace", GRIP, ["define tool.saw { }", "replace tool.saw { grip { declare colour = 3 } }", "define tool.band as saw { }"], "{tool.band.grip.colour}", "3"],
    ["a value, in an override of the kind", GRIP, ["override tool { grip { declare colour = 3 } }", "define tool.saw { grip { declare edge = 4 } }", "define tool.band as saw { }"], "{tool.band.grip.colour} {tool.band.grip.edge}", "3 4"],
    ["a value with a type, and a value that is nil", GRIP, ["define tool.saw { grip { declare colour: string? = nil, declare edge = nil } }", "define tool.band { grip { declare edge = nil, declare colour: string? = nil } }"], "{tool.saw.grip.length} {tool.saw.grip.edge}", "1 nil"],
    ["a function and a definition", GRIP, [`define tool.saw { grip { declare twice = ${FN}, declare owner = hero.ann } }`, "define tool.band as saw { }"], "{tool.band.grip.twice(4)}", "8"],
    ["a block", GRIP, ["define tool.saw { grip { declare inner { two = 2 } } }", "define tool.band as saw { grip { inner { declare three = 3 } } }"], "{tool.band.grip.inner.two} {tool.band.grip.inner.three}", "2 3"],
    ["a value in a block of the block", GRIP, ["define tool.saw { grip { deep { declare two = 2 } } }", "define tool.band as saw { }"], "{tool.band.grip.deep.one} {tool.band.grip.deep.two}", "1 2"],
    ["any name", GRIP, ["define tool.saw { grip { ... } }", "define tool.band as saw { grip { deep { ... } } }"], "{tool.band.grip.length}", "1"],
    ["a value in a block that only the definition has", GRIP, ["define tool.saw { declare gear { teeth = 5 } }", "define tool.band as saw { gear { declare edge = 4 } }"], "{tool.band.gear.teeth} {tool.band.gear.edge}", "5 4"],
    ["a value in an item", ITEMS, ["define tool.saw { steps { { x = 3, declare y = 4 } } }", "define tool.band as saw { }"], "{tool.band.steps[1].x} {tool.band.steps[1].y}", "3 4"],
    ["a value in an item, in a definition made from another", ITEMS, ["define tool.saw { }", "define tool.band as saw { steps { { x = 3, declare y = 4 } } }"], "{tool.saw.steps[1].x} {tool.band.steps[1].y}", "1 4"],
    ["a block in an item", ITEMS, ["define tool.saw { steps { { x = 3, declare inner { y = 4 } } } }", "define tool.band as saw { }"], "{tool.band.steps[1].inner.y}", "4"],
  ])("%s", async (_name, kind, defines, reads, story) => {
    const start = lines("define hero { name = 1 }", "define hero.ann { }", `define tool { ${kind} }`, "define tool.base { }", ...defines);
    expect(storyOf(start + inScene(reads))).toEqual([story]);
    const text = start + TAKERS + inScene(...BODY, reads);
    expect(await reports(text)).toEqual([]);
    expect(await reports(STRICT + text)).toEqual([]);
  });

  test("a scene's assignment still needs what the kind and the definition have in the block, in strict", async () => {
    const start = lines(`define tool { ${GRIP} }`, "define tool.saw { grip { declare colour = 3 }, declare gear { teeth = 5 } }", "store whole = { length = 2, colour = 3, deep = { one = 3 } }", "store long = { length = 2, deep = { one = 3 } }");
    const text = start + inScene("& tool.saw.grip = whole", "& tool.saw.grip = long", "& tool.saw.gear = { }", "{tool.saw.grip.colour} {tool.saw.gear.teeth}");
    expect(storyOf(text)).toEqual(["nil nil"]);
    expect((await reports(STRICT + text)).map((report) => report.split(":")[0])).toEqual(["long", "{ }"]);
  });

  test("a definition of another kind, or a table without the block's fields, is still reported", async () => {
    const start = lines("define hero { grip { length = 1 } }", "define hero.ann { }", `define tool { ${GRIP}, ${ITEMS} }`, "define tool.base { }", "define tool.saw { grip { declare colour = 3 }, steps { { x = 1, declare y = 2 } } }", "function use(t: tool): number", "  return 1", "end");
    expect((await reports(start + lines("define item { a: tool = hero.ann, b: typeof(tool.saw) = tool.base }") + inScene("Hi."))).map((report) => report.trim()).sort()).toEqual(["hero.ann: Expected this to be 'tool', but got 'hero';", "tool.base: Expected this to be 'tool', but got 'tool';"]);
    expect((await reports(STRICT + start + inScene("& local n = use(hero.ann)", "& local list: { { x: string } } = tool.saw.steps"))).map((report) => report.split(":")[0])).toEqual(["hero.ann", "tool.saw.steps"]);
  });

  test.each<[string, kind: string, band: string, saw: string]>([
    ["a value", "name = 1", "declare tag: number | string = 1", "declare tag: number = 1"],
    ["a value in a block", GRIP, "grip { declare tag: number | string = 1 }", "grip { declare tag: number = 1 }"],
    ["a value in an item", ITEMS, "steps { { x = 1, declare tag: number | string = 1 } }", "steps { { x = 1, declare tag: number = 1 } }"],
    ["the open names", "name = 1", "...: number | string", "...: number"],
    ["the open names in a block", GRIP, "grip { ...: number | string }", "grip { ...: number }"],
    ["a definition", "name = 1", "declare tag = hero.ann", "declare tag = 1"],
    ["a table with a written type", "name = 1", "declare tag: { x: number } = { x = 1 }", "declare tag: { x: number, y: number } = { x = 1, y = 2 }"],
    ["a list with a written type", "name = 1", "declare tag: { number | string } = { 1 }", "declare tag: { number } = { 1 }"],
  ])("two definitions that give %s other types are still reported", async (_name, kind, band, saw) => {
    const text = lines("define hero { name = 1 }", "define hero.ann { }", `define tool { ${kind} }`, `define tool.band { ${band} }`, `define tool.saw { ${saw} }`, "define item { a: tool = tool.saw, b: typeof(tool.band) = tool.saw }") + inScene("& local either: { tool } = { tool.band, tool.saw }");
    for (const mode of ["", STRICT]) expect((await reports(mode + text)).map((report) => report.trim())).toEqual(["tool.saw: Expected this to be 'tool', but got 'tool';"]);
  });

  test("a value of another type in a block or an item is still reported where a scene keeps the other definition's, in strict", async () => {
    const start = lines(`define tool { ${GRIP}, ${ITEMS} }`, "define tool.band { grip { declare tag: number | string = 1 }, steps { { x = 1, declare tag: number | string = 1 } } }", "define tool.saw { grip { declare tag: number = 1 }, steps { { x = 1, declare tag: number = 1 } } }");
    const found = await reports(STRICT + start + inScene("& local grips = { tool.band.grip }", "& grips[1] = tool.saw.grip", "& tool.band.steps[1] = tool.saw.steps[1]"));
    expect(found.map((report) => report.split(":")[0])).toEqual(["tool.saw.grip", "tool.saw.steps[1]"]);
  });

  test("a block whose name in quotes reads as the path of another is another place, in strict", async () => {
    const start = lines('define tool { grip { deep { one = 1 } }, ["grip.deep"] { one: number | string = 1 } }', "define tool.base { }");
    const found = await reports(STRICT + start + inScene('& local quoted: typeof(tool.base["grip.deep"]) = tool.base.grip.deep'));
    expect(found.map((report) => report.split(":")[0])).toEqual(["tool.base.grip.deep"]);
  });

  test("a name that no item has is still reported", async () => {
    const text = lines(`define tool { ${ITEMS} }`, "define tool.saw { steps { { x = 3, declare width = 4 } } }") + inScene("{tool.saw.steps[1].width} {tool.saw.steps[1].widht}");
    const found = await reports(text);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^widht: undeclared-key-with-match .*"match":"width"/);
  });
});

describe("a definition in a function (I-4597)", () => {
  test("has the same reports for a kind with and without a written type", async () => {
    const found = [];
    for (const kind of Object.values(KINDS)) found.push(await messagesOf(kind + STORES + lines("function f()", "  define item.inner { stats = { 1, 2 } }", "end") + inScene("Hi.")));
    expect(found[0]!.map((message) => message.split(" | ")[0])).toEqual(["{ 1, 2 }"]);
    expect(found[1]).toEqual(found[0]);
  });
});

describe("a block with a written type of several parts (I-4597)", () => {
  test("may lack a block that another statement writes whole", async () => {
    const start = lines("type Deep = { one: number } & { two: number }", "define item { stats: { strength: number, deep: Deep } = { strength = 3, deep = { one = 1, two = 2 } } }", "store mine = { strength = 1 }", "define item.axe { stats = mine }");
    const text = start + lines("override item.axe { stats { deep { one = 4, two = 5 } } }") + inScene("{item.axe.stats.deep.one} {item.axe.stats.deep.two}");
    expect(storyOf(text)).toEqual(["4 5"]);
    expect(await reports(text)).toEqual([]);
    expect(await reports(start + inScene("Hi."))).toHaveLength(1);
  });
});

describe("a value that is no table keeps its message (I-4597)", () => {
  test("a number that a function returned, in an override of a block that the definition writes", async () => {
    const text = KINDS["without a written type"]! + lines("function make_five(): number", "  return 5", "end", "store five = make_five()", "define item.axe { stats { strength = 6 } }", "override item.axe { stats = five }") + inScene("Hi.");
    expect(await reports(text)).toEqual([wrong("five", "item.stats", "number")]);
  });

  test("a number, by itself and by a variable", async () => {
    const text = KINDS["without a written type"]! + lines("store five = 5", "define item.axe { stats = 5 }", "define item.bow { stats = five }") + inScene("Hi.");
    expect(await reports(text)).toEqual([wrong("5", "item.stats", "number"), wrong("five", "item.stats", "number")]);
  });
});

describe("an edit elsewhere changes what is missing (I-4597)", () => {
  const OTHER = "inmemory:///other.sd";
  const fields = lines("define item {", "  stats = { strength = 3, luck = 5 }", "}", "store mine = { strength = 1 }", "define item.axe { stats = mine }");

  test("an override in another file, the kind's block and the table itself", async () => {
    const { edit, step } = livingSession({ [MAIN]: fields + inScene("Hi."), [OTHER]: lines("override item.axe {", "  stats { luck = 4 }", "}") });
    expect((await step()).found).toEqual([]);
    edit(OTHER, "luck = 4", "strength = 4");
    expect((await step()).found).toHaveLength(1);
    edit(MAIN, "luck = 5", "lucky = nil");
    expect((await step()).found).toEqual([]);
    edit(MAIN, "lucky = nil", "luck = 5");
    edit(MAIN, "{ strength = 1 }", "{ strength = 1, luck = 1 }");
    expect((await step()).found).toEqual([]);
  });

  test("a constant and a variable's empty table, in the file and in an override of another file", async () => {
    const start = lines("define item {", "  stats { strength = 3, luck = 5 }", "}", "const fixed = { strength = 4 }", "store empty = {}", "define item.axe { stats = fixed }", "define item.cup { stats = empty }");
    const { edit, step } = livingSession({ [MAIN]: start + inScene("Hi."), [OTHER]: lines("const other = { strength = 4 }", "override item.axe { stats = other }") });
    expect((await step()).found).toHaveLength(2);
    edit(OTHER, "strength = 4", "luck = 4");
    expect((await step()).found).toHaveLength(1);
    edit(MAIN, "empty = {}", "empty = { strength = 1, luck = 1 }");
    expect((await step()).found).toEqual([]);
    edit(OTHER, "luck = 4", "strength = 4");
    expect((await step()).found).toHaveLength(1);
    edit(MAIN, "fixed = { strength = 4 }", "fixed = { strength = 4, luck = 4 }");
    expect((await step()).found).toEqual([]);
  });

  test("a keystroke in a scene checks no definition again", async () => {
    const { edit, step } = livingSession({ [MAIN]: fields + inScene("Hi.", "& local n = 1", "{n}") });
    const { found } = await step();
    expect(found).toHaveLength(1);
    edit(MAIN, "local n = 1", "local n = 2");
    expect(await step()).toEqual({ found, checked: 1 });
  });
});
