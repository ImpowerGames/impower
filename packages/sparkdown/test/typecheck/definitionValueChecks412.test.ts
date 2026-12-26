import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { compileTyped, newTypeChecks } from "./compiledTypes";
import { inScene, ITEM, reports, SCENE, shown, STRICT, withoutUnused, wrong } from "./typeReports";
import { compilerOf, edit, lines, MAIN, OTHER, textOf } from "./undeclaredPropertyReports";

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
    expect((await reports(text)).filter((report) => report.startsWith('"fast"'))).toEqual(['"fast": `duration` takes a time in seconds or `ms`/`s` (e.g. `duration = 0.5`).']);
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

  test("with a value that fits, and with one that has no type yet", async () => {
    const fitting = item("name = text", "size = later", "tags = { text, word }", "label {", "  text = text", "  width = amount", "}");
    expect(await reports(fitting, { [OTHER]: stores })).toEqual([]);
  });

  test("an edit of the store is seen where it is used", async () => {
    const compiler = compilerOf({ [MAIN]: item("label {", "  width = amount", "}"), [OTHER]: stores });
    const checks = newTypeChecks();
    const found = async () => withoutUnused((await compileTyped(compiler, MAIN, checks)).program.diagnostics?.[MAIN]).map((diagnostic) => shown(textOf(compiler, MAIN), diagnostic));
    expect(await found()).toEqual([]);
    edit(compiler, OTHER, "amount = 5", 'amount = "x"');
    expect(await found()).toEqual([wrong("amount", "number", "string")]);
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
