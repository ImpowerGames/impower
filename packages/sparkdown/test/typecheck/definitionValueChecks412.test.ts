import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { compileTyped } from "./compiledTypes";
import { inScene, ITEM, livingSession, reports, SCENE, shown, STRICT, withoutUnused, wrong } from "./typeReports";
import { compilerOf, lines, MAIN, OTHER } from "./undeclaredPropertyReports";
import { unknownPropertyInTable } from "../missingNames";
import { coded } from "../reportText";

const LIMIT = 240_000;

const placesOf = async (text: string): Promise<string[]> => {
  const { program } = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
  return withoutUnused(program.diagnostics?.[MAIN]).map(({ range: { start, end } }) => `${start.line}:${start.character}-${end.line}:${end.character}`);
};

const POINTS = lines("type Point = { time: number, level: number }", "define gadget {", "  points: { Point } = { { time = 0, level = 1 } }", "}");

describe("a warning about a definition's value is at that value (I-412)", { timeout: LIMIT }, () => {
  const open = (...body: string[]) => lines("define hero {", "  stats {", "    ...: number", "    strength = 3", "  }", "}", "define hero.bob {", "  stats {", ...body.map((line) => `    ${line}`), "  }", "}") + SCENE;

  test("whatever the order of the values and of `...: Type`", async () => {
    expect(await placesOf(open('strength = "weak"', "...: string"))).toEqual(["8:15-8:21", "9:9-9:15"]);
    expect(await placesOf(open('strength = "weak"', "...: string", 'agility = "fast"'))).toEqual(["8:15-8:21", "9:9-9:15"]);
    expect(await placesOf(open("...: string", 'strength = "weak"'))).toEqual(["8:9-8:15", "9:15-9:21"]);
  });

  test("a table over several lines is marked to its end, whatever is wrong inside it", async () => {
    const text = POINTS + lines("define gadget.a {", "  points = {", "    {", '      time = "wrong"', "    }", "  }", "}") + SCENE;
    expect(await placesOf(text)).toEqual(["6:4-8:5", "7:13-7:20"]);
  });

  test("a message of its own stays on its value below another warning", async () => {
    const text = lines("define animation.fade {", "  timing {", "    iterations = false", '    duration = "fast"', "  }", "}") + SCENE;
    expect((await reports(text)).filter((report) => report.startsWith('"fast"'))).toEqual([`"fast": ${coded("text-as-time", { property: "duration", time: "0.5" })}`]);
  });
});

describe("a table in a list is held to the type of the list's items (I-412)", { timeout: LIMIT }, () => {
  test("a list of plain values takes no table, empty or not", async () => {
    const items = (value: string) => ITEM + lines("define item.a {", `  tags = { ${value} }`, "}") + SCENE;
    expect(await reports(items("{ x = 1 }"))).toEqual([wrong("{ x = 1 }", "string", "{ x: number }")]);
    expect(await reports(items("{}"))).toEqual([wrong("{}", "string", "{  }")]);
    expect(await reports(items("{ 1, 2 }"))).toEqual([wrong("{ 1, 2 }", "string", "{number}")]);
    expect(await reports(items('"new", "old"'))).toEqual([]);
  });

  test("a list with a type takes no empty table and no list where the type asks for fields", async () => {
    const missing = (value: string, table: string) => `${value}: Table type '${table}' not compatible with type 'Point' because the former is missing fields 'level', and 'time'`;
    const points = (value: string) => POINTS + lines("define gadget.a {", `  points = { ${value} }`, "}") + SCENE;
    expect(await reports(points("{}"))).toEqual([missing("{}", "{  }")]);
    expect(await reports(points("{ 1, 2 }"))).toEqual([missing("{ 1, 2 }", "{any}")]);
    expect(await reports(points("{ time = 1, level = 2 }"))).toEqual([]);
  });

  test("a list of lists or of dictionaries takes them, empty or not", async () => {
    const kind = lines("define grid {", "  words: { string } = {}", "  rows: { { number } } = {}", "  maps: { { [string]: number } } = {}", "}");
    const grid = (...body: string[]) => kind + lines("define grid.a {", ...body.map((line) => `  ${line}`), "}") + SCENE;
    expect(await reports(grid("rows = { {}, { 2, 3 } }", "maps = { {} }"))).toEqual([]);
    expect(await reports(grid('rows = { { "x" } }', "words = { {}, { 1 } }"))).toEqual([wrong('"x"', "number", "string"), wrong("{}", "string", "{  }"), wrong("{ 1 }", "string", "{any}")]);
  });

  test("a list of tables takes neither a string nor a number, and an item is named as a script reaches it", async () => {
    const quest = lines("define quest {", '  steps = { { text = "a", inner = { n = 1 } } }', "}");
    const steps = (value: string) => quest + lines("define quest.a {", `  steps = { ${value} }`, "}") + SCENE;
    expect(await reports(steps('"go"'))).toEqual([wrong('"go"', "quest.steps[1]", "string")]);
    expect(await reports(steps("5"))).toEqual([wrong("5", "quest.steps[1]", "number")]);
    expect(await reports(steps('{ text = "b" }, { inner = "x" }, { inner = 5 }'))).toEqual([wrong('"x"', "quest.steps[1].inner", "string"), wrong("5", "quest.steps[1].inner", "number")]);
    expect(await reports(steps('{ text = "b" }, { inner = { n = 2 } }'))).toEqual([]);
    expect(await reports(STRICT + quest + lines("define quest.a {}") + inScene("& quest.a.steps[1].inner = 5"))).toEqual([wrong("5", "quest.steps[1].inner", "number")]);
  });

  test("a block takes neither a number nor a string", async () => {
    const block = (value: string) => ITEM + lines("define item.a {", `  timing = ${value}`, "}") + SCENE;
    expect(await reports(block("5"))).toEqual([wrong("5", "item.timing", "number")]);
    expect(await reports(block('"long"'))).toEqual([wrong('"long"', "item.timing", "string")]);
    expect(await reports(block("{ duration = 2 }"))).toEqual([]);
  });
});

describe("a block that did not declare a property is held to its type (I-412)", { timeout: LIMIT }, () => {
  const declaring = lines("override item.sword {", "  declare weight = 5", "  declare stats {", "    range = 10", '    names = { "a" }', "  }", "}");
  const wrongValues = [wrong('"heavy"', "number", "string"), wrong('"far"', "number", "string"), wrong("4", "string", "number")];

  test.each(["override", "replace"])("in a second block, which is a `%s`, of the same file", async (word) => {
    const second = (weight: string, range: string, name: string) => lines(`${word} item.sword {`, `  weight = ${weight}`, "  stats {", `    range = ${range}`, `    names = { ${name} }`, "  }", "}");
    expect(await reports(ITEM + declaring + second('"heavy"', '"far"', "4") + SCENE)).toEqual(wrongValues);
    expect(await reports(ITEM + declaring + second("6", "7", '"b"') + SCENE)).toEqual([]);
  });

  test("`...: Type` of one block types what the next adds", async () => {
    const bag = lines("define bag {", "  ...", "  size = 1", "}", "override bag {", "  ...: string", "}");
    expect(await reports(bag + lines("override bag {", "  coins = 5", "}") + SCENE)).toEqual([wrong("5", "string", "number")]);
    expect(await reports(bag + lines("override bag {", '  coins = "five"', "}") + SCENE)).toEqual([]);
  });

  test("a property that an `override` adds to a kind has the type of the value it is given there", async () => {
    const kind = lines("define item {", "  sharpness = 1", "}", "override item {", "  declare weight = 5", "}");
    const text = kind + lines("override item {", '  weight = "heavy"', "}", "define item.a {", '  weight = "x"', "}") + SCENE;
    expect(await reports(text)).toEqual([wrong('"heavy"', "number", "string"), wrong('"x"', "number", "string")]);
  });
});

describe("story text where a definition holds text (I-412)", { timeout: LIMIT }, () => {
  const kind = lines("store greeting = @`Blade`", "store coins = 5", "define item {", '  name = ""', "  size = 1", '  tags = { "a" }', "  label {", '    text = "x"', "  }", "}");
  const item = (...body: string[]) => STRICT + kind + lines("define item.a {", ...body.map((line) => `  ${line}`), "}");

  test.each(["@`Blade`", "greeting"])("`%s` is taken by a property, a list and a property in a block", async (text) => {
    expect(await reports(item(`name = ${text}`, `tags = { ${text}, "b" }`, "label {", `  text = ${text}`, "}") + SCENE)).toEqual([]);
  });

  test("but not by a number, and a number is not text", async () => {
    expect(await reports(item("size = greeting", "name = coins") + SCENE)).toEqual([wrong("greeting", "number", "StoryText"), wrong("coins", "string", "number")]);
    expect(await reports(item("tags = { coins }", "label {", "  text = coins", "}") + SCENE)).toEqual([wrong("coins", "StoryText | string", "number"), wrong("coins", "StoryText | string", "number")]);
  });

  test("a script may write it too", async () => {
    expect(await reports(item('name = "x"') + inScene("& item.a.name = greeting"))).toEqual([]);
  });
});

describe("a value is held to one type (I-412)", { timeout: LIMIT }, () => {
  const kind = lines("define hero {", "  stats {", "    ...: number", "    strength = 3", "  }", "  timing {", "    duration = 1", "  }", "}");
  const hero = (...body: string[]) => reports(kind + lines("define hero.bob {", ...body.map((line) => `  ${line}`), "}") + SCENE);

  test("the type on the property, or on the block around it, before the kind's", async () => {
    const typed = await hero('timing: { duration: string } = { duration = "slow" }');
    expect(typed).toEqual(["{ duration: string }: Expected this to be"]);
    expect(await hero('timing: { duration: number } = { duration = "slow" }')).toEqual([wrong('"slow"', "number", "string")]);
  });

  test("the block's own `...: Type` for a name that the kind does not have, and the kind's type for one it has", async () => {
    const stats = (...body: string[]) => hero("stats {", ...body.map((line) => `  ${line}`), "}");
    expect(await stats("...: boolean", 'agility = "fast"')).toEqual([wrong('"fast"', "boolean", "string"), wrong("boolean", "number", "boolean")]);
    expect(await stats("...: boolean", 'strength = "weak"')).toEqual([wrong("boolean", "number", "boolean"), wrong('"weak"', "number", "string")]);
    expect(await stats("...: boolean", "strength = 5")).toEqual([wrong("boolean", "number", "boolean")]);
  });

  const half = lines("function half(n: number): number", "  return n / 2", "end");
  const isOther = (report: string) => !report.startsWith("severity");

  test("the values that an `if` in it gives, and a call inside it apart from them", async () => {
    const stats = async (value: string) => (await reports(half + kind + lines("define hero.bob {", "  stats {", "    ...: boolean", `    strength = ${value}`, "  }", "}") + SCENE)).filter(isOther);
    const mark = wrong("boolean", "number", "boolean");
    expect(await stats("if true then 1 else (2)")).toEqual([mark]);
    expect(await stats('if true then "a" else ("b")')).toEqual([mark, wrong('"a"', "number", "string"), wrong('"b"', "number", "string")]);
    expect(await stats('half("x")')).toEqual([wrong('"x"', "number", "string"), mark]);
    expect(await stats('if true then half("y") else 2')).toEqual([wrong('"y"', "number", "string"), mark]);
  });

  test("a table that an `if` gives, by the type of the block around it", async () => {
    const pair = (value: string) => reports(lines("define elf {", "  stats {", "    ...: { x: number }", "    pair { x = 1 }", "  }", "}", "define elf.a {", "  stats {", "    ...: { x: number }", `    pair = ${value}`, "  }", "}") + SCENE);
    expect(await pair("if true then { x = 1 } else { x = 2 }")).toEqual([]);
    expect(await pair('if true then { x = 1 } else { x = "q" }')).toEqual([wrong('"q"', "number", "string")]);
  });

  test("a block of the kind's may leave out what `...: Type` asks for, and a new one may not", async () => {
    const stats = (...body: string[]) =>
      reports(lines("define elf {", "  stats {", "    ...", "    timing {", "      duration = 1", "      delay = 2", "    }", "  }", "}", "define elf.a {", "  stats {", "    ...: { duration: number, delay: number }", ...body, "  }", "}") + SCENE);
    expect(await stats("    timing {", "      duration = 5", "    }")).toEqual([]);
    expect(await stats("    timing {", '      duration = "x"', "    }")).toEqual([wrong('"x"', "number", "string")]);
    expect(await stats("    other = { duration = 5 }")).toEqual(["{ duration = 5 }: Table type '{ duration: number }' not compatible with type '{ delay: number, duration: number }' because the former is missing field 'delay'"]);
  });

  test("a property that an earlier `override` declares keeps its type under a later one's `...: Type`", async () => {
    const amended = (...later: string[]) => reports(lines("define hero { stats {} }", "define hero.bob {}", "override hero.bob {", "  stats {", "    declare strength = 3", "  }", "}", "override hero.bob {", "  stats {", ...later, "  }", "}") + SCENE);
    expect(await amended("    ...: boolean", "    strength = 5")).toEqual([]);
    expect(await amended("    ...: boolean", '    strength = "weak"', "    agility = 4")).toEqual([wrong("4", "boolean", "number"), wrong('"weak"', "number", "string")]);
  });

  const stats = (word: string, ...body: string[]) => lines(`${word} {`, "  stats {", ...body.map((line) => `    ${line}`), "  }", "}");
  const STATS = lines("define hero { stats {} }", "define hero.bob {}");
  const DECLARED = ["declare strength = 3"];
  const TYPED = ["...: boolean", "strength = 5", "speed = 4"];

  test.each([
    ["the first", ["...", ...DECLARED], TYPED],
    ["the second", DECLARED, ["...", ...TYPED.slice(1, 2)]],
    ["neither", DECLARED, TYPED],
  ])("and a plain `...` in %s changes nothing, for a definition and for its kind", async (_, first, second) => {
    const found = second === TYPED ? [wrong("4", "boolean", "number")] : [];
    for (const target of ["override hero.bob", "override hero"]) expect(await reports(STATS + stats(target, ...first) + stats(target, ...second) + SCENE)).toEqual(found);
  });

  test("a value of another definition is held to the property's own type too", async () => {
    const kind = STATS + stats("override hero", "...", ...DECLARED) + stats("override hero", "...: boolean");
    expect(await reports(kind + stats("define hero.ann", "strength = 7") + SCENE)).toEqual([]);
    expect(await reports(kind + stats("define hero.ann", 'strength = "weak"') + SCENE)).toEqual([wrong('"weak"', "number", "string")]);
  });

  test("`...: Type` holds for what is declared with it or after it, and a plain `...` in between does not end it", async () => {
    const typed = stats("override hero.bob", "...: boolean");
    const later = stats("override hero.bob", "...", ...DECLARED);
    expect(await reports(STATS + typed + later + SCENE)).toEqual([wrong("3", "boolean", "number")]);
    expect(await reports(STATS + typed + stats("override hero.bob", "...", "declare ready = true") + SCENE)).toEqual([]);
    expect(await reports(STATS + stats("override hero.bob", "...: number", ...DECLARED) + stats("override hero.bob", "...", "strength = 5") + SCENE)).toEqual([]);
  });

  test("in three blocks", async () => {
    const [first, plain, typed] = [DECLARED, ["..."], TYPED].map((body) => stats("override hero.bob", ...body)) as [string, string, string];
    expect(await reports(STATS + first + plain + typed + SCENE)).toEqual([wrong("4", "boolean", "number")]);
    expect(await reports(STATS + plain + first + typed + SCENE)).toEqual([wrong("4", "boolean", "number")]);
    expect(await reports(STATS + first + typed + plain + SCENE)).toEqual([wrong("4", "boolean", "number")]);
  });

  test("a property of the kind's that has no type takes any value under the block's own `...: Type`", async () => {
    const loose = lines("define hero {", "  stats {", "    ...", "    label = nil", "    greet = function(a: number)", "      return a", "    end", "  }", "}");
    const greet = ["greet = function(a: number)", "  return a", "end"];
    expect(await reports(loose + stats("define hero.bob", "...: boolean", "label = 5") + SCENE)).toEqual([]);
    expect(await reports(loose + stats("define hero.bob", "...: (string) -> string", ...greet) + SCENE)).toEqual([]);
    expect(await reports(loose + stats("define hero.bob", "...: boolean", "other = 5") + SCENE)).toEqual([wrong("5", "boolean", "number")]);
  });

  test("a store's string for a whole block is one mistake, in the words of a written string", async () => {
    const stores = lines('store word = "long"', "store amount = 5");
    const timing = (value: string) => kind + lines("define hero.bob {", `  timing = ${value}`, "}") + SCENE;
    for (const [value, found] of [["word", "string"], ["amount", "number"]] as const) {
      expect(await reports(stores + timing(value))).toEqual([wrong(value, "hero.timing", found)]);
      expect(await reports(timing(value), { [OTHER]: stores })).toEqual([wrong(value, "hero.timing", found)]);
    }
    expect(await reports(timing('"long"'))).toEqual([wrong('"long"', "hero.timing", "string")]);
  });
});

describe("a store of another file is a definition's value at every level (I-412)", { timeout: LIMIT }, () => {
  const stores = lines('store word = "long"', "store amount = 5", "store text = @`Blade`", "store yes = true", "store later = nil");
  const kind = lines("define item {", '  name = "x"', "  size = 1", '  tags = { "a" }', "  points = { 1 }", "  label {", '    text = "x"', "    width = 1", "  }", "  extra {", "    ...: number", "  }", "}");
  const item = (...body: string[]) => kind + lines("define item.a {", ...body.map((line) => `  ${line}`), "}") + SCENE;
  const MISTAKES: [string, string[], string[]][] = [
    ["a property", ["name = amount", "size = text"], [wrong("amount", "string", "number"), wrong("text", "number", "StoryText")]],
    ["a list", ["tags = { text, word, amount }", "points = { text, yes, amount }"], [wrong("amount", "string", "number"), wrong("text", "number", "StoryText"), wrong("yes", "number", "boolean")]],
    ["a block", ["label {", "  text = amount", "  width = text", "}"], [wrong("amount", "string", "number"), wrong("text", "number", "StoryText")]],
    ["an open block", ["extra {", "  more = word", "  less = amount", "}"], [wrong("word", "number", "string")]],
    ["a block with a written type", ["label: { text: string, width: number } = { text = word, width = word }"], [wrong("word", "number", "string")]],
  ];

  test.each(MISTAKES)("in %s", async (_, body, expected) => {
    expect(await reports(item(...body), { [OTHER]: stores })).toEqual(expected);
  });

  test("in a table under `...: Type`, whichever definition writes the mark", async () => {
    const word = { [OTHER]: stores };
    const agility = ["agility {", "  power = word", "}"];
    const block = (...body: string[]) => ["  stats {", ...body.map((line) => `    ${line}`), "  }"];
    const mark = "...: { power: number }";
    const expected = [wrong("word", "number", "string")];
    expect(await reports(lines("define hero {", ...block(mark), "}", "define hero.a {", ...block(...agility), "}") + SCENE, word)).toEqual(expected);
    expect(await reports(lines("define hero {", ...block(mark), "}", "define hero.a {", ...block(mark, ...agility), "}") + SCENE, word)).toEqual(expected);
    expect(await reports(lines("define hero {", ...block(mark, ...agility), "}") + SCENE, word)).toEqual(expected);
    expect(await reports(lines("define hero {", ...block("...: { { power: number } }", "agility = { { power = word } }"), "}") + SCENE, word)).toEqual(expected);
  });

  test("but not a number that the store computes, whose type is not known", async () => {
    const text = lines("define cow {", "  weight = 1", '  name = ""', "}", "define cow.a {", "  weight = computed", "  name = computed", "}") + SCENE;
    expect(await reports(text, { [OTHER]: lines("store computed = 1 + 2") })).toEqual([]);
  });

  test("with a value that fits, and with one that has no type yet", async () => {
    const fitting = item("name = text", "size = later", "tags = { text, word }", "label {", "  text = text", "  width = amount", "}");
    expect(await reports(fitting, { [OTHER]: stores })).toEqual([]);
  });

  test("an edit of the store is seen where it is used", async () => {
    const { edit, step } = livingSession({ [MAIN]: item("label {", "  width = amount", "}"), [OTHER]: stores });
    expect((await step()).found).toEqual([]);
    edit(OTHER, "amount = 5", 'amount = "x"');
    expect((await step()).found).toEqual([wrong("amount", "number", "string")]);
  });
});

describe("edits in a scene and of its `end` (I-412)", { timeout: LIMIT }, () => {
  test("give the warnings of a new session after each step", async () => {
    const text = ITEM + lines("define item.axe {", '  sharpness = "dull"', "}", "scene start", "  & local n = 1", '  Sharp {math.abs("a")} {n}.', "  Last line.", "end", "scene other", '  Also {math.abs("b")} {item.axe.nmae}.', "end");
    const session = livingSession({ [MAIN]: text });
    const step = async (from?: string, to = "") => {
      if (from !== undefined) session.edit(MAIN, from, to);
      return (await session.step()).found;
    };
    const called = (value: string) => `${value}: the function 'math.abs' expects to get a number as its 1st argument, but is being given a string`;
    const first = await step();
    expect(first).toEqual([called('"a"'), called('"b"'), `nmae: ${coded("undeclared-key-with-match", { property: "nmae", table: "axe", match: "name" })}`, wrong('"dull"', "number", "string")]);
    expect(await step("Last line.", "Last lines.")).toEqual(first);
    expect(await step("{n}", '{math.abs("c")}')).toContain(called('"c"'));
    expect(await step('{math.abs("c")}', "{n}")).toEqual(first);
    await step("Last lines.\nend\n", "Last lines.\n");
    await step("{n}", "{n}!");
    await step('"dull"', '"blunt"');
    await step('"blunt"', '"dull"');
    expect(await step("Last lines.\n", "Last lines.\nend\n")).toEqual(first);
  });
});

describe("a table where the type takes none (I-412)", { timeout: LIMIT }, () => {
  const kind = lines('type Mood = "calm" | "angry"', "type Timing = { duration: number, delay: number? }", "type Either = Mood | Timing", "define hero {", '  mood: Mood = "calm"', '  either: Either = "calm"', '  tags = { "old" }', "  none = {}", "}");
  const hero = (...body: string[]) => reports(kind + lines("define hero.bob {", ...body.map((line) => `  ${line}`), "}") + SCENE);
  const mood = "Expected this to be '\"angry\" | \"calm\"', but got '{  }'";

  test("a type's name is read for what it means", async () => {
    expect(await hero("mood = { x = 1 }")).toEqual(["{ x = 1 }: Expected this to be"]);
    expect(await hero("mood = {}")).toEqual([`{}: ${mood}`]);
    expect(await hero('mood = "angry"')).toEqual([]);
  });

  test("a table for a type that may be one, or that names a kind, is no mismatch, and neither is a field left out", async () => {
    expect(await hero("either = { duration = 1 }")).toEqual([]);
    expect(await hero("either = { delay = 1 }")).toEqual([]);
    expect(await hero("either = {}")).toEqual([]);
    const filtered = (value: string) => reports(lines("define filteredimage.a {", `  image = ${value}`, "}") + SCENE);
    expect(await filtered('{ src = "a.png" }')).toEqual([]);
    expect(await filtered("{ x = 1 }")).toEqual([
      `x: ${unknownPropertyInTable("x", "image | layeredimage | filteredimage", "image { declare x = … }")}`,
    ]);
  });

  test("a list of plain values takes no table of names", async () => {
    expect(await hero("tags = { x = 1 }")).toEqual([wrong("{ x = 1 }", "{string}", "{ x: number }")]);
    expect(await hero('tags = { x = "new" }')).toEqual([wrong('{ x = "new" }', "{string}", "{ x: string }")]);
    expect(await hero("tags = {}")).toEqual([]);
    expect(await hero('tags = { "new" }')).toEqual([]);
    expect(await hero("none = {}")).toEqual([]);
  });
});

describe("a definition inside a function (I-412)", { timeout: LIMIT }, () => {
  const kind = lines("type Same = string", "define item {", "  sharpness = 1", "  stats {", "    ...: number", "  }", "}");
  const made = (types: string[], ...body: string[]) =>
    reports(kind + lines("function make(x: number)", "  local y: number = 2", ...types.map((type) => `  ${type}`), "  define item.sword {", ...body.map((line) => `    ${line}`), "  }", "  return item.sword", "end") + inScene("& print(make(1))"), { [OTHER]: lines('store x = "hello"', 'store y = "hello"') });

  test("a type of the function's, on a property or on `...`", async () => {
    const num = ["type Num = number"];
    expect(await made(num, "sharpness: Num = 2")).toEqual([]);
    expect(await made(num, 'sharpness: Num = "bad"')).toEqual([wrong('"bad"', "number", "string")]);
    expect(await made(num, "stats {", "  ...: Num", "  agility = 5", "}")).toEqual([]);
    expect(await made(num, "stats {", "  ...: Num", '  agility = "bad"', "}")).toEqual([wrong('"bad"', "number", "string")]);
  });

  test("a type of the function's with the name of a type of the file", async () => {
    expect(await made(["type Same = number"], "sharpness: Same = 3")).toEqual([]);
    expect(await made([], "sharpness: Same = 3")).toEqual([wrong("3", "string", "number"), wrong("Same", "number", "string")]);
  });

  test("a parameter, a local and a type argument are the function's, whatever the file calls so", async () => {
    const own = async (header: string, type: string, value: string) =>
      reports(lines('store x = "hello"', 'store y = "hello"', "type T = string") + kind + lines(header, "  local y = 2", "  define item.sword {", `    sharpness: ${type} = ${value}`, "  }", "  return item.sword", "end") + SCENE);
    for (const type of ["typeof(x)", "typeof(y)"]) expect(await own("function make(x: number)", type, "2")).toEqual([]);
    expect(await own("function make<T>(x: T)", "T", "2")).not.toContain(wrong("T", "number", "string"));
    expect(await own("function make(x: number)", "string", '"bad"')).toEqual([wrong("string", "number", "string")]);
  });

  test("a type function names only itself", async () => {
    const id = ["type function Id(t: type)", '  if t:is("string") then', "    return t", "  end", "  return t", "end"];
    expect(await made(id, 'sharpness: string = "bad"')).toEqual([wrong("string", "number", "string")]);
  });

  test("a parameter and a local with the name of another file's store", async () => {
    expect(await made([], "sharpness: number = x")).toEqual([]);
    expect(await made([], "sharpness: number = y")).toEqual([]);
    expect(await made([], "stats {", "  ...: number", "  a = x", "  b = y", "}")).toEqual([]);
  });
});

describe("a list that an override declares (I-412)", { timeout: LIMIT }, () => {
  test("gives its items' properties their types", async () => {
    const declares = ITEM + lines("override item.sword {", "  declare steps = { { x = 1 }, { x = true, y = 1 } }", "  declare turns = { { x = 1 } }", "}");
    const steps = declares + lines("override item.sword {", '  steps = { { x = "bad" }, { x = false } }', '  turns = { { x = "bad" }, { x = 2 } }', "}") + SCENE;
    expect(await reports(steps)).toEqual([wrong('"bad"', "boolean | number", "string"), wrong('"bad"', "number", "string")]);
  });
});

describe("a type of words is held to the words it means (I-412)", { timeout: LIMIT }, () => {
  test("an escape in a word is not the text it is written with", async () => {
    const text = (value: string) => lines("define hero {", '  mark: "a\\nb" = "a\\nb"', "}", "define hero.bob {", `  mark = ${value}`, "}") + SCENE;
    expect(await reports(text('"a\\\\nb"'))).toEqual([`"a\\\\nb": Expected this to be '"a\\nb"', but got '"a\\\\nb"'`]);
    expect(await reports(text('"a\\nb"'))).toEqual([]);
    expect(await reports(text("{ 1 }"))).toHaveLength(1);
  });
});

describe("a type that one definition's settings give is its own (I-412)", { timeout: LIMIT }, () => {
  test("the settings for one name do not type another", async () => {
    const text = STRICT + lines("define custom {}", "define custom.alpha { x = 1 }", 'define custom.beta { x = "a" }') + inScene('& custom.alpha.x = "str"', '& custom.beta.x = "str"');
    const compiler = new SparkdownCompiler();
    compiler.configure({
      useBuiltinsPrelude: true,
      definitions: { optionals: { custom: { "$optional:alpha": { x: 1 }, "$optional:beta": { x: "hello" } } } },
      files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
    } as never);
    const { program } = await compileTyped(compiler, MAIN);
    expect(withoutUnused(program.diagnostics?.[MAIN]).map((diagnostic) => shown(text, diagnostic))).toEqual([wrong('"str"', "number?", "string")]);
  });
});

describe("an edit of a kind's type is seen in a value that stays as it is (I-412)", { timeout: LIMIT }, () => {
  test.each([
    ["words", 'mood = flag and "calm" or "angry"', 'mood: string = "calm"', 'mood: "calm" | "angry" = "calm"', 'mood: "calm" | "sad" = "calm"'],
    ["words and a number", 'mood = flag and "calm" or 1', 'mood: string = "calm"', 'mood: "calm" | number = "calm"', "mood = 1"],
    ["a nil", "size = flag and 1 or nil", "size = 1", "size: number = 1", 'size = "a"'],
    ["a text", "mood = `calm {flag}`", 'mood = "calm"', 'mood: string = "calm"', "mood = 1"],
    ["a store", "size = amount", "size = 1", 'size: string = "a"', "size: number? = nil"],
    ["a table with names", "tags = { x = 1 }", "tags = 1", 'tags = { "old" }', "tags: { x: string } = {}"],
    ["a table in a table", "tags = { x = { y = 1 } }", 'tags = "a"', 'tags = { "old" }', "tags: { x: { y: string } } = {}"],
    ["a list", 'tags = { "a", 2 }', "tags = 1", 'tags = { "old" }', "tags: { number } = {}"],
    ["a list of tables", "tags = { { x = 1 } }", "tags = 1", 'tags = { "old" }', 'tags = { { x = "a" } }'],
    ["one value for a block", 'tags = "a"', "tags { x = 1 }", 'tags = { "old" }', "tags = 1"],
    ["a function", "size = function() return 1 end", "size = 1", "size: () -> string = function() return \"a\" end", "size: () -> number = function() return 1 end"],
  ])("%s", async (_, value, ...kinds) => {
    const [first, ...others] = [...kinds, kinds[0]!, kinds[2]!, kinds[1]!];
    const kind = lines('store amount = "x"', "define hero {", "  stats {", `    ${first}`, "  }", "}");
    const { edit, step } = livingSession({ [MAIN]: STRICT + lines("store flag = true", "define hero.bob {", "  stats {", `    ${value}`, "  }", "}") + SCENE, [OTHER]: kind });
    const found = [(await step()).found];
    let before = first!;
    for (const after of others) {
      edit(OTHER, `    ${before}\n`, `    ${after}\n`);
      before = after;
      found.push((await step()).found);
    }
    expect(new Set(found.map((messages) => messages.join("\n"))).size).toBeGreaterThan(1);
    expect(found.slice(3)).toEqual([found[0], found[2], found[1]]);
  });
});

describe("a property that the kind has under a definition's `...: Type` (I-412)", { timeout: LIMIT }, () => {
  const kind = lines("define hero {", "  stats {", "    ...", "    bag { ... }", "    steps = { { label = nil } }", "    deep {", "      inner { ... }", "    }", "  }", "}");
  const under = (type: string, ...body: string[]) => reports(kind + lines("define hero.bob {", "  stats {", `    ...: ${type}`, ...body.map((line) => `    ${line}`), "  }", "}") + SCENE);

  test("keeps everything inside it from that type", async () => {
    expect(await under("{ count: string }", "bag { count = 2 }", "deep {", "  inner { count = 2 }", "}")).toEqual([]);
    expect(await under("{ { label: boolean } }", "steps = { { label = 5 } }")).toEqual([]);
  });

  test("but not from the `...: Type` of a block inside it, and not a name of the definition's own", async () => {
    expect(await under("number", "deep {", "  inner {", "    ...: string", "    count = 2", "  }", "}")).toEqual([wrong("2", "string", "number")]);
    expect(await under("{ count: string }", "mine { count = 2 }")).toEqual([wrong("2", "string", "number")]);
  });
});

describe("an `and` or an `or` that gives a function (I-412)", { timeout: LIMIT }, () => {
  const bob = (kind: string, value: string) => reports(lines("store flag = true", "define hero {", "  stats {", `    power${kind}`, "  }", "}", "define hero.bob {", "  stats {", `    power = ${value}`, "  }", "}") + SCENE);

  test("is not compared with the kind's type, and one alone is", async () => {
    const made = "function() return 1 end";
    expect(await bob(" = 3", `flag and ${made} or function() return 2 end`)).toEqual([]);
    expect(await bob(" = 3", made)).toEqual([wrong(made, "number", "(...any) -> number")]);
    expect(await bob(": (number) -> number = function(n) return n end", "flag and function(n) return n end or function(n) return n + 1 end")).toEqual([]);
  });
});
