import { describe, expect, test } from "vitest";
import { compileTyped } from "./compiledTypes";
import { inScene, livingSession, reports, SCENE, STRICT, withoutUnused, written } from "./typeReports";
import { compilerOf, lines, MAIN, OTHER } from "./undeclaredPropertyReports";

const LIMIT = 240_000;
const MAP = "{ [string]: color }";
const TYPES = lines('type Mood = "calm" | "angry"', "type Colors = { [string]: color }", "type Bag<T> = { [string]: T }", "type Home = { town: string, zip: number? }");

const kindOf = (type: string, value = "{}") => TYPES + lines("define atlas {", `  map: ${type} = ${value}`, "}");
const defining = (type: string, entries: string) => kindOf(type) + lines("define atlas.town {", `  map = { ${entries} }`, "}") + SCENE;
const making = (type: string, entries: string) => kindOf(type) + inScene(`& local made = new atlas({ map = { ${entries} } })`);
const declaring = (type: string, entries: string) => TYPES + inScene(`& local map: ${type} = { ${entries} }`);

const placesIn = async (text: string, files: Record<string, string> = {}): Promise<string[]> => {
  const { program } = await compileTyped(compilerOf({ [MAIN]: text, ...files }), MAIN);
  return withoutUnused(program.diagnostics?.[MAIN]).map((diagnostic) => `${written(text, diagnostic)} ${diagnostic.code}`);
};

const inBothModes = async (text: string, files: Record<string, string> = {}): Promise<string[]> => {
  const found = await placesIn(text, files);
  expect(await placesIn(STRICT + text, files)).toEqual(found);
  return found;
};

const item = (text: string) => `${text} UnexpectedArrayLikeTableItem`;
const mismatch = (text: string) => `${text} TypeMismatch`;

describe("a key that a map does not take (I-4905)", { timeout: LIMIT }, () => {
  test.each([
    ["an item", MAP, "color.red"],
    ["several items", MAP, "color.red, a = color.blue, color.green"],
    ["a number", MAP, "[1] = color.red"],
    ["zero", MAP, "[0] = color.red"],
    ["a negative number", MAP, "[-1] = color.red"],
    ["a sum", MAP, "[1 + 1] = color.red"],
    ["a number with a wrong value", MAP, "[1] = 3"],
    ["an alias", "Colors", "color.red, [4] = color.red"],
    ["a generic alias", "Bag<color>", "color.red, [4] = color.red"],
    ["a map that may be left out", `${MAP}?`, "color.red, [4] = color.red"],
    ["a wrong value under a number, where the map may be left out", `${MAP}?`, "[1] = 3"],
    ["a wrong value under a number, for words as keys that may be left out", "{ [Mood]: color }?", "[1] = 3"],
    ["a text for a table under a number, where the map may be left out", "{ [string]: { town: string? } }?", '[1] = "hi"'],
    ["a wrong value under a number, beside text", `${MAP} | string`, "[1] = 3"],
    ["a map of words that may be left out", "{ [Mood]: color }?", "color.red, [4] = color.red"],
    ["a map of words beside text", "{ [Mood]: color } | string", "color.red, [4] = color.red"],
    ["a map beside text", `${MAP} | string`, "color.red, [4] = color.red"],
    ["words as keys", "{ [Mood]: color }", "color.red, [4] = color.red"],
    ["booleans as keys", "{ [boolean]: color }", "color.red, [4] = color.red"],
    ["a name that is none of the words", "{ [Mood]: color }", "calm = color.red, loud = color.red"],
    ["a name in brackets", "{ [Mood]: color }", '["calm"] = color.red, ["loud"] = color.red'],
    ["a name with a wrong value", "{ [Mood]: color }", "loud = 3, calm = 4"],
    ["a name where the keys are booleans", "{ [boolean]: color }", 'loud = color.red, ["calm"] = 3'],
    ["a name where the keys are words or numbers", "{ [Mood | number]: color }", "loud = color.red, [4] = color.red, calm = color.red"],
    ["a text for a table under a name that is no key", "{ [Mood]: { town: string? } }", 'calm = "hi", loud = "hi"'],
    ["a text for a table in a map in a map", "{ [Mood]: { [Mood]: { town: string? } } }", 'calm = { loud = "hi" }, loud = { calm = "hi" }'],
    ["a table under a name that is no key", "{ [Mood]: { town: string } }", "loud = { town = 3 }"],
    ["a list under a name that is no key", "{ [Mood]: { color } }", "loud = { color.red, 3 }"],
    ["text for a list under a name that is no key", "{ [Mood]: { color } }", 'loud = "hi"'],
    ["a name in a map that may be left out, in a map", "{ [Mood]: { [Mood]: color }? }", "calm = { loud = color.red }, loud = { loud = color.red, calm = color.red }"],
    ["a name in a map that may be left out, in a map in a list", "{ { [Mood]: { [Mood]: color }? } }", "{ calm = { loud = color.red } }"],
    ["a name in a map in a map", "{ [Mood]: { [Mood]: color } }", "calm = { loud = color.red }, loud = { bad = 3 }"],
    ["a map in a map", "{ [string]: Colors }", "a = { color.red }, [2] = { [3] = color.red }"],
    ["a map in a list", "{ Colors }", "{ color.red }, { [3] = color.red }"],
    ["a map with a name of its own", "{ [string]: color, main: color? }", "color.red, [4] = color.red"],
  ])("%s is reported as in a local in `strict`", async (_, type, entries) => {
    const local = await reports(STRICT + declaring(type, entries));
    expect(local.length).toBeGreaterThan(0);
    for (const text of [defining(type, entries), making(type, entries)]) {
      expect((await reports(text)).sort()).toEqual([...local].sort());
      expect((await reports(STRICT + text)).sort()).toEqual([...local].sort());
    }
  });

  test("a local without `strict` has no report", async () => {
    expect(await reports(declaring(MAP, "color.red, [4] = color.red"))).toEqual([]);
  });

  test("an item with a wrong value has one report, and a number and its value have one each", async () => {
    for (const make of [defining, making]) {
      expect(await inBothModes(make(MAP, "3"))).toEqual([item("3")]);
      expect(await inBothModes(make("{ [string]: Mood }", '"loud"'))).toEqual([item('"loud"')]);
      expect(await inBothModes(make(MAP, "[1] = 3"))).toEqual([mismatch("1"), mismatch("3")]);
      expect(await inBothModes(make("{ [string]: Colors }", "{ a = 3 }"))).toEqual([item("{ a = 3 }"), mismatch("3")]);
      expect(await inBothModes(make(MAP, "3, b = 4, [5] = color.red"))).toEqual([item("3"), mismatch("4"), mismatch("5")]);
    }
    expect(await inBothModes(TYPES + lines("define atlas {", `  map: ${MAP} = { 3 }`, "}") + SCENE)).toEqual([item("3")]);
  });

  test("in a table that lacks a name, the item has no report of its own", async () => {
    const kind = kindOf("{ [string]: color, main: color }", "{ main = color.red }");
    expect(await inBothModes(kind + lines("define atlas.town {", "  map = { color.red }", "}") + SCENE)).toEqual([mismatch("{ color.red }")]);
  });

  test("a name that nothing declares keeps its own report alone", async () => {
    const found = await inBothModes(defining(MAP, "nothing, color.nothing"));
    expect(found.map((report) => report.split(" ")[0])).toEqual(["nothing", "nothing"]);
    expect(found.join()).not.toContain("UnexpectedArrayLikeTableItem");
  });
});

describe("where a map is given (I-4905)", { timeout: LIMIT }, () => {
  const FOUND = [item("color.red"), mismatch("2")];

  test("a block, an `override`, a `replace`, a parent, a function", async () => {
    const kind = kindOf(MAP) + lines("define atlas.town {}");
    const block = ["  map {", "    color.red,", "    [2] = color.red,", "  }"];
    for (const header of ["define atlas.coast", "override atlas.town", "replace atlas.town", "override atlas", "define atlas.coast as town"]) {
      expect(await inBothModes(kind + lines(`${header} {`, ...block, "}") + SCENE), header).toEqual(FOUND);
      expect(await inBothModes(kind + lines(`${header} {`, "  map = { color.red, [2] = color.red }", "}") + SCENE), header).toEqual(FOUND);
    }
    expect(await inBothModes(kind + lines("function make()", "  define atlas.coast {", ...block, "  }", "end") + SCENE)).toEqual(FOUND);
  });

  test("a name in a block, an `override`, a `replace`, a parent, a function and under `...`", async () => {
    const kind = kindOf("{ [Mood]: color }") + lines("define atlas.town {}");
    const block = ["  map {", "    loud = color.red,", '    [ "bad" ] = 3,', '    ["worse"] {', "      value = 1", "    }", "    calm = color.red,", "  }"];
    const names = [mismatch("loud"), mismatch('"bad"'), mismatch("3"), mismatch('"worse"'), mismatch("1")];
    for (const header of ["define atlas.coast", "override atlas.town", "replace atlas.town", "override atlas", "define atlas.coast as town"]) expect(await inBothModes(kind + lines(`${header} {`, ...block, "}") + SCENE), header).toEqual(names);
    expect(await inBothModes(kind + lines("function make()", "  define atlas.coast {", ...block, "  }", "end") + SCENE)).toEqual(names);
    const maps = TYPES + lines("define atlas {", "  maps { ...: { [Mood]: color } }", "}", "define atlas.town { maps { a = { loud = color.red, calm = 3 } } }");
    expect(await inBothModes(maps + inScene("& print(new atlas { maps = { a = { loud = color.red } } })"))).toEqual([mismatch("loud"), mismatch("3"), mismatch("loud")]);
  });

  test("a value in a map that may be left out, under a name that is no key", async () => {
    const stores = lines("store n = 3");
    for (const [inner, value] of [["color", "3"], ["color", "n"], ["number", "color.red"], ["{ town: string? }", '"hi"']] as const) {
      for (const make of [defining, making]) expect(await inBothModes(stores + make(`{ [Mood]: { [Mood]: ${inner} }? }`, `loud = { calm = ${value} }`)), value).toEqual([mismatch("loud"), mismatch(value)]);
    }
  });

  test("a store's value under a number, where the map may be left out", async () => {
    for (const make of [defining, making]) expect(await inBothModes(lines("store n = 3") + make(`${MAP}?`, "[1] = n"))).toEqual([mismatch("1"), mismatch("n")]);
  });

  test("a table that lacks a field, in a list under a name that is no key", async () => {
    const given = "calm = { {} }, loud = { {} }";
    for (const make of [defining, making]) expect(await inBothModes(make("{ [Mood]: { { town: string } } }", given))).toEqual(["{} MissingProperties", mismatch("loud"), "{} MissingProperties"]);
  });

  test("a store's value under a name that is no key, for the type of the kind, of the definition and of its `...`", async () => {
    const stores = lines('store tone = "wild"') + TYPES;
    const found = [mismatch("loud"), mismatch("tone")];
    const given = "{ loud = tone }";
    expect(await inBothModes(stores + lines("define atlas {", "  map: { [Mood]: Mood } = {}", "}", `define atlas.town { map = ${given} }`) + SCENE)).toEqual(found);
    expect(await inBothModes(stores + lines("define atlas {", `  map: { [Mood]: Mood } = ${given}`, "}") + SCENE)).toEqual(found);
    expect(await inBothModes(stores + lines("define atlas {", "  maps { ... }", "}", "define atlas.town {", "  maps {", "    ...: { [Mood]: Mood }", `    a = ${given}`, "  }", "}") + SCENE)).toEqual(found);
  });

  test("a type that a definition writes under a name that is no key", async () => {
    const own = lines("define atlas.town {", "  map {", "    loud: number = 3", "  }", "}");
    expect(await inBothModes(kindOf("{ [Mood]: color }") + own + SCENE)).toEqual([mismatch("loud"), mismatch("number")]);
  });

  test("a name that the kind's own default has is reported there and where it is written again", async () => {
    const kind = kindOf("{ [Mood]: color }", "{ loud = color.red }");
    expect(await inBothModes(kind + SCENE)).toEqual([mismatch("loud")]);
    expect(await inBothModes(kind + lines("define atlas.town { map { loud = color.blue } }") + SCENE)).toEqual([mismatch("loud"), mismatch("loud")]);
  });

  test("under `...` and in what `new` makes of a definition", async () => {
    const maps = lines("define atlas {", `  maps { ...: ${MAP} }`, "}", "define atlas.town {}");
    expect(await inBothModes(maps + lines("define atlas.coast {", "  maps { a = { color.red, [2] = color.red } }", "}") + SCENE)).toEqual(FOUND);
    expect(await inBothModes(maps + inScene("& print(new atlas.town { maps = { a = { color.red, [2] = color.red } } })"))).toEqual(FOUND);
  });

  test("values that a local, a call and a store hold", async () => {
    const held = lines("store held = color.red") + kindOf(MAP);
    expect(await inBothModes(held + lines("define atlas.town {", "  map = { held, [2] = held }", "}") + SCENE)).toEqual([item("held"), mismatch("2")]);
    expect(await inBothModes(kindOf(MAP) + inScene("& local tone = color.red", "& print(new atlas { map = { tone, [4] = tone, pick() } })") + lines("function pick()", "  return color.red", "end"))).toEqual([item("tone"), mismatch("4"), item("pick()")]);
  });
});

describe("a table that may be right is not reported (I-4905)", { timeout: LIMIT }, () => {
  test.each([
    ["a name", MAP, "a = color.red"],
    ["the words of the keys", "{ [Mood]: color }", 'calm = color.red, ["angry"] = color.blue'],
    ["a name of the map's own", "{ [Mood]: color, loud: color? }", "loud = color.red, calm = color.blue"],
    ["any name", "{ [string | boolean]: color }", "loud = color.red"],
    ["a name that another map takes", "{ [Mood]: color } | { [string]: color }", "loud = color.red"],
    ["a number in quotes", MAP, '["1"] = color.red'],
    ["nothing", MAP, ""],
    ["numbers as keys", "{ [number]: color }", "color.red, [4] = color.red"],
    ["text or numbers as keys", "{ [string | number]: color }", "color.red, [4] = color.red, a = color.red"],
    ["any key", "{ [any]: color }", "color.red, [4] = color.red, a = color.red"],
    ["a list", "{ color }", "color.red, [2] = color.red"],
    ["a map or a list", `${MAP} | { color }`, "color.red, [2] = color.red"],
    ["a list or a map", `{ color } | ${MAP}`, "color.red, [2] = color.red"],
    ["a map or one that takes numbers", `${MAP} | { [string | number]: color }`, "color.red, [2] = color.red"],
    ["a table or a map that takes numbers", "{ zip: number? } | { [string | number]: color }", "color.red, [2] = color.red"],
    ["a table that has names only", "{ zip: number? }", "color.red"],
    ["any value", "any", "color.red, [4] = color.red"],
    ["a map or any value", `${MAP} | any`, "color.red, [4] = color.red"],
    ["an unknown value", "unknown", "color.red, [4] = color.red"],
  ])("%s", async (_, type, entries) => {
    expect(await inBothModes(defining(type, entries))).toEqual([]);
    expect(await inBothModes(making(type, entries))).toEqual([]);
  });

  test("a key that is an expression", async () => {
    const kind = lines("store place = 1") + kindOf(MAP);
    expect(await inBothModes(kind + lines("define atlas.town {", "  map = { [place] = color.red }", "}") + SCENE)).toEqual([]);
    expect(await inBothModes(kind + inScene('& local at = "a"', "& print(new atlas { map = { [at] = color.red } })"))).toEqual([]);
  });

  test("a name that a definition declares", async () => {
    const own = lines("define atlas.town {", "  map {", "    declare loud = color.red", "    calm = color.red", "  }", "}");
    expect(await inBothModes(kindOf("{ [Mood]: color }") + own + lines("override atlas.town { map { loud = color.blue } }", "define atlas.coast as town { map { loud = color.blue } }") + SCENE)).toEqual([]);
  });

  test("a name where the map may be left out or stands beside text, as in a local", async () => {
    for (const type of ["{ [Mood]: color }?", "{ [Mood]: color } | nil", "{ [Mood]: color } | string", "{ tones: { [Mood]: color }? }", "{ { [Mood]: color }? }"]) {
      const tables = ["loud = color.red", '["loud"] = color.red', "calm = color.red, loud = color.red"];
      for (const entries of type.includes("tones") ? tables.map((table) => `tones = { ${table} }`) : type.startsWith("{ {") ? tables.map((table) => `{ ${table} }`) : tables) {
        expect(await reports(STRICT + declaring(type, entries))).toEqual([]);
        expect(await inBothModes(defining(type, entries))).toEqual([]);
        expect(await inBothModes(making(type, entries))).toEqual([]);
      }
    }
  });

  test("a store or a constant with a name, as in a local", async () => {
    const held = lines("store held = { loud = color.red }", "const FIXED = { loud = 1 }");
    expect(await inBothModes(held + kindOf("{ [Mood]: color }") + lines("define atlas.town { map = held }") + SCENE)).toEqual([]);
    expect(await reports(STRICT + held + TYPES + inScene("& local map: { [Mood]: color } = held"))).toEqual([]);
    expect(await inBothModes(held + kindOf("{ [Mood]: number }") + lines("define atlas.town { map = FIXED }") + SCENE)).toEqual([]);
  });

  test("a property of the kind beside the definition's own `...`", async () => {
    const both = (type: string, mark: string, entries: string) =>
      lines("define atlas {", "  box {", `    tags: ${type} = {}`, "  }", "}", "define atlas.town {", "  box {", `    ...: ${mark}`, `    tags = { ${entries} }`, "  }", "}") + SCENE;
    expect(await inBothModes(both("{ color }", MAP, "color.red, [2] = color.red"))).toEqual([]);
    expect(await inBothModes(both(MAP, "{ [boolean]: color }", "loud = color.red"))).toEqual([]);
    expect(await inBothModes(both(MAP, "{ color }", "color.red, [2] = color.red"))).toEqual([item("color.red"), mismatch("2")]);
  });
});

describe("an edit of the map's type or of the table (I-4905)", { timeout: LIMIT }, () => {
  const DEFINITION = lines("define atlas.town {", "  map = { color.red, [2] = color.red }", "}");

  test("in the other file", async () => {
    const { edit, step } = livingSession({ [MAIN]: DEFINITION + inScene("& print(new atlas { map = { color.blue } })"), [OTHER]: lines("type Key = string", "define atlas {", "  map: { [Key]: color } = {}", "}") });
    expect((await step()).found).toHaveLength(3);
    edit(OTHER, "type Key = string", "type Key = number");
    expect((await step()).found).toEqual([]);
    edit(OTHER, "type Key = number", "type Key = boolean");
    expect((await step()).found).toHaveLength(3);
    edit(OTHER, "{ [Key]: color }", "{ color }");
    expect((await step()).found).toEqual([]);
    edit(OTHER, "{ color }", MAP);
    expect((await step()).found).toHaveLength(3);
  });

  test("of the words, in the same file and in the other", async () => {
    const words = lines('type Mood = "calm" | "angry"', "define atlas {", "  map: { [Mood]: color } = {}", "}");
    const written = lines("define atlas.town { map = { loud = color.red } }") + inScene("& print(new atlas { map = { loud = color.blue } })");
    for (const [uri, files] of [[MAIN, { [MAIN]: words + written }], [OTHER, { [MAIN]: written, [OTHER]: words }]] as const) {
      const { edit, step } = livingSession(files);
      expect((await step()).found).toHaveLength(2);
      edit(uri, '"angry"', '"loud"');
      expect((await step()).found).toEqual([]);
      edit(uri, '"loud"', '"soft"');
      expect((await step()).found).toHaveLength(2);
      edit(uri, '"calm" | "soft"', "string");
      expect((await step()).found).toEqual([]);
    }
  });

  test("in the same file", async () => {
    const { edit, step } = livingSession({ [MAIN]: lines("define atlas {", "  map: { [string]: color } = {}", "}") + DEFINITION + SCENE });
    expect((await step()).found).toHaveLength(2);
    edit(MAIN, "[2]", "b");
    expect((await step()).found).toHaveLength(1);
    edit(MAIN, "{ color.red, b", "{ a = color.red, b");
    expect((await step()).found).toEqual([]);
    edit(MAIN, "a = color.red", "color.red");
    edit(MAIN, "[string]", "[string | number]");
    expect((await step()).found).toEqual([]);
    edit(MAIN, " | number", "");
    expect((await step()).found).toHaveLength(1);
  });
});
