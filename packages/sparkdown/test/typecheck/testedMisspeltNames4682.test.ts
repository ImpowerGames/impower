import { describe, expect, test, vi } from "vitest";
import { inScene, livingSession, reports, STRICT } from "./typeReports";
import { lines, MAIN } from "./undeclaredPropertyReports";
import { coded } from "../reportText";
import { undeclaredKey } from "../missingNames";

vi.setConfig({ testTimeout: 60000 });

const HERO = lines("define hero {", "  greet(who)", "    return who", "  end", "  power = 1", "  stats {", "    size = 1", "  }", "}", "define hero.ann {}");

const inFunction = (params: string, ...body: string[]) => lines(`function go(${params})`, ...body.map((line) => `  ${line}`), "end", inScene("Hi."));

const bothModes = async (text: string) => ({ strict: await reports(STRICT + HERO + text), default: await reports(HERO + text) });

const inBoth = (...expected: string[]) => ({ strict: expected, default: expected });

const missed = (key: string, holder: string, meant?: string) => `${key}: ${undeclaredKey(key, holder, meant)}`;

const GRET = missed("gret", "ann", "greet");

describe("a misspelt name of a definition's function gets one message", () => {
  test.each([
    ["called with a colon inside the test", inScene("if hero.ann.gret then", '  & hero.ann:gret("a")', "end")],
    ["called with a dot", inScene("if hero.ann.gret then", '  & hero.ann.gret("a")', "end")],
    ["called in brackets", inScene("if hero.ann.gret then", '  & hero.ann["gret"](hero.ann, "a")', "end")],
    ["tested by `elseif`", inScene("if hero.ann.power == 2 then", "  Hi.", "elseif hero.ann.gret then", '  & hero.ann:gret("a")', "end")],
    ["tested by `and`", inScene('& local x = hero.ann.gret and hero.ann:gret("a")', "{x}")],
    ["tested by `not` and `or`", inScene('& local x = not hero.ann.gret or hero.ann:gret("a")', "{x}")],
    ["tested in a story line", inScene('{if hero.ann.gret then hero.ann:gret("a") else "a"}')],
    ["tested in an `if` expression", inFunction("", "local x = if hero.ann.gret then hero.ann:gret(1) else 5", "print(x)")],
    ["called where an `if` expression finds it missing", inFunction("", "local x = if not hero.ann.gret then 5 else hero.ann:gret(1)", "print(x)")],
    ["tested by `assert`", inFunction("", "assert(hero.ann.gret)", "hero.ann:gret(1)")],
    ["called by a function inside the test", inFunction("", "local h = hero.ann", "if h.gret then", "  local function inner()", "    h.gret()", "  end", "  inner()", "end")],
    ["called in a loop inside the test", inFunction("", "if hero.ann.gret then", "  for i = 1, 2 do", "    hero.ann.gret(i)", "  end", "end")],
    ["tested by a guard that returns", inFunction("", "if not hero.ann.gret then", "  return", "end", 'hero.ann:gret("a")')],
    ["tested against nil", inFunction("", "if hero.ann.gret ~= nil then", "  hero.ann.gret()", "end")],
    ["tested by its type", inFunction("", 'if type(hero.ann.gret) == "function" then', "  hero.ann.gret()", "end")],
    ["tested twice", inFunction("", "if hero.ann.gret then", "  if hero.ann.gret then", "    hero.ann.gret()", "  end", "end")],
    ["held by a local that is tested", inScene("& local g = hero.ann.gret", "if g then", "  & g()", "end")],
    ["held by a local that a guard tests", inFunction("", "local g = hero.ann.gret", "if not g then", "  return", "end", "g()")],
    ["held by a local that may hold a number", inFunction("b: boolean", "local g = if b then hero.ann.gret else 5", "g()")],
    ["called for a result that is used", inFunction("", "if hero.ann.gret then", "  local x = hero.ann:gret()", "  x.a = 5", "  local n: number = x", "  print(n, #x, x:go())", "end")],
    ["used in other ways inside the test", inFunction("", "if hero.ann.gret then", "  hero.ann.gret.x = 1", '  print(hero.ann.gret.y, #hero.ann.gret, hero.ann.gret + 1, hero.ann.gret .. "a")', "  local n: number = hero.ann.gret", "  print(n)", "end")],
  ])("%s", async (_, text) => {
    expect(await bothModes(text)).toEqual(inBoth(GRET));
  });

  test.each([
    ["the kind", ["if hero.gret then", "  hero:gret(1)", "end"], missed("gret", "hero", "greet")],
    ["what `new` makes", ["local h = new hero()", "if h.gret then", "  h:gret(1)", "end"], missed("gret", "hero", "greet")],
    ["a block", ["if hero.ann.stats.siz then", "  hero.ann.stats.siz()", "end"], missed("siz", "ann", "size")],
    ["a property that is no function", ["if hero.ann.powr then", "  hero.ann.powr()", "end"], missed("powr", "ann", "power")],
  ])("through %s", async (_, body, expected) => {
    expect(await bothModes(inFunction("", ...body))).toEqual(inBoth(expected));
  });

  test("where the definition's name is the misspelt one", async () => {
    expect(await bothModes(inFunction("", "if hero.an then", "  hero.an()", "end"))).toEqual(inBoth(`an: ${coded("undeclared-key", { property: "an", table: "hero" })}`));
  });
});

describe("a misspelt name inside a test for another name gets the same message", () => {
  test.each([
    ["a call", ["if hero.ann.greet then", "  hero.ann:gret(1)", "end"], [GRET]],
    ["a call after `and`", ["local x = hero.ann.greet and hero.ann:gret(1)", "print(x)"], [GRET]],
    ["a read", ["if hero.ann.power then", "  print(hero.ann.gret)", "end"], [GRET]],
    ["a read through a local", ["local h = hero.ann", "if h.power then", "  print(h.gret)", "end"], [GRET]],
    ["a write", ["if hero.ann.power then", "  hero.ann.gret = 1", "end"], [`gret: ${coded("undeclared-property-with-match", { property: "gret", owner: "hero `ann`", match: "greet" })}`]],
    ["a read in a tested block", ["if hero.ann.stats.size then", "  print(hero.ann.stats.siz, hero.ann.gret)", "end"], [missed("siz", "ann", "size"), GRET]],
    ["a call of the kind", ["if hero.greet then", "  hero:gret(1)", "end"], [missed("gret", "hero", "greet")]],
    ["another misspelt name", ["if hero.ann.gret then", "  print(hero.ann.gree)", "end"], [GRET, missed("gree", "ann", "greet")]],
  ])("%s", async (_, body, expected) => {
    expect(await bothModes(inFunction("", ...body))).toEqual(inBoth(...expected));
  });
});

describe("a missing key of a plain table gets one message in `strict`", () => {
  test.each([
    ["a written type", "t: { greet: () -> () }", ["if t.gret then", "  t.gret()", "end"], "t.gret: Key 'gret' not found in table '{ greet: () -> () }'"],
    ["a local that holds it", "t: { greet: () -> () }", ["local g = t.gret", "if g then", "  g()", "end"], "t.gret: Key 'gret' not found in table '{ greet: () -> () }'"],
    ["one of two tables", "t: { a: () -> () } | { b: number }", ["if t.a then", "  t.a()", "end"], "t.a: Key 'a' is missing from '{ b: number }' in the type '{ a: () -> () } | { b: number }'"],
  ])("%s", async (_, params, body, expected) => {
    expect(await bothModes(inFunction(params, ...body))).toEqual({ strict: [expected], default: [] });
  });
});

describe("a call that is wrong for its own reason keeps its warning in `strict`", () => {
  test.each([
    ["a number", "", ["if hero.ann.power then", "  hero.ann.power()", "end"], "hero.ann.power: Cannot call a value of type number"],
    ["a function that may be nil", "f: (() -> ())?", ["f()"], "f: Value of type '(() -> ())?' could be nil"],
    ["an unknown value", "u: unknown", ["if u then", "  u()", "end"], "u: Cannot call a value of type ~(false?)"],
    ["an unknown field", "t: { u: unknown }", ["if t.u then", "  t.u()", "end"], "t.u: Cannot call a value of type ~(false?)"],
    ["a field of a value known only to be a table", "u: unknown", ['if type(u) == "table" and u.x then', "  u.x()", "end"], "u.x: Cannot call a value of type ~(false?)"],
    ["the same field in an `if` expression", "u: unknown", ['if type(u) == "table" then', "  local x = if u.x then u.x() else 5", "  print(x)", "end"], "u.x: Cannot call a value of type ~(false?)"],
    ["a key of one part of a combined type", "t: { a: string? } & { b: number? }", ["if t.b then", "  local s: string = t.b", "  print(s)", "end"], "t.b: Expected this to be 'string', but got 'number'"],
  ])("%s", async (_, params, body, expected) => {
    expect(await bothModes(inFunction(params, ...body))).toEqual({ strict: [expected], default: [] });
  });

  test("beside a misspelt name", async () => {
    const text = inFunction("", "if hero.ann.gret then", "  hero.ann:gret(1)", "  hero.ann.power()", "end");
    const { strict, default: usual } = await bothModes(text);
    expect(strict.sort()).toEqual([GRET, "hero.ann.power: Cannot call a value of type number"]);
    expect(usual).toEqual([GRET]);
  });
});

test("an edit of the name is followed", async () => {
  const session = livingSession({ [MAIN]: STRICT + HERO + inFunction("", "if hero.ann.greet then", "  hero.ann:greet(1)", "end") });
  expect((await session.step()).found).toEqual([]);
  session.edit(MAIN, "hero.ann:greet", "hero.ann:gret");
  expect((await session.step()).found).toEqual([GRET]);
  session.edit(MAIN, "hero.ann.greet", "hero.ann.gret");
  expect((await session.step()).found).toEqual([GRET]);
  session.edit(MAIN, "  greet(who)", "  gret(who)");
  expect((await session.step()).found).toEqual([]);
});
