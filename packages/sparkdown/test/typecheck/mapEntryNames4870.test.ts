import { describe, expect, test } from "vitest";
import { closeMatchOf } from "../../src/compiler/diagnostics/messageFormatting";
import type { SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import { compileTyped } from "./compiledTypes";
import { inScene, livingSession, SCENE, STRICT, withoutUnused, written } from "./typeReports";
import { compilerOf, lines, MAIN, OTHER } from "./undeclaredPropertyReports";

const LIMIT = 240_000;

const TYPES = lines("type Point = { x: number, y: number? }", "type Home = { town: string, zip: number? }", "type Box<T> = { value: T }", "type Rec<K, V> = { [K]: V }", "type Places = { [string]: Point }");
const WEAPON = lines("define weapon {", "  power = 3", "  grip { length = 1 }", "}", "define weapon.axe {", "  declare blade = 2", "}");
const HERO = TYPES + lines("define hero {", "  points: { [string]: Point } = { a = { x = 1 } }", "}", "define hero.bob {}");

const suggestionOf = ({ data }: SparkDiagnostic): string | undefined => data?.unknownProperty?.suggestion ?? closeMatchOf(data)?.match;

const reported = (text: string, diagnostic: SparkDiagnostic): string => {
  const suggestion = suggestionOf(diagnostic);
  return written(text, diagnostic) + (suggestion === undefined ? "" : ` -> ${suggestion}`);
};

const diagnosticsOf = async (text: string, files: Record<string, string> = {}): Promise<SparkDiagnostic[]> =>
  withoutUnused((await compileTyped(compilerOf({ [MAIN]: text, ...files }), MAIN)).program.diagnostics?.[MAIN]);

const inBothModes = async (text: string, files: Record<string, string> = {}): Promise<string[]> => {
  const reportsOf = async (text: string) => (await diagnosticsOf(text, files)).map((diagnostic) => reported(text, diagnostic));
  const found = await reportsOf(text);
  expect(await reportsOf(STRICT + text)).toEqual(found);
  return found;
};

const holding = (declared: string, given: string) => TYPES + WEAPON + lines("define hero {", `  ${declared}`, "}", "define hero.bob {", `  ${given}`, "}") + SCENE;

describe("a misspelt name under a new key of a typed map (I-4870)", { timeout: LIMIT }, () => {
  test("has the warning that the same name has under a key of the default", async () => {
    const [found, ...others] = await diagnosticsOf(holding("points: { [string]: Point } = { a = { x = 1 } }", "points { b = { x = 1, yy = 2 } }"));
    const [known] = await diagnosticsOf(holding("points: { [string]: Point } = { a = { x = 1 } }", "points { a = { x = 1, yy = 2 } }"));
    expect(others).toEqual([]);
    expect(found?.data?.unknownProperty).toEqual({ name: "yy" });
    expect([found!.code, found!.severity, found!.data?.unknownProperty, found!.range]).toEqual([known!.code, known!.severity, known!.data?.unknownProperty, known!.range]);
  });

  test.each<[string, string, string, string[]]>([
    ["a block", "points: { [string]: Point } = {}", "points { b { x = 1, yy = 2 } }", ["yy"]],
    ["a table", "points: { [string]: Point } = {}", "points = { b = { x = 1, yy = 2 } }", ["yy"]],
    ["the nearest name", "homes: { [string]: Home } = {}", 'homes { b = { town = "a", zipp = 2 } }', ["zipp -> zip"]],
    ["one in each entry", "points: { [string]: Point } = { a = { x = 1 } }", "points { a = { yy = 2 }, b = { yy = 2 }, c = { zz = 2 } }", ["yy", "yy", "zz"]],
    ["beside a wrong value", "points: { [string]: Point } = {}", 'points { b = { x = "bad", yy = 2 } }', ["yy", '"bad"']],
    ["a map that may be left out", "points: { [string]: Point }? = nil", "points { b = { yy = 2 } }", ["yy"]],
    ["an entry that may be left out", "points: { [string]: Point? } = {}", "points { b = { yy = 2 } }", ["yy"]],
    ["an alias of the map", "points: Places = {}", "points { b = { yy = 2 } }", ["yy"]],
    ["generic types", "points: Rec<string, Box<Point>> = {}", "points { b = { value = { yy = 2 }, valu = 1 } }", ["yy", "valu -> value"]],
    ["a map of maps", "points: { [string]: { [string]: Point } } = {}", "points { b = { c = { x = 1, y = 2 }, d = { yy = 2 } } }", ["yy"]],
    ["a map of lists", "points: { [string]: { Point } } = {}", "points { b = { { x = 1, y = 2 }, { x = 1, yy = 2 } } }", ["yy"]],
    ["a list of maps", "points: { { [string]: Point } } = {}", "points = { { b = { x = 1, yy = 2 } } }", ["yy"]],
    ["an item of a list beside a map", "points: { Point } | { [string]: Home } = {}", "points = { { x = 1, yy = 2 } }", ["yy"]],
    ["a table inside the entry", "points: { [string]: { inner: Point } } = {}", "points { b { inner { x = 1, yy = 2 } } }", ["yy"]],
    ["a key in brackets", "points: { [string]: Point } = {}", 'points { ["b c"] = { yy = 2 }, [""] = { yy = 2 } }', ["yy", "yy"]],
    ["a name in brackets", "points: { [string]: Point } = {}", 'points { b = { x = 1, ["y y"] = 2 } }', ['"y y"']],
    ["the words of the keys", 'points: { ["a" | "b"]: Point } = {}', "points { b = { x = 1, yy = 2 } }", ["yy"]],
    ["two maps", "points: { [string]: Point } | { [string]: Home } = {}", "points { b = { x = 1, y = 2 }, c = { yy = 2 } }", ["yy"]],
    ["a map beside a table", "points: { at: Home } | { [string]: Point } = {}", "points { b = { x = 1, yy = 2 }, at = { x = 1, zz = 2 } }", ["yy", "zz"]],
    ["a type of entries that takes two tables", "points: { [string]: Point | Home } = {}", "points { b = { x = 1, zip = 2, yy = 3 } }", ["yy"]],
    ["a definition in place of the entry's table", "arms: { [string]: weapon } = {}", "arms { b = { powr = 1 } }", ["powr -> power"]],
    ["the type of `...`", "points { ...: Point }", "points { b = { x = 1, yy = 2 } }", ["yy"]],
    ["the type of `...` in the definition itself", "...: Point", "b = { x = 1, yy = 2 }", ["yy"]],
  ])("%s", async (_, declared, given, expected) => {
    expect((await inBothModes(holding(declared, given))).sort()).toEqual([...expected].sort());
  });

  test("in an `override`, a `replace`, a definition of a definition and one in a function", async () => {
    const given = "  points { b = { x = 1, yy = 2 } }";
    for (const header of ["override hero.bob", "replace hero.bob", "override hero", "define hero.kim as bob"]) expect(await inBothModes(HERO + lines(`${header} {`, given, "}") + SCENE), header).toEqual(["yy"]);
    expect(await inBothModes(HERO + lines("function make()", "  define hero.kim {", `  ${given}`, "  }", "end") + SCENE)).toEqual(["yy"]);
  });

  test("in the table given to `new`", async () => {
    const made = (points: string) => HERO + inScene(`& print(new hero({ points = { ${points} } }))`);
    expect(await inBothModes(made("b = { x = 1, yy = 2 }, c = { x = 1, y = 2 }"))).toEqual(["yy"]);
    expect(await inBothModes(TYPES + WEAPON + lines("define hero {", "  arms: { [string]: weapon } = {}", "}") + inScene("& print(new hero({ arms = { b = { powr = 1 } } }))"))).toEqual(["powr -> power"]);
  });

  test("`declare` in the entry adds the name, also for a definition of the definition", async () => {
    const declared = HERO + lines("define hero.kim {", "  points { b { x = 1, declare yy = 2 } }", "}");
    expect(await inBothModes(declared + SCENE)).toEqual([]);
    expect(await inBothModes(declared + lines("define hero.lee as kim {", "  points { b = { yy = 3, zz = 4 } }", "}") + SCENE)).toEqual(["zz"]);
    expect(await inBothModes(holding("points: { [string]: { [string]: Point } } = {}", "points { b { c { declare yy = 2 } } }"))).toEqual([]);
    expect(await inBothModes(holding("points: { [string]: { Point } } = {}", "points { b { { x = 1, declare yy = 2 } } }"))).toEqual([]);
    expect(await inBothModes(holding("points { ...: Point }", 'points { ["b c"] { x = 1, declare yy = 2 } }'))).toEqual([]);
  });
});

describe("a name under a new key that may be right is not reported (I-4870)", { timeout: LIMIT }, () => {
  test.each([
    ["the names of the type", "points: { [string]: Point } = {}", "points { b = { x = 1, y = 2 } }"],
    ["a field of the table that is an entry of the map", "points: { at: Home } | { [string]: Point } = {}", "points { at = { x = 1, y = 2 } }"],
    ["a field of the table that is an entry of the map before it", "points: { [string]: Point } | { at: Home } | { up: Home } = {}", "points { at = { x = 1, y = 2 }, up = { x = 1, y = 2 } }"],
    ["a field of the table", "points: { at: Home } | { [string]: Point } = {}", 'points { at = { town = "a", zip = 2 } }'],
    ["a number as text beside a list", "points: { Point } | { [string]: Home } = {}", 'points { ["0"] = { town = "a", zip = 2 }, ["1"] = { town = "a", zip = 2 } }'],
    ["a number as text in a map of any values beside a list", "points: { Point } | { [string]: any } = {}", 'points { ["0"] = { yy = 2 } }'],
    ["a map of maps", "points: { [string]: { [string]: number } } = {}", "points { b = { c = 1, dd = 2 } }"],
    ["an entry that takes other names", "points: { [string]: { x: number, [string]: number } } = {}", "points { b = { x = 1, dd = 2 } }"],
    ["any value", "points: { [string]: any } = {}", "points { b = { c = 1, dd = { e = 2 } } }"],
    ["an unknown value", "points: { [string]: unknown } = {}", "points { b = { c = 1, dd = { e = 2 } } }"],
    ["any value inside the entry", "points: { [string]: { x: any } } = {}", "points { b { x { q { z = 1 } } } }"],
    ["a type that this reading cannot follow", "points: { [string]: typeof({ x = 1, y = 2 }) } = {}", "points { b = { x = 1, y = 2 } }"],
    ["the names of a kind", "arms: { [string]: weapon } = {}", "arms { b = { power = 1, grip = { length = 2 } } }"],
    ["a definition of the kind", "arms: { [string]: weapon } = {}", "arms { b = weapon.axe }"],
    ["an open entry", "points: { [string]: Point } = {}", "points {\n    b {\n      ...\n      yy = 2\n    }\n  }"],
    ["an open block without a type", "points { ... }", "points { b { declare x = 1, yy = 2 } }"],
  ])("%s", async (_, declared, given) => {
    expect(await inBothModes(holding(declared, given))).toEqual([]);
  });

  test.each([
    ["the type of a mark of its own", ["...: Home", 'declare a = { town = "a" }']],
    ["a type of its own", ['declare a: Home = { town = "a" }']],
  ])("the names of the map's type for a property that a definition declares under %s", async (_, declared) => {
    const bob = TYPES + lines("define hero {", "  points: { [string]: Point } = {}", "}", "define hero.bob {", "  points {", ...declared.map((line) => `    ${line}`), "  }", "}");
    const names = async (given: string) => (await inBothModes(bob + lines("define hero.kim as bob {", `  points { a = ${given} }`, "}") + SCENE)).filter((report) => report !== "Home");
    expect(await names("{ x = 1, y = 2 }")).toEqual([]);
    expect(await names('{ town = "a", zz = 1 }')).toEqual(["zz"]);
  });

  test("the names that the held definition or an open definition of the kind has", async () => {
    const arms = TYPES + WEAPON + lines("define hero {", "  arms: { [string]: weapon } = {}", "}", "define hero.bob {", "  arms { b = weapon.axe }", "}");
    expect(await inBothModes(arms + lines("override hero.bob {", "  arms { b { blade = 3, blad = 1 } }", "}") + SCENE)).toEqual(["blad -> blade"]);
    const open = lines("define bag {", "  size = 1", "  ...", "}", "define hero {", "  bags: { [string]: bag } = {}", "}", "define hero.bob {", "  bags { b = { sizz = 1 } }", "}");
    expect(await inBothModes(open + SCENE)).toEqual([]);
  });
});

describe("an edit of the map's type (I-4870)", { timeout: LIMIT }, () => {
  test("renews the warning in the other file", async () => {
    const { edit, step } = livingSession({
      [MAIN]: lines("define hero.bob {", "  points { b = { x = 1, yy = 2 } }", "}") + SCENE,
      [OTHER]: lines("type Point = { x: number, y: number? }", "type Held = { [string]: Point }", "define hero {", "  points: Held = {}", "}"),
    });
    const names = async () => (await step()).found.map((report) => report.split(":")[0]);
    expect(await names()).toEqual(["yy"]);
    edit(OTHER, "y: number?", "yy: number?");
    expect(await names()).toEqual([]);
    edit(OTHER, "yy: number?", "y: number?");
    expect(await names()).toEqual(["yy"]);
    edit(OTHER, "points: Held", "points: Held | { [string]: any }");
    expect(await names()).toEqual([]);
    edit(OTHER, "points: Held | { [string]: any }", "points: { b: { yy: number } } | Held");
    expect(await names()).toEqual([]);
    edit(OTHER, "points: { b: { yy: number } } | Held", "points: { c: { yy: number } } | Held");
    expect(await names()).toEqual(["yy"]);
    edit(MAIN, "b = {", "c = {");
    expect(await names()).toEqual([]);
  });
});
