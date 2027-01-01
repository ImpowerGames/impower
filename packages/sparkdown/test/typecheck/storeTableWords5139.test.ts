import { describe, expect, test, vi } from "vitest";
import { compileTyped } from "./compiledTypes";
import { inScene, livingSession, reports, STRICT, wrong } from "./typeReports";
import { compilerOf, lines, MAIN, OTHER } from "./undeclaredPropertyReports";
import { reportText } from "../reportText";

vi.setConfig({ testTimeout: 120000 });

const SCENE = inScene("Hi.");
const AXE = lines("define item.axe {", "  stats = mine", "}");
const WORDS = '"angry" | "calm"';

const kind = (type: string, first: string) => lines("define item {", `  stats: ${type} = ${first}`, "}");
const MOOD = kind('{ mood: "calm" | "angry" }', '{ mood = "calm" }');
const MOOD_AND_LUCK = kind('{ mood: "calm" | "angry", luck: number }', '{ mood = "calm", luck = 1 }');
const HELPERS = lines("function one()", "  return 1", "end", "function word()", '  return "angry"', "end", "store flag = true", "define tool {", "  power = 1", "}", "define tool.saw { }");

const inBothModes = async (text: string, files: Record<string, string> = {}): Promise<string[]> => {
  const found = await reports(text, files);
  expect(await reports(STRICT + text, files)).toEqual(found);
  return found;
};

const places = async (text: string, files: Record<string, string> = {}) => (await inBothModes(text, files)).map((report) => report.split(": ")[0]);

const fullMessages = async (text: string): Promise<string> => {
  const { program } = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
  return (program.diagnostics?.[MAIN] ?? []).map(reportText).join("\n");
};

describe("the words of a table that a definition takes from a store of its own file (I-5139)", () => {
  test.each([
    ["a word", '{ mood: "calm" | "angry" }', '{ mood = "calm" }', '{ mood = "angry" }', '{ mood = "furious" }'],
    ["words in a list", '{ tags: { "a" | "b" } }', '{ tags = { "a" } }', '{ tags = { "b", "a" } }', '{ tags = { "b", "c" } }'],
    ["a list of words", '{ "a" | "b" }', '{ "a" }', '{ "b" }', '{ "c" }'],
    ["words and numbers in a list", '{ "a" | number }', '{ "a" }', '{ 3, "a" }', '{ 3, "b" }'],
    ["a literal true", "{ x: true | number }", "{ x = 1 }", "{ x = true }", "{ x = false }"],
    ["a table in a table", '{ deep: { mood: "calm" | "angry" } }', '{ deep = { mood = "calm" } }', '{ deep = { mood = "angry" } }', '{ deep = { mood = "loud" } }'],
    ["tables in a list", '{ { mood: "calm" | "angry", n: number? } }', "{}", '{ { mood = "angry" }, { mood = "calm", n = 1 } }', '{ { mood = "angry" }, { mood = "loud" } }'],
    ["one of two tables", '{ at: "a", x: number } | { at: "b", y: number }', '{ at = "a", x = 1 }', '{ at = "b", y = 1 }', '{ at = "b", x = 1 }'],
    ["a quoted key", '{ mood: "calm" | "angry" }', '{ mood = "calm" }', '{ ["mood"] = "angry" }', '{ ["mood"] = "loud" }'],
  ])("%s", async (_case, type, first, right, bad) => {
    for (const declares of ["store", "const"]) {
      for (const text of [kind(type, first) + AXE + SCENE, lines("define bag {", `  stats: ${type} = mine`, "}") + SCENE]) {
        expect(await inBothModes(`${declares} mine = ${right}\n${text}`)).toEqual([]);
        expect(await places(`${declares} mine = ${bad}\n${text}`)).toEqual(["mine"]);
      }
    }
  });

  test("the message names the wrong word", async () => {
    const store = 'store mine = { mood = "furious" }\n';
    for (const text of [MOOD + AXE, lines("define bag {", '  stats: { mood: "calm" | "angry" } = mine', "}")]) expect(await fullMessages(store + text + SCENE)).toContain("Expected property `mood` to be `\"angry\" | \"calm\"`, but got `\"furious\"`");
    expect(await inBothModes(store + MOOD + lines("define item.axe {", '  stats: { mood: "calm" | "angry" } = mine', "}") + SCENE)).toEqual([wrong("mine", WORDS, '"furious"')]);
  });

  test("the block of a built-in kind, also where it leaves something out", async () => {
    const text = lines("define animation.wiggle {", "  timing = mine", "}") + SCENE;
    const store = (direction: string) => `store mine = { duration = 1, delay = 0, easing = "linear", iterations = 1, fill = "both", direction = "${direction}" }\n`;
    expect(await inBothModes(store("normal") + text)).toEqual([]);
    expect(await places(store("norml") + text)).toEqual(["mine"]);
    expect(await places('store mine = { direction = "normal" }\n' + text)).toEqual(["mine"]);
  });

  test("words that a block of the kind takes, and an alias", async () => {
    const block = lines("define item {", "  stats {", '    mood: "calm" | "angry" = "calm"', '    deep { look: "up" | "down" = "up" }', "  }", "}") + AXE + SCENE;
    const alias = lines('type Mood = "calm" | "angry"', "type Stats = { mood: Mood }") + kind("Stats", '{ mood = "calm" }') + AXE + SCENE;
    expect(await inBothModes('store mine = { mood = "angry", deep = { look = "down" } }\n' + block)).toEqual([]);
    expect(await places('store mine = { mood = "angry", deep = { look = "left" } }\n' + block)).toEqual(["mine"]);
    expect(await inBothModes('store mine = { mood = "angry" }\n' + alias)).toEqual([]);
    expect(await places('store mine = { mood = "loud" }\n' + alias)).toEqual(["mine"]);
  });

  test.each([
    ["another store", 'store first = { mood = "WORD" }\nstore mine = first'],
    ["a field of another store", 'store first = { part = { mood = "WORD" } }\nstore mine = first.part'],
    ["a store for the word", 'store tone = "WORD"\nstore mine = { mood = tone }'],
    ["a constant for the word", 'const tone = "WORD"\nstore mine = { mood = tone }'],
    ["an `if`", 'store mine = { mood = if flag then "WORD" else "calm" }'],
    ["an `and` and an `or`", 'store mine = { mood = flag and "WORD" or "calm" }'],
    ["several of them", 'store mine = { mood = flag and "calm" or flag and "WORD" or "calm" }'],
    ["an `if` around the table", 'store mine = if flag then { mood = "WORD" } else { mood = "calm" }'],
    ["a type with other words", 'store mine: { mood: "sad" | "angry" | "loud" } = { mood = "WORD" }'],
    ["a key that is computed", 'store key = "more"\nstore mine = { [key] = 1, mood = "WORD" }'],
    ["a function that writes the word", 'store mine = { mood = "WORD" }\nfunction grow()\n  mine.mood = "calm"\nend'],
    ["a function that writes another field", 'store mine = { mood = "WORD" }\nfunction grow()\n  mine.extra = 1\nend'],
    ["a function that writes a computed key", 'store mine = { mood = "WORD" }\nfunction grow(key)\n  mine[key] = 1\nend'],
    ["a function that gives the store another table", 'store mine = { mood = "WORD" }\nfunction grow()\n  mine = { mood = "calm" }\nend'],
  ])("through %s", async (_case, store) => {
    expect(await inBothModes(`${HELPERS}${store.replace("WORD", "angry")}\n${MOOD}${AXE}${SCENE}`)).toEqual([]);
    expect(await places(`${HELPERS}${store.replace("WORD", "loud")}\n${MOOD}${AXE}${SCENE}`)).toEqual(["mine"]);
  });

  test.each([
    ["what a function gives", "one()", "word()"],
    ["an `if`", "if flag then 1 else 2", 'if flag then 1 else "a"'],
    ["a sum and a comparison", "one() + 1", "1 < 2"],
    ["a function", undefined, "function() return 1 end"],
    ["a definition", undefined, "tool.saw"],
    ["nothing", undefined, "nil"],
    ["text", undefined, '"x"'],
  ])("beside a word, the checker still knows %s", async (_case, right, bad) => {
    const store = (luck: string) => `${HELPERS}store mine = { mood = "angry", luck = ${luck} }\n${MOOD_AND_LUCK}${AXE}${SCENE}`;
    if (right) expect(await inBothModes(store(right))).toEqual([]);
    expect(await places(store(bad))).toEqual(["mine"]);
  });

  test("beside a word, a field that a function gives the table is known with its type, and a missing one is reported", async () => {
    const store = (grown: string) => `store mine = { mood = "angry" }\nfunction grow()\n  ${grown}\nend\n${MOOD_AND_LUCK}${AXE}${SCENE}`;
    expect(await inBothModes(store("mine.luck = 2"))).toEqual([]);
    expect(await places(store('mine.luck = "x"'))).toEqual(["mine"]);
    expect(await places(store("mine.mood = 'calm'"))).toEqual(["mine"]);
  });

  test("a table whose word only the checker knows keeps its report", async () => {
    expect(await places(`${HELPERS}store mine = { mood = word() }\n${MOOD}${AXE}${SCENE}`)).toEqual(["mine"]);
    expect(await places(`${HELPERS}store mine = { tags = { "a", word() } }\n${kind('{ tags: { "a" | "b" } }', '{ tags = { "a" } }')}${AXE}${SCENE}`)).toEqual(["mine"]);
  });

  test.each([
    ["a store with a kind as its type, in an `if`", "{ mood = WORD, luck = if flag then held else 1 }", "{ mood: TYPE, luck: number }"],
    ["a store with a kind as its type, in a list", "{ WORD, held }", "{ TYPE | number }"],
    ["a definition that is cast to its kind, in a list", "{ WORD, tool.saw :: tool }", "{ TYPE | number }"],
    ["a store that may be nil, in a table of a list", "{ { mood = WORD, luck = maybe } }", "{ { mood: TYPE, luck: number } }"],
    ["a new one, in a list", "{ WORD, new tool.saw }", "{ TYPE | number }"],
  ])("beside a word as beside a boolean, %s is reported", async (_case, table, type) => {
    const text = (word: string, types: string) => {
      const first = type.startsWith("{ mood") ? `{ mood = ${word}, luck = 1 }` : "{}";
      return `${HELPERS}store held: tool = tool.saw\nstore maybe: number? = nil\nstore mine = ${table.replace("WORD", word)}\n${kind(type.replace("TYPE", types), first)}${AXE}${SCENE}`;
    };
    expect(await places(text("true", "boolean"))).toEqual(["mine"]);
    expect(await places(text('"angry"', '"calm" | "angry"'))).toEqual(["mine"]);
  });

  test.each([
    ["a number", "key: number", "mine[key] = 1", ["mine"]],
    ["the number of a loop", "", "for at = 1, 3 do mine[at] = 1 end", ["mine"]],
    ["a parameter that is a number by its use", "key", "mine[key] = math.abs(key)", ["mine"]],
    ["text", "key: string", "mine[key] = 1", []],
    ["a parameter that may be anything", "key", "mine[key] = 1", []],
    ["a local that starts with text", "", 'local at = "luck"\n  mine[at] = 1', []],
  ])("a field that is missing is reported unless a function may write it, where the key is %s", async (_case, parameter, body, found) => {
    const text = `store mine = { mood = "angry" }\nfunction grow(${parameter})\n  ${body}\nend\n`;
    expect(await places(text + MOOD_AND_LUCK + AXE + SCENE)).toEqual(found);
    expect(await places(text + lines("define bag {", '  stats: { mood: "calm" | "angry", luck: number } = mine', "}") + SCENE)).toEqual(found);
  });

  test.each([
    ["to an item", "{ { mood = WORD } }", 'mine[1].luck = "x"', "{ { mood: TYPE, luck: number? } }"],
    ["to an item by a number", "{ { mood = WORD } }", 'mine[at].luck = "x"', "{ { mood: TYPE, luck: number? } }"],
    ["to one item of two", "{ { mood = WORD, luck = 1 }, { mood = WORD } }", "mine[1].luck = 1", "{ { mood: TYPE, luck: number } }"],
    ["to each item in a loop", "{ { mood = WORD } }", 'for _, each in ipairs(mine) do each.luck = "x" end', "{ { mood: TYPE, luck: number? } }"],
    ["to each item in a loop without a call", "{ { mood = WORD } }", 'for _, each in mine do each.luck = "x" end', "{ { mood: TYPE, luck: number? } }"],
    ["to a table that an `if` chooses", "{ deep = if flag then { mood = WORD } else { mood = WORD } }", "mine.deep.luck = 1", "{ deep: { mood: TYPE, luck: number } }"],
    ["through a cast", "{ deep = { mood = WORD } }", "(mine.deep :: any).luck = 1", "{ deep: { mood: TYPE, luck: number } }"],
    ["by a key that another list takes too", "{ mood = WORD }", "local x = numbers[key]\n  mine[key] = 1", "{ mood: TYPE, luck: number }"],
    ["by a local that is set to a number later", "{ mood = WORD }", 'local k = "a"\n  k = 1\n  mine[k] = 1', "{ mood: TYPE, luck: number }"],
  ])("beside a word as beside a boolean, what a function adds %s is reported", async (_case, table, body, type) => {
    const text = (word: string, types: string) =>
      `store flag = true\nstore numbers = { 1, 2 }\nstore mine = ${table.replaceAll("WORD", word)}\nfunction grow(key, at: number)\n  ${body}\nend\n${kind(type.replace("TYPE", types), "nil :: any")}${AXE}${SCENE}`;
    expect((await reports(text("true", "boolean"))).map((report) => report.split(": ")[0])).toContain("mine");
    expect((await reports(text('"angry"', '"calm" | "angry"'))).map((report) => report.split(": ")[0])).toContain("mine");
  });

  test("a table in a list that a function grows is not said to lack the field", async () => {
    const text = (body: string) => `store mine = { { mood = "angry" } }\nfunction grow()\n  ${body}\nend\n${kind('{ { mood: "calm" | "angry", luck: number } }', "{}")}${AXE}${SCENE}`;
    for (const body of ["mine[1].luck = 1", "for _, each in ipairs(mine) do each.luck = 1 end"]) expect(await fullMessages(text(body))).not.toContain("but got `{ mood");
  });

  test("stores that choose between each other again and again end, and the last one goes by its name", async () => {
    const ladder = Array.from({ length: 40 }, (_, at) => `store word_${at + 1} = flag and word_${at} or word_${at}`);
    const text = (at: number) => lines("store flag = true", 'store word_0 = "angry"', ...ladder, `store mine = { mood = word_${at} }`) + MOOD + AXE + SCENE;
    expect(await inBothModes(text(4))).toEqual([]);
    expect(await places(text(40))).toEqual(["mine"]);
  });

  test("a written type without words and a cast are held to", async () => {
    for (const store of ['store mine: { mood: string } = { mood = "angry" }', 'store mine = { mood = "angry" } :: { mood: string }', 'store mine = { mood = "angry" :: string }']) expect(await places(`${store}\n${MOOD}${AXE}${SCENE}`)).toEqual(["mine"]);
    for (const store of ['store mine: any = { mood = "angry" }', 'store mine: { mood: "calm" | "angry" } = { mood = "angry" }']) expect(await inBothModes(`${store}\n${MOOD}${AXE}${SCENE}`)).toEqual([]);
  });

  test.each([
    ["an override", ["define item.axe { }", "override item.axe {", "  stats = mine", "}"]],
    ["an override of the kind", ["override item {", "  stats = mine", "}"]],
    ["a replace", ["define item.axe { }", "replace item.axe {", "  stats = mine", "}"]],
    ["a child", ["define item.axe { }", "define item.big as axe {", "  stats = mine", "}"]],
    ["brackets", ["define item.axe {", "  stats = (mine)", "}"]],
    ["a type of its own", ["define item.axe {", '  stats: { mood: "calm" | "angry" } = mine', "}"]],
    ["a block with a type of its own", ["define bag {", "  deep {", '    stats: { mood: "calm" | "angry" } = mine', "  }", "}"]],
    ["a table with a type of its own", ["define bag {", '  deep: { stats: { mood: "calm" | "angry" } } = { stats = mine }', "}"]],
    ["an entry of a map", ["define bag {", '  steps: { [string]: { mood: "calm" | "angry" } } = {}', "}", "define bag.b {", "  steps { a = mine }", "}"]],
    ["an item of a list", ["define bag {", '  steps: { { mood: "calm" | "angry" } } = {}', "}", "define bag.b {", "  steps = { mine }", "}"]],
    ["a name under `...`", ["define bag {", "  steps {", '    ...: { mood: "calm" | "angry" }', "    a = mine", "  }", "}"]],
  ])("given in %s", async (_case, defines) => {
    const text = MOOD + lines(...defines) + SCENE;
    expect(await inBothModes('store mine = { mood = "angry" }\n' + text)).toEqual([]);
    expect(await places('store mine = { mood = "loud" }\n' + text)).toEqual(["mine"]);
  });

  test.each(["{ stats = mine }", "({ stats = mine })", "{ stats = if flag then mine else mine }", '{ stats = held["part"] }'])("given to `new item%s`", async (given) => {
    const text = (word: string) => `${HELPERS}store mine = { mood = "${word}" }\nstore held = { part = { mood = "${word}" } }\n${MOOD}${inScene(`& local made = new item${given}`, "{made.stats.mood}")}`;
    expect(await inBothModes(text("angry"))).toEqual([]);
    expect((await places(text("loud"))).length).toBeGreaterThan(0);
  });

  test("what `new` is given keeps the store's written type, since a scene may have stored another word of it", async () => {
    const made = inScene("& local made = new item { stats = mine }", "{made.stats.mood}");
    expect(await places(`store mine: { mood: "sad" | "angry" } = { mood = "angry" }\n${MOOD}${made}`)).toEqual(["mine"]);
    expect(await inBothModes(`store mine: { mood: "calm" | "angry" } = { mood = "angry" }\n${MOOD}${made}`)).toEqual([]);
  });

  test("a store of its own file whose table holds one of another file", async () => {
    const text = (deep: string) => `store mine = { mood = "angry", deep = ${deep} }\n` + kind('{ mood: "calm" | "angry", deep: { look: "up" | "down" } }', '{ mood = "calm", deep = { look = "up" } }') + AXE + SCENE;
    for (const [look, found] of [["down", []], ["left", ["mine"]]] as const) expect((await places(text("far"), { [OTHER]: `const far = { look = "${look}" }\n` })).filter((place) => place === "mine")).toEqual(found);
  });
});

test("an edit of the store, of what it starts with or of the kind updates the warning (I-5139)", async () => {
  const { edit, step } = livingSession({ [MAIN]: 'store tone = "angry"\nstore mine = { mood = tone, luck = one() }\nfunction one()\n  return 1\nend\n' + MOOD_AND_LUCK + AXE + lines("define bag {", '  stats: { mood: "calm" | "angry", luck: number } = mine', "}") + SCENE });
  const found = async () => (await step()).found.map((report) => report.split(": ")[0]);
  const both = ["mine", "mine"];
  expect(await found()).toEqual([]);
  edit(MAIN, 'tone = "angry"', 'tone = "loud"');
  expect(await found()).toEqual(both);
  edit(MAIN, "mood = tone", 'mood = "calm"');
  expect(await found()).toEqual([]);
  edit(MAIN, "return 1", 'return "x"');
  expect(await found()).toEqual(both);
  edit(MAIN, 'return "x"', "return 2");
  expect(await found()).toEqual([]);
  edit(MAIN, 'item {\n  stats: { mood: "calm"', 'item {\n  stats: { mood: "sad"');
  expect(await found()).toContain("mine");
  edit(MAIN, 'item {\n  stats: { mood: "sad"', 'item {\n  stats: { mood: "calm"');
  edit(MAIN, "luck = one()", 'extra = "x"');
  expect(await found()).toEqual(both);
  edit(MAIN, "return 2", "mine.luck = 2");
  expect(await found()).toEqual([]);
});

test("an edit of a store's word checks no more than the definitions that take it (I-5139)", async () => {
  const others = Array.from({ length: 20 }, (_, at) => `define item.other_${at} {\n  stats = plain\n}\n`).join("");
  const { edit, step } = livingSession({ [MAIN]: 'store plain = { mood = "calm" }\nstore mine = { mood = "angry" }\n' + MOOD + AXE + others + SCENE });
  await step();
  edit(MAIN, '"angry" }\ndefine', '"calm" }\ndefine');
  expect((await step()).checked).toBeLessThanOrEqual(2);
});
