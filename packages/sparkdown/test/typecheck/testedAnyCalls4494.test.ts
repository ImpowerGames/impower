import { describe, expect, test, vi } from "vitest";
import { readFresh, sparkdownCompletions } from "./luauCompletions";
import { inScene, livingSession, reports, STRICT } from "./typeReports";
import { lines, MAIN } from "./undeclaredPropertyReports";

vi.setConfig({ testTimeout: 60000 });

const HERO = lines("define hero {", "  greet(who)", "    return who", "  end", "  act: any = nil", "  power = 1", "}", "define hero.ann {}");

const inFunction = (params: string, ...body: string[]) => lines(`function go(${params})`, ...body.map((line) => `  ${line}`), "end", inScene("Hi."));

const bothModes = async (text: string) => ({ strict: await reports(STRICT + text), default: await reports(text) });

const SILENT = { strict: [], default: [] };

describe("a value of type any may be called inside a test for it", () => {
  test.each([
    ["a method of a definition", HERO + inScene("if hero.ann.greet then", '  & hero.ann:greet("x")', "end")],
    ["a name in brackets", HERO + inScene("if hero.ann.greet then", '  & hero.ann["greet"](hero.ann, "x")', "end")],
    ["a local that holds a definition's function", HERO + inScene("& local g = hero.ann.greet", "if g then", '  & g(hero.ann, "x")', "end")],
    ["a property typed any", HERO + inScene("if hero.ann.act then", "  & hero.ann.act()", "end")],
    ["`and` in a scene", HERO + inScene('& local x = hero.ann.greet and hero.ann:greet("x")', "{x}")],
    ["`and` into a store", lines("store x: any = nil") + HERO + inScene('& x = hero.ann.greet and hero.ann:greet("x")')],
    ["a story line", HERO + inScene('{if hero.ann.greet then hero.ann:greet("x") else "a"}')],
    ["a choice", HERO + inScene("choose", '  * Greet {if hero.ann.greet then hero.ann:greet("x") else "a"}', '    {hero.ann.greet and hero.ann:greet("x")}', "    if hero.ann.act then", "      & hero.ann.act()", "    end", "  * Leave", "    Bye.", "end")],
    ["what a function gives", lines("function pick(): any", "  return 5", "end") + inFunction("", "local f = pick()", "if f then", "  f()", "end")],
    ["`and` in a function", inFunction("f: any", "local x = f and f()", "return x")],
    ["a method of an any", inFunction("t: any", "if t.go then", "  t:go()", "end")],
    ["a store", lines("store f: any = nil") + inScene("if f then", "  & f()", "end")],
    ["a parameter", inFunction("f: any", "if f then", "  f()", "end")],
    ["a parameter without a type", inFunction("f", "if f then", "  f()", "end")],
    ["a local", inFunction("", "local f: any = nil", "if f then", "  f()", "end")],
    ["a cast", inFunction("u: unknown", "local f = u :: any", "if f then", "  f()", "end")],
    ["a field of an any", inFunction("t: any", "if t.a.greet then", '  t.a:greet("x")', "end")],
    ["a field typed any", inFunction("t: { act: any }", "if t.act then", "  t.act()", "end")],
    ["an item of a table of any", inFunction("t: { [string]: any }", "for _, f in t do", "  if f then", "    f()", "  end", "end")],
    ["an optional any", inFunction("f: any?", "if f then", "  f()", "end")],
    ["a function inside the test", inFunction("f: any", "if f then", "  local function inner()", "    f()", "  end", "  inner()", "end")],
  ])("%s", async (_, text) => {
    expect(await bothModes(text)).toEqual(SILENT);
  });

  test.each([
    "if f ~= nil then",
    "while f do",
    "if not (not f) then",
    'if type(f) == "function" then',
    'if type(f) == "table" then',
    'if type(f) ~= "number" then',
    'if f and type(f) ~= "string" then',
  ])("where the test is `%s`", async (head) => {
    expect(await bothModes(inFunction("f: any", head, "  f()", "end"))).toEqual(SILENT);
  });

  test("after a test that returns", async () => {
    expect(await bothModes(inFunction("f: any", "if not f then", "  return", "end", "f()"))).toEqual(SILENT);
  });

  test.each(["f or g", "f or 5", "f or function(n: number) end"])("where `%s` gives it", async (value) => {
    expect(await bothModes(inFunction("f: any, g: any", `local h = ${value}`, 'h("a")'))).toEqual(SILENT);
  });
});

test("a method of an any with a default may be called", async () => {
  expect(await bothModes(inFunction("t: any", 'local name = t[1] or "Ann"', "print(name:sub(1, 2))"))).toEqual(SILENT);
});

describe("what such a call gives is any", () => {
  test.each([
    ["one value", ["local x = f()", "local n: number = x", "x.a = 5", "x.a.b += 1", "print(x:go(), #x, x + 1)"]],
    ["the second value", ["local _, x = f()", "x.a = 5", "print(#x)"]],
    ["the result of its result", ["f()()", "f().x()"]],
  ])("%s", async (_, body) => {
    expect(await bothModes(inFunction("f: any", "if f then", ...body.map((line) => `  ${line}`), "end"))).toEqual(SILENT);
  });

  test("through the result of a function", async () => {
    const made = lines("function made(f: any)", "  if f then", "    return f()", "  end", "  return nil", "end");
    expect(await bothModes(made + inFunction("", "local x = made(5)", "if x then", "  x.name = 3", "  x()", "end"))).toEqual(SILENT);
  });

  test("with `and` and `or`", async () => {
    expect(await bothModes(inFunction("f: any", "local x = f and f()", "print(x.a)", "local y = f and f() or {}", "y.a = 5"))).toEqual(SILENT);
  });

  test("and its arguments learn nothing from it", async () => {
    const using = (head: string) => inFunction("f: any, x", head, "  f(x)", "end", "x()", "for k in x do", "  print(k)", "end");
    expect(await bothModes(using("if f then"))).toEqual(SILENT);
    expect((await readFresh(STRICT + inFunction("f: any, x¦", "if f then", "  f(x)", "end"))).type).toMatchObject({ type: "(any, unknown) -> ()" });
  });

  test("in completions", async () => {
    const { entries } = await sparkdownCompletions(inFunction("f: any", "if f then", "  local r = { a = f() }", "  r.¦", "end"));
    expect(entries["a"]).toMatchObject({ type: "any" });
  });

  test("and the tested value is any where its type is shown", async () => {
    expect((await readFresh(STRICT + inFunction("f: any", "if f then", "  f¦()", "end"))).type).toMatchObject({ status: "ok", type: "any" });
  });
});

describe("a wrong call keeps its warning in `strict`", () => {
  test.each([
    ["a tested number", "n: number?", ["if n then", "  n()", "end"], ["n: Cannot call a value of type number"]],
    ["a number or a string", "n: number | string", ["n()"], ["n: Cannot call a value of type number in union:"]],
    ["a number or a function", "n: (number | (() -> ()))?", ["if n then", "  n()", "end"], ["n: Cannot call a value of type number in union:"]],
    ["one of two functions", "n: ((number) -> ()) | ((string) -> ())", ["n(1)"], ["n: Cannot call a value of the union type:"]],
    ["an unknown value", "u: unknown", ["if u then", "  u()", "end"], ["u: Cannot call a value of type ~(false?)"]],
    ["a function that may be nil", "f: (() -> ())?", ["f()"], ["f: Value of type '(() -> ())?' could be nil"]],
    ["an argument of a tested function", "f: ((number) -> ())?", ["if f then", '  f("a")', "end"], [`"a": Expected this to be 'number', but got 'string'`]],
    ["an argument that is wrong by itself", "f: any", ["if f then", "  f(-{})", "end"], ["-{}: Operator '-' could not be applied to operand of type {  }; there is no corresponding overload for __unm", "-{}: Expected this to be 'number', but got '{  }'"]],
  ])("%s", async (_, params, body, expected) => {
    expect(await bothModes(inFunction(params, ...body))).toEqual({ strict: expected, default: [] });
  });

  test("a definition's number", async () => {
    expect(await reports(STRICT + HERO + inScene("if hero.ann.power then", "  & hero.ann.power()", "end"))).toEqual(["hero.ann.power: Cannot call a value of type number"]);
  });
});

test("an edit of the value's type is followed", async () => {
  const session = livingSession({ [MAIN]: STRICT + inFunction("f: any", "if f then", "  f()", "end") });
  expect((await session.step()).found).toEqual([]);
  session.edit(MAIN, "f: any", "f: number?");
  expect((await session.step()).found).toEqual(["f: Cannot call a value of type number"]);
  session.edit(MAIN, "f: number?", "f: any?");
  expect((await session.step()).found).toEqual([]);
});
