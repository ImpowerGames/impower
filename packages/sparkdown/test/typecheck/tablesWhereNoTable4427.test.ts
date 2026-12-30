import { describe, expect, test } from "vitest";
import { inScene, livingSession, newSessionReports, reports, SCENE, STRICT, wrong } from "./typeReports";
import { extended, lines, MAIN, OTHER } from "./undeclaredPropertyReports";

const LIMIT = 60_000;
const TYPES = lines(
  'type Mood = "calm" | "angry"',
  "type Home = { town: string, zip: number? }",
  "type Name = string",
  "type Bio = StoryText",
  "type Greeting = (string) -> string",
);

const holding = (declared: string, given: string) => TYPES + lines("define hero {", `  ${declared}`, "}", "define hero.bob {", `  ${given}`, "}") + SCENE;

const inBothModes = async (text: string, files: Record<string, string> = {}): Promise<string[]> => {
  const found = await reports(text, files);
  expect(await reports(STRICT + text, files)).toEqual(found);
  return found;
};

const startOf = (message: string): string => message.split(" '")[0]!;

const inside = (type: string, value: string, given: string) => holding(`profile: { at: ${type} } = { at = ${value} }`, `profile { at = ${given} }`);

describe("a table given where a written type takes none (I-4427)", { timeout: LIMIT }, () => {
  test.each([
    ["text", "string", '"a"', "string"],
    ["the name of a text", "Name", '"a"', "string"],
    ["a number that may be left out", "number?", "1", "number?"],
    ["a boolean", "boolean", "true", "boolean"],
    ["`true`", "true", "true", "true"],
    ["story text", "Bio", "@`a`", "StoryText"],
    ["a function", "() -> ()", "function() end", "() -> ()"],
    ["a function that may be left out", "(() -> ())?", "nil", "(() -> ())?"],
  ])("%s inside a block", async (_, type, value, shown) => {
    expect((await inBothModes(inside(type, value, "{ x = 1 }"))).map(startOf)).toEqual([startOf(wrong("{ x = 1 }", shown, "{ x: number }"))]);
    expect(await inBothModes(inside(type, value, "{}"))).toEqual([wrong("{}", shown, "{  }")]);
    expect(await inBothModes(inside(type, value, "{ 1 }"))).toEqual([wrong("{ 1 }", shown, "{number}")]);
  });

  test("words, in a block and in a table", async () => {
    const words = wrong("{}", '"angry" | "calm"', "{  }");
    const kind = 'profile: { mood: Mood } = { mood = "calm" }';
    expect(await inBothModes(holding(kind, "profile { mood = {} }"))).toEqual([words]);
    expect(await inBothModes(holding(kind, "profile = { mood = {} }"))).toEqual([words]);
  });

  test("a function and story text that the property itself has", async () => {
    const greets = "greet: (string) -> string = function(s) return s end";
    expect((await inBothModes(holding(greets, "greet = { x = 1 }"))).map(startOf)).toEqual([startOf(wrong("{ x = 1 }", "(string) -> string", "{ x: number }"))]);
    expect(await inBothModes(holding(greets.replace("(string) -> string", "Greeting"), "greet = {}"))).toEqual([wrong("{}", "(string) -> string", "{  }")]);
    expect(await inBothModes(holding(greets, "greet = { 1 }"))).toEqual([wrong("{ 1 }", "(string) -> string", "{number}")]);
    expect(await inBothModes(holding("bio: Bio = @`hi`", "bio = {}"))).toEqual([wrong("{}", "StoryText", "{  }")]);
    expect(await inBothModes(holding("bio: Bio = @`hi`", "bio = { 1 }"))).toEqual([wrong("{ 1 }", "StoryText", "{number}")]);
  });

  test("a property under `...` and an entry of a map", async () => {
    const given = "stats { a { town = { x = 1 } } }";
    const town = [wrong("{ x = 1 }", "string", "{ x: number }")];
    expect(await inBothModes(holding("stats { ...: Home }", given))).toEqual(town);
    expect(await inBothModes(holding('stats: { [string]: Home } = { b = { town = "a" } }', given))).toEqual(town);
    expect(await inBothModes(holding('stats: { [string]: Name } = { b = "a" }', "stats { a = { x = 1 } }"))).toEqual(town);
    expect(await inBothModes(holding('stats: { [string]: Home } = { b = { town = "a" } }', "stats { a = { 1 } }"))).toEqual([wrong("{ 1 }", "Home", "{number}")]);
  });

  test("deeper, in an `override`, a `replace`, what `new` is given and a definition in a function", async () => {
    const kind = TYPES + lines("define hero {", '  profile: { home: Home } = { home = { town = "a" } }', "}", "define hero.bob {}");
    const town = [wrong("{ x = 1 }", "string", "{ x: number }")];
    const given = "  profile { home { town = { x = 1 } } }";
    for (const header of ["define hero.kim", "override hero.bob", "replace hero.bob", "override hero"]) expect(await inBothModes(kind + lines(`${header} {`, given, "}") + SCENE)).toEqual(town);
    expect(await inBothModes(kind + lines("function make()", "  define hero.kim {", `  ${given}`, "  }", "end") + SCENE)).toEqual(town);
    expect(await inBothModes(kind + inScene("& print(new hero({ profile = { home = { town = { x = 1 } } } }))"))).toEqual(town);
  });

  test("one mistake has one message, whatever the table holds", async () => {
    for (const type of ["string", "Name"]) {
      expect(await inBothModes(inside(type, '"a"', "{ len = 1 }"))).toEqual([wrong("{ len = 1 }", "string", "{ len: number }")]);
      expect(await inBothModes(holding(`name: ${type} = "a"`, "name = { len = 1 }"))).toEqual([wrong("{ len = 1 }", "string", "{ len: number }")]);
    }
    const inItem = (type: string, value: string, given: string) => holding(`tags: { ${type} } = { ${value} }`, `tags = { ${given} }`);
    const item = [wrong("{ len = 1 }", "string", "{ len: any }")];
    expect(await inBothModes(inItem("string", '"a"', "{ len = 1 }"))).toEqual(item);
    expect(await inBothModes(inItem("{ name: string }", '{ name = "a" }', "{ name = { len = 1 } }"))).toEqual(item);
    const lacking = await inBothModes(inItem("{ name: string, size: number }", '{ name = "a", size = 1 }', "{ name = 1 }"));
    expect(lacking).toHaveLength(2);
    expect(lacking[1]).toEqual(wrong("1", "string", "number"));
    const two = holding('profile: { name: string, size: number } = { name = "a", size = 1 }', 'profile { name = { len = 1 }, size = "bad" }');
    expect(await inBothModes(two)).toEqual([wrong("{ len = 1 }", "string", "{ len: number }"), wrong('"bad"', "number", "string")]);
  });
});

describe("a table that may be right is not reported (I-4427)", { timeout: LIMIT }, () => {
  test.each([
    ["a field that is left out", 'profile: { home: Home } = { home = { town = "a" } }', "profile { home = { zip = 1 } }"],
    ["an empty table", 'profile: { home: Home } = { home = { town = "a" } }', "profile { home = {} }"],
    ["words or a table", 'profile: { at: Mood | Home } = { at = "calm" }', "profile { at = { zip = 1 } }"],
    ["a function or a table", "at: (() -> ()) | Home = function() end", "at = { zip = 1 }"],
    ["a function or a list", "at: (() -> ()) | { number } = function() end", "at = { 1 }"],
    ["a table in one of two tables", 'profile: { at: Mood } | { at: Home } = { at = "calm" }', "profile { at = { zip = 1 } }"],
    ["an entry of a map in place of a field", 'profile: { at: Mood } | { [string]: Home } = { at = "calm" }', "profile { at = { zip = 1 } }"],
    ["any value", "profile: { at: any } = { at = 1 }", "profile { at = { x = 1 } }"],
    ["an unknown value", "profile: { at: unknown } = { at = 1 }", "profile { at = { x = 1 } }"],
    ["a definition", "profile: { at: hero? } = {}", "profile { at = { profile = {} } }"],
    ["a list in a map", "stats: { [string]: { number } } = { a = { 1 } }", "stats { b = { 2 } }"],
    ["an empty list", 'tags: { string } = { "old" }', "tags = {}"],
    ["items and names in a list without a written type", 'tags = { "old" }', 'tags = { "ok", x = 1 }'],
  ])("%s", async (_, declared, given) => {
    expect(await inBothModes(holding(declared, given))).toEqual([]);
  });

  test.each([
    ["a line break", String.raw`a\nb`, false],
    ["a NUL", String.raw`a\0b`, false],
    ["a carriage return", String.raw`a\rb`, true],
    ["a quote", String.raw`a\"b`, true],
    ["a backslash", String.raw`a\\b`, true],
    ["a letter outside ASCII", "é日😀", true],
    ["nothing", "", true],
  ])("a name with %s in it leaves the other types checked", async (_, name, isChecked) => {
    const points = "points: { [string]: { x: number } } = { a = { x = 1 } }";
    const bad = wrong('"bad"', "number", "string");
    expect(await inBothModes(holding(points, `points { ["${name}"] = { 1 }, e { x = "bad" } }`))).toEqual([isChecked ? wrong("{ 1 }", "{ x: number }", "{number}") : expect.stringMatching(/^1: /), bad]);
    expect(await inBothModes(holding(points, `points { ["${name}"] { x = { 1 } }, e { x = "bad" } }`))).toEqual([...(isChecked ? [wrong("{ 1 }", "number", "{number}")] : []), bad]);
  });
});

describe("a name without letters (I-4427)", { timeout: LIMIT }, () => {
  test("is a name of its own, not the table around it", async () => {
    expect(await inBothModes(holding("points: { [string]: { number }, req: { number } } = { req = { 1 } }", 'points { [""] = { 1 } }'))).toEqual([]);
    expect(await inBothModes(holding('stats: { [string]: { [string]: string } } = { b = { c = "a" } }', 'stats { [""] { [""] = { x = 1 }, d = "a" } }'))).toEqual([wrong("{ x = 1 }", "string", "{ x: number }")]);
    expect(await inBothModes(holding('block { [""]: { at: string } = { at = "a" } }', 'block { [""] { at = { x = 1 } } }'))).toEqual([wrong("{ x = 1 }", "string", "{ x: number }")]);
  });
});

describe("a name in a list with a written type (I-4427)", { timeout: LIMIT }, () => {
  test.each([
    ["names alone", "tags: { string }", '{ "old" }', "tags = { x = 1 }"],
    ["names alone, for numbers", "tags: { number }", "{ 1 }", "tags = { x = 1 }"],
    ["items and names", "tags: { string }", '{ "old" }', 'tags = { "ok", x = 1 }'],
  ])("%s", async (_, declared, value, given) => {
    const declares = "To add it on purpose, write it in a block instead of a table: `tags { declare x = … }`.";
    expect(await inBothModes(holding(`${declared} = ${value}`, given))).toEqual([`${extended("x", "hero `bob`").replace(" CannotExtendTable", "")}. ${declares}`]);
  });
});

describe("an edit of the type or of the table (I-4427)", { timeout: LIMIT }, () => {
  test("is seen in the other file", async () => {
    const kind = lines("type At = string", "define hero {", "  profile: { at: At } = {}", "}");
    const { edit, step } = livingSession({ [MAIN]: lines("define hero.bob {", "  profile { at = { x = 1 } }", "}") + SCENE, [OTHER]: kind });
    const isText = [wrong("{ x = 1 }", "string", "{ x: number }")];
    expect((await step()).found).toEqual(isText);
    edit(OTHER, "type At = string", "type At = { x: number }");
    expect((await step()).found).toEqual([]);
    edit(OTHER, "type At = { x: number }", "type At = () -> ()");
    expect((await step()).found).toEqual([wrong("{ x = 1 }", "() -> ()", "{ x: number }")]);
    edit(OTHER, "type At = () -> ()", "type At = string");
    expect((await step()).found).toEqual(isText);
    edit(MAIN, "{ x = 1 }", '"a"');
    expect((await step()).found).toEqual([]);
    edit(MAIN, '"a"', "{ len = 1 }");
    expect((await step()).found).toEqual([wrong("{ len = 1 }", "string", "{ len: number }")]);
    edit(OTHER, "at: At", "at: Mood | At");
    expect((await step()).found).toEqual((await newSessionReports({ [MAIN]: lines("define hero.bob {", "  profile { at = { len = 1 } }", "}") + SCENE, [OTHER]: kind.replace("at: At", "at: Mood | At") }))[MAIN]);
  });
});
