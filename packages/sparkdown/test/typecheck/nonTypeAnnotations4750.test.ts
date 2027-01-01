import { describe, expect, it } from "vitest";
import { coded } from "../reportText";
import { askType } from "./luauCompletions";
import { ITEM, livingSession, reports, SCENE, STRICT, wrong } from "./typeReports";
import { lines, MAIN, OTHER } from "./undeclaredPropertyReports";

const LIMIT = 240_000;

const INTRO = lines("scene intro", "  label spot", "  -> side", "  branch side", "    Ho.", "  end", "end");
const HELPER = lines("function helper()", "end");
const STORES = lines("store coins = 1", "const limit = 3");
const NAMES = SCENE + INTRO + HELPER + STORES;

const inFunction = (...body: string[]) => lines("function main()", ...body.map((line) => `  ${line}`), "end");

const aScene = (name: string) => `${name}: ${coded("scene-as-type", { name })}`;
const aBranch = (name: string) => `${name}: ${coded("branch-as-type", { name })}`;
const aLabel = (name: string) => `${name}: ${coded("label-as-type", { name })}`;
const aFunction = (name: string) => `${name}: ${coded("function-as-type", { name })}`;
const aStore = (name: string) => `${name}: ${coded("store-as-type", { name })}`;
const aConstant = (name: string) => `${name}: ${coded("constant-as-type", { name })}`;
const nothing = (name: string) => `${name}: Unknown type '${name}'`;

describe.each([
  { mode: "the default mode", head: "" },
  { mode: "strict", head: STRICT },
])("an annotation that names no type, in $mode (I-4750)", { timeout: LIMIT }, ({ head }) => {
  it.each([
    { says: "a scene", type: "intro", expected: aScene("intro") },
    { says: "a branch", type: "side", expected: aBranch("side") },
    { says: "a label", type: "spot", expected: aLabel("spot") },
    { says: "a function", type: "helper", expected: aFunction("helper") },
    { says: "a store", type: "coins", expected: aStore("coins") },
    { says: "a constant", type: "limit", expected: aConstant("limit") },
    { says: "a library's function", type: "print", expected: aFunction("print") },
    { says: "a library", type: "math", expected: nothing("math") },
    { says: "nothing", type: "itme", expected: nothing("itme") },
  ])("is told once that it names $says", async ({ type, expected }) => {
    expect(await reports(head + NAMES + inFunction(`local value: ${type} = 5`))).toEqual([expected]);
  });

  it.each([
    { place: "a parameter", script: lines("function main(value: intro)", "end") },
    { place: "a result", script: lines("function main(): intro", "  return 5", "end") },
    { place: "a variadic parameter", script: lines("function main(...: intro)", "end") },
    { place: "a scene's parameter", script: lines("scene other(value: intro)", "  {value}", "end") },
    { place: "a branch's parameter", script: lines("scene other", "  -> inner(5)", "  branch inner(value: intro)", "    {value}", "  end", "end") },
    { place: "a scene's local", script: lines("scene other", "  local value: intro = 5", "  {value}", "end") },
    { place: "a cast in a story line", script: lines("scene other", "  {(5 :: intro)}", "end") },
    { place: "a store", script: lines("store value: intro = 5") },
    { place: "a definition's property", script: lines("define knight {", "  value: intro = 5", "}") },
    { place: "a function of a definition", script: lines("define knight {", "  greet(value: intro)", "    return 5", "  end", "}") },
    { place: "an alias", script: lines("type Alias = intro") },
    { place: "a union", script: inFunction("local value: intro | number = 5") },
    { place: "an intersection", script: inFunction("local value: intro & number = 5") },
    { place: "an optional", script: inFunction("local value: intro? = nil") },
    { place: "a list", script: inFunction("local value: { intro } = {}") },
    { place: "a table type", script: inFunction("local value: { x: intro } = { x = 5 }") },
    { place: "a function type", script: inFunction("local value: ((intro) -> ())? = nil") },
    { place: "a generic's argument", script: lines("type Box<T> = { v: T }") + inFunction("local value: Box<intro> = { v = 5 }") },
    { place: "a cast", script: inFunction("local value = 5 :: intro") },
  ])("is told so in $place", async ({ script }) => {
    expect(await reports(head + NAMES + script)).toEqual([aScene("intro")]);
  });

  it("is told so about the names of another file", async () => {
    const other = lines("scene far", "  Hi.", "end", "function away()", "end", "store remote = 1");
    const found = await reports(head + SCENE + inFunction("local a: far = 1", "local b: away = 1", "local c: remote = 1"), { [OTHER]: head + other });
    expect(found).toEqual([aScene("far"), aFunction("away"), aStore("remote")]);
  });

  it("accepts the kinds of definitions, and the name of a definition", async () => {
    const found = await reports(head + NAMES + ITEM + inFunction("local a: item = item.sword", "local b: sword = item.sword", "local c: character? = nil", "local d: image? = nil", "local e: typeof(intro) = intro"));
    expect(found).toEqual([]);
  });

  it.each(["intro", "item"])("reports only the missing name after the dot of `%s.`", async (name) => {
    expect(await reports(head + NAMES + ITEM + inFunction(`local value: ${name}. = 5`))).toEqual(["severity 1 =: Expected identifier when parsing field name, got '='"]);
  });

  it("takes the type where a name is a type too", async () => {
    const both = lines("type intro = number", "define gem {", "  size = 1", "}", "define gem.ruby {", "}", "scene gem", "  Hi.", "end", "scene ruby", "  Hi.", "end");
    const found = await reports(head + NAMES + both + inFunction('local a: intro = "text"', "local b: gem = gem.ruby", "local c: ruby = gem.ruby"));
    expect(found.filter((report) => /Expected|Unknown type|as-type/.test(report))).toEqual(head === STRICT ? [wrong('"text"', "number", "string")] : []);
  });

  it.each([
    { says: "a scene, not a local function elsewhere", declared: lines("function other()", "  local function pick()", "  end", "  pick()", "end", "scene pick", "  Hi.", "end"), expected: aScene("pick") },
    { says: "a store, not a local function elsewhere", declared: lines("function other()", "  local function pick()", "  end", "  pick()", "end", "store pick = 1"), expected: aStore("pick") },
    { says: "nothing, where only a local function elsewhere has the name", declared: lines("function other()", "  local function pick()", "  end", "  pick()", "end"), expected: nothing("pick") },
    { says: "a store, not a branch of a scene", declared: lines("store pick = 1", "scene other", "  -> pick", "  branch pick", "    Ho.", "  end", "end"), expected: aStore("pick") },
  ])("is told that it names $says", async ({ declared, expected }) => {
    const found = await reports(head + SCENE + declared + inFunction("local value: pick = 5"));
    expect(found.filter((report) => /Unknown type|as-type/.test(report))).toEqual([expected]);
  });

  it("is told that it names the script's store, not the library's function", async () => {
    const found = await reports(head + SCENE + lines("store print = 1") + inFunction("local value: print = 5"));
    expect(found.filter((report) => /Unknown type|as-type/.test(report))).toEqual([aStore("print")]);
  });
});

describe("what an annotation names, after an edit (I-4750)", { timeout: LIMIT }, () => {
  it.each(["", STRICT])("follows the script (front matter %j)", async (head) => {
    const session = livingSession({ [MAIN]: head + SCENE + inFunction("local value: gem = nil :: any"), [OTHER]: head + lines("scene gem", "  Hi.", "end") });
    const steps: [from: string, to: string, expected: string[]][] = [
      ["scene gem\n  Hi.\nend", "function gem()\n  return 1\nend", [aFunction("gem")]],
      ["function gem()\n  return 1\nend", "store gem = 1", [aStore("gem")]],
      ["store gem = 1", "const gem = 1", [aConstant("gem")]],
      ["const gem = 1", "define gem {\n  size = 1\n}", []],
      ["define gem {", "define jem {", [nothing("gem")]],
      ["define jem {\n  size = 1\n}", "scene gem\n  Hi.\nend", [aScene("gem")]],
    ];
    expect((await session.step()).found).toEqual([aScene("gem")]);
    for (const [from, to, expected] of steps) {
      session.edit(OTHER, from, to);
      expect((await session.step()).found).toEqual(expected);
    }
  });
});

describe("the type at an annotation that names no type (I-4750)", { timeout: LIMIT }, () => {
  it.each(["intro", "helper", "coins"])("is none for `%s`", async (name) => {
    expect(await askType(NAMES + inFunction(`local value: ¦${name} = 5`))).toMatchObject({ status: "none" });
  });

  it("is the kind for a kind", async () => {
    expect(await askType(NAMES + ITEM + inFunction("local value: ¦item = item.sword"))).toMatchObject({ status: "ok", type: "item" });
  });
});
