import { describe, expect, test, vi } from "vitest";
import { inScene, livingSession, reports, SCENE, STRICT, wrong } from "./typeReports";
import { lines, MAIN } from "./undeclaredPropertyReports";

vi.setConfig({ testTimeout: 60000 });

const MODES: [string, string][] = [
  ["strict", STRICT],
  ["the default mode", ""],
];

const greet = (header: string, ...body: string[]) => lines("define hero {", `  ${header}`, ...body.map((line) => `    ${line}`), "  end", "}");
const unreachable = (value: string, given = value) => `${value}: Expected this to be unreachable, but got '${given}'`;

const LOW = wrong('"low"', "number", "string");
const SETS = ['hp = "low"', "return hp"];

type Form = [name: string, before: string, parameters: string, body: string[], expected: string[]];

const FORMS: Form[] = [
  ["a store", "store hp = 5\n", "", SETS, [LOW]],
  ["a store with a written type", "store hp: number = 5\n", "", SETS, [LOW]],
  ["a store set twice", "store hp = 5\n", "", ["hp = 7", ...SETS], [LOW]],
  ["a local with a written type", "", "", ["local n: number = 5", 'n = "low"', "return n"], [LOW]],
  ["a parameter with a written type", "", "n: number", ['n = "low"', "return n"], [LOW]],
  ["a boolean", "store hp = 5\n", "", ["hp = true", "return hp"], [wrong("true", "number", "boolean")]],
  ["a store that may be nil", "store hp: number? = 5\n", "", SETS, [wrong('"low"', "number?", "string")]],
  ["a union", "store hp: number | boolean = 5\n", "", SETS, [wrong('"low"', "boolean | number", "string")]],
  ["a table", "store hp: { number } = {}\n", "", SETS, [wrong('"low"', "{number}", "string")]],
  ["a value in parentheses", "store hp = 5\n", "", ['hp = ("low")', "return hp"], [LOW]],
  ["both values of an `if`", "store hp = 5\n", "b", ['hp = if b then "low" else "x"', "return hp"], [LOW, wrong('"x"', "number", "string")]],
  ["the right side of an `or`", "store hp = 5\n", "b", ['hp = b or "low"', "return hp"], [LOW]],
  ["two assigned at once", "store hp = 5\n", "", ["local on: boolean = true", 'hp, on = "low", "x"', "return hp, on"], [LOW, wrong('"x"', "boolean", "string")]],
  ["a field of a table", "store o: { x: number } = { x = 1 }\n", "", ['o = { x = "low" }', "return o"], [LOW]],
  ["an item of a list", "store o: { number } = {}\n", "", ['o = { "low" }', "return o"], [LOW]],
];

const firstWords = (found: string[]) => found.map((report) => report.replace(/; $/, ""));

describe.each(MODES)("a wrong value in a function given to a property typed any names the variable's type in %s", (_mode, header) => {
  test.each(FORMS)("%s", async (_name, before, parameters, body, expected) => {
    const inferred = await reports(`${header}${before}${greet(`greet: any = function(${parameters})`, ...body)}${SCENE}`);
    expect(inferred).toEqual(expected);
    expect(firstWords(await reports(`${header}${before}${greet(`greet: any = function(${parameters}): any`, ...body)}${SCENE}`))).toEqual(expected);
  });

  test.each([
    ["a field of a table that may be nil", "{ x: number }? = nil", '{ x = "low" }'],
    ["an item of a list that may be nil", "{ number }? = nil", '{ "low" }'],
    ["a field that one of two tables has", '{ kind: "a", x: number } | { kind: "b", y: number } = { kind = "a", x = 1 }', '{ kind = "a", x = "low" }'],
    ["a field of one part of a table type", "{ x: number } & { y: number } = { x = 1, y = 2 }", '{ x = "low", y = 1 }'],
    ["a field that both parts of a table type have", "{ x: number } & { x: number, y: number } = { x = 1, y = 2 }", '{ x = "low", y = 1 }'],
    ["a field of a table in a table", "{ at: { x: number }? } = {}", '{ at = { x = "low" } }'],
  ])("%s", async (_name, declared, value) => {
    const text = `${header}store o: ${declared}\n${greet("greet: any = function()", `o = ${value}`, "return o")}${SCENE}`;
    expect(await reports(text)).toEqual([LOW]);
  });

  test.each([
    ["a field that two tagged tables have", '{ kind: "a", x: number } | { kind: "b", x: number } = { kind = "a", x = 1 }', '{ kind = "a", x = "low" }', LOW],
    ["a field that two tables have", "{ x: number } | { x: number, y: string } = { x = 1 }", '{ x = "low" }', LOW],
    ["a field that two tables give the same written type", "{ x: number? } | { x: number?, y: string } = { x = 1 }", '{ x = "low" }', wrong('"low"', "number?", "string")],
    ["an item of a list beside a table with names", "{ [string]: boolean } | { number } = {}", '{ "low" }', LOW],
    ["a field of a table that both parts of a table type have", "{ at: { x: number } } & { at: { x: number }, y: number } = { at = { x = 1 }, y = 2 }", '{ at = { x = "low" }, y = 1 }', LOW],
  ])("%s, beside Luau's warning on the whole table", async (_name, declared, value, expected) => {
    const text = `${header}store o: ${declared}\n${greet("greet: any = function()", `o = ${value}`, "return o")}${SCENE}`;
    const found = await reports(text);
    expect(found).toContain(expected);
    expect(found).not.toContain(unreachable('"low"'));
  });

  test.each([
    ["an optional of itself", "type T = T?", "T"],
    ["a union with itself", "type T = { x: number } | T", "T"],
    ["two unions of each other", "type T = { x: number } | B\ntype B = T | nil", "B"],
    ["an intersection with itself", "type T = T & { x: number }", "T"],
    ["a union and an intersection of each other", "type T = { x: number } | B\ntype B = T & { y: number }", "B"],
  ])("beside a type that is %s", async (_name, types, cyclic) => {
    const text = `${header}${types}\nstore hp = 5\nstore o: T = { x = 1 }\n${greet("greet: any = function()", 'hp = "low"', 'o = { x = "low" }', "return hp, o")}${SCENE}`;
    expect(await reports(text)).toEqual([`${cyclic}: Type contains a self-recursive construct that cannot be resolved`, LOW]);
  });

  test("a type that holds itself in a field", async () => {
    const text = `${header}type T = { x: number, next: T? }\nstore o: T = { x = 1 }\n${greet("greet: any = function()", 'o = { x = "low", next = { x = "low" } }', "return o")}${SCENE}`;
    expect(await reports(text)).toEqual([LOW, LOW]);
  });

  test("under a level that takes any name", async () => {
    const text = lines("store hp = 5", "define hero {", "  ...: any", "  greet = function()", '    hp = "low"', "    return hp", "  end", "}");
    expect(await reports(header + text + SCENE)).toEqual([LOW]);
  });
});

test("a function given to a local typed any, in a function and in a scene", async () => {
  const body = ["local g: any = function()", '  hp = "low"', "  return hp", "end"];
  expect(await reports(STRICT + lines("store hp = 5", "function f()", ...body, "  return g", "end") + SCENE)).toEqual([LOW]);
  expect(await reports(STRICT + lines("store hp = 5") + inScene(`& ${body[0]}`, ...body.slice(1), "A coin."))).toEqual([LOW]);
});

describe("Luau's own message stays", () => {
  const TAKE = lines("function take(n: number)", "  print(n)", "end");

  test.each<[string, string, string, string[], string]>([
    ["for a variable whose type is never", "", "n: never", ['n = "low"', "return n"], '"low"'],
    ["for a variable whose type is an alias of never", "type Nothing = never\n", "n: Nothing", ['n = "low"', "return n"], '"low"'],
    ["for a variable whose type takes the value", `${TAKE}store o: number | string = 5\n`, "", ['o = "low"', "take(o)", "return o"], '"low"'],
    ["for a variable typed any", `${TAKE}store o: any = 5\n`, "", ['o = "low"', "take(o)", "return o"], '"low"'],
    ["for a local without a written type", TAKE, "", ["local s = 1", 's = "low"', "take(s)", "return s"], '"low"'],
  ])("%s", async (_name, before, parameters, body, value) => {
    expect(await reports(STRICT + before + greet(`greet: any = function(${parameters})`, ...body) + SCENE)).toEqual([unreachable(value)]);
  });

  test("for a field that two tables give different types", async () => {
    const text = `${STRICT}store o: { x: number } | { x: boolean } = { x = 1 }\n${greet("greet: any = function()", 'o = { x = "low" }', "return o")}${SCENE}`;
    expect(await reports(text)).toContain(unreachable('"low"'));
  });

  test("for an argument whose parameter is never", async () => {
    const text = lines("function take(n: never)", "end", "function f()", '  take("low")', "end");
    expect(await reports(STRICT + text + SCENE)).toEqual([unreachable('"low"', "string")]);
  });
});

test("an edit of the store's type changes the message", async () => {
  const session = livingSession({ [MAIN]: `${STRICT}store hp = 5\n${greet("greet: any = function()", ...SETS)}${SCENE}` });
  expect((await session.step()).found).toEqual([LOW]);
  session.edit(MAIN, "hp = 5", "hp = true");
  expect((await session.step()).found).toEqual([wrong('"low"', "boolean", "string")]);
  session.edit(MAIN, "hp = true", 'hp = "full"');
  expect((await session.step()).found).toEqual([]);
});
