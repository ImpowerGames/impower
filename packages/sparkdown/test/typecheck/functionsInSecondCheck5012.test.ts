import { describe, expect, test } from "vitest";
import { undeclaredKey } from "../missingNames";
import { inScene, livingSession, newSessionReports, reports, STRICT } from "./typeReports";
import { lines, MAIN } from "./undeclaredPropertyReports";

const LIMIT = 240_000;
const MODES = { "the default mode": "", strict: STRICT };

const KINDS = lines("define hero {", "  power = 1", "}", "define hero.ann {}", "define foe {", "  size = 1", "  n: number = 1", "  go()", "  end", "}", "define foe.rat {}");
const SHARED = lines("type H = hero", "store kept: any = nil", "function use(...)", "  return 1", "end", "function keep(f)", "  kept = f", "  return 1", "end");
const HI = inScene("Hi.");
const FORMS = "|one=>1|other=>2";
const ofH = `(plural(h.powr)${FORMS})`;

const indented = (body: readonly string[]) => body.map((line) => `  ${line}`);
const func = (header: string, ...body: string[]) => lines(`function outer(${header})`, ...indented(body), "end") + HI;
const box = (...body: string[]) => lines("define box {", ...indented(body), "}") + HI;

const missing = (key: string, table: string, near?: string) => `${key}: ${undeclaredKey(key, table, near)}`;
const powr = missing("powr", "hero", "power");
const ofAnn = missing("powr", "ann", "power");
const size = missing("size", "ann");

const undeclared = (found: readonly string[]) => found.filter((report) => report.includes("undeclared-key"));

describe.each(Object.entries(MODES))("an alternator in a function outside every scene, in %s (I-5010)", { timeout: LIMIT }, (_mode, head) => {
  const found = async (script: string) => undeclared(await reports(head + KINDS + SHARED + script));

  test.each<[string, string, string[]]>([
    ["a parameter with a kind", func("h: hero", `return ${ofH}`), [powr]],
    ["a parameter with an alias", func("h: H", `return ${ofH}`), [powr]],
    ["a local", func("", "local h = hero.ann", `return ${ofH}`), [ofAnn]],
    ["the subject and the arms of a statement", func("h: hero", "match h.powr", "| 1 => use(h.powr)", "| other => use(2)", "end"), [powr, powr]],
    ["a string", func("h: hero", `return "a {plural(h.powr)${FORMS}}"`), [powr]],
    ["a loop's variable", func("h: hero", "for _, k in { h } do", `  use((plural(k.powr)${FORMS}))`, "end"), [powr]],
    ["a nested function", func("", "return function(h: hero)", `  return ${ofH}`, "end"), [powr]],
    ["a function in a store's table", lines("store box = {", "  f = function(h: hero)", `    return ${ofH}`, "  end", "}") + HI, [powr]],
    ["a definition's function value", box("f = function(self, h: hero)", `  return ${ofH}`, "end"), [powr]],
    ["a definition's method", box("f(h: hero)", `  return ${ofH}`, "end"), [powr]],
    ["a definition's `function` member", box("function f(h: hero)", `  return ${ofH}`, "end"), [powr]],
    ["a function in a block of a definition", box("inner {", "  f = function(self, h: hero)", `    return ${ofH}`, "  end", "}"), [powr]],
    ["a function in an annotated property", box("f: any = function(self, h: hero)", `  return ${ofH}`, "end"), [powr]],
    ["a definition's function in a function", func("", "define foe.big {", "  go(h: hero)", `    return ${ofH}`, "  end", "}"), [powr]],
    ["a definition's function that reads a local around it", func("", "local h = hero.ann", "define foe.big {", "  go()", `    return ${ofH}`, "  end", "}"), [ofAnn]],
  ])("reports a misspelt name once for %s", async (_place, script, expected) => {
    expect(await found(script)).toEqual(expected);
  });

  test.each([
    ["right names", func("h: hero", `return (plural(h.power)${FORMS})`) + box("f(h: hero)", `  return (plural(h.power)${FORMS})`, "end")],
    ["a local of an arm", func("h: hero", "return (cycle | local h = foe.rat use(h.size) | 2 end)")],
    ["a parameter of a function in an arm", func("h: hero", "return (cycle | (function(h) return h.size end)(foe.rat) | 2 end)")],
    ["a parameter of a nested function", func("h: hero", "return function(h)", `  return (plural(h.size)${FORMS})`, "end")],
    ["the `self` of a method", func("", "local self = hero.ann", "local t = { size = 1 }", "function t:m()", `  return (plural(self.size)${FORMS})`, "end", "return t:m()")],
    ["the `self` of a definition's method", box("size = 1", "f()", `  return (plural(self.size)${FORMS})`, "end")],
    ["a parameter of a definition's function with the name of a local around it", func("", "local h = hero.ann", "define foe.big {", "  go(h: foe)", `    return (plural(h.size)${FORMS})`, "  end", "}")],
    ["a local that an earlier alternator assigned", func("", "local v = hero.ann", "local x = cycle | (function() v = foe.rat; return 1 end)() | 2 end", "use(v.size)", `return (plural(v.size)${FORMS})`)],
  ])("reports nothing for %s", async (_what, script) => {
    expect(await found(script)).toEqual([]);
  });
});

const marked = (body: readonly string[]) => body.map((line) => (/^\s*(?:end|if|while|for|repeat|until|elseif|else|There)\b/.test(line) ? line : line.replace(/^( *)/, "$1& ")));

const TURNS = "function() v = foe.rat; return 1 end";

const CHANGED: Record<string, readonly string[]> = {
  "a function value": ["local v = hero.ann", `local f = ${TURNS}`, "f()", "use(v.size)"],
  "a local function": ["local v = hero.ann", "local function f() v = foe.rat end", "f()", "use(v.size)"],
  "a function in a table": ["local v = hero.ann", `local t = { f = ${TURNS} }`, "t.f()", "use(v.size)"],
  "a method of a table": ["local v = hero.ann", "local t = {}", "function t:m() v = foe.rat end", "t:m()", "use(v.size)"],
  "a function in a store": ["local v = hero.ann", `kept = ${TURNS}`, "kept()", "use(v.size)"],
  "a function that a function returns": ["local v = hero.ann", `local f = function() return ${TURNS} end`, "f()()", "use(v.size)"],
  "a function given to another": ["local v = hero.ann", `pcall(${TURNS})`, "use(v.size)"],
  "a function in an arm": ["local v = hero.ann", `local f = cycle | ${TURNS} | nil end`, "v = hero.ann", "f()", "use(v.size)"],
  "a function called where it is written": ["local v = hero.ann", `use((${TURNS})())`, "use(v.size)"],
  "a function that also reads the local": ["local v = hero.ann", "local f = function() v = foe.rat; return v.size end", "f()"],
  "another function that reads the local": ["local v = hero.ann", "local g = function() return v.size end", `local f = ${TURNS}`, "f()", "g()"],
  "a call after the local was assigned again": ["local v = hero.ann", `local f = ${TURNS}`, "v = hero.ann", "f()", "use(v.size)"],
  "a call in a block": ["local v = hero.ann", "if kept then", `  local f = ${TURNS}`, "  f()", "end", "use(v.size)"],
  "a function made at the end of a loop": ["local v = hero.ann", "local f = nil", "while kept do", "  if f then", "    f()", "    use(v.size)", "  end", `  f = ${TURNS}`, "end"],
  "a loop's variable": ["for _, v in { hero.ann } do", `  keep(${TURNS})`, "  kept()", "  use(v.size)", "end"],
  "the condition after `until`": ["repeat", "  local v = hero.ann", "until (function() v = foe.rat; return v.size end)() == 1"],
  "one function in each branch of an `if`": ["local v = hero.ann", "if kept then", `  local f = ${TURNS}`, "  f()", "elseif use() then", `  local f = ${TURNS}`, "  f()", "  use(v.size)", "else", `  local g = ${TURNS}`, "  g()", "  use(v.size)", "end"],
  "a second function below a branch that returns": ["local v = hero.ann", "if kept then", `  local f = ${TURNS}`, "  f()", "  do return end", "end", `local g = ${TURNS}`, "g()", "use(v.size)"],
  "a function that assigns itself": ["local v = foe.rat", "local function f() f = nil end", "f()", "use(v.size)"],
};

describe.each(Object.entries(MODES))("a local that a called function assigns, in %s (I-5011)", { timeout: LIMIT }, (_mode, head) => {
  const found = async (script: string, files?: Record<string, string>) => undeclared(await reports(head + KINDS + SHARED + script, files));

  test.each(Object.entries(CHANGED))("is not held to its earlier type after %s", async (_what, body) => {
    expect(await found(func("", ...body))).toEqual([]);
    expect(await found(inScene(...marked(body), "Hi."))).toEqual([]);
    expect(await found(box("f()", ...indented(body), "end"))).toEqual([]);
  });

  test.each([
    ["the ticket's scene", inScene("& local v = hero.ann", `& local f = ${TURNS}`, "& f()", "& use(v.size)", "There {v.size}.")],
    ["a function in a line's braces", inScene("& local v = hero.ann", `There {keep(${TURNS})}.`, "& v = hero.ann", "& kept()", "There {v.size}.")],
    ["one function in each arm of a match", func("", "local v = hero.ann", "match kept", "| 1 =>", `  local f = ${TURNS}`, "  f()", "| other =>", `  local g = ${TURNS}`, "  g()", "  use(v.size)", "end")],
    ["one function in each option", inScene("& local v = hero.ann", "choose", "  * One", `    & keep(${TURNS})`, "  * Two", "    & v = hero.ann", `    & keep(${TURNS})`, "    & kept()", "    There {v.size}.", "end")],
    ["one method of a definition in each branch", func("", "local v = hero.ann", "if kept then", "  define foe.big {", "    go()", "      v = foe.rat", "    end", "  }", "  foe.big:go()", "else", "  define foe.huge {", "    go()", "      v = foe.rat", "    end", "  }", "  foe.huge:go()", "  use(v.size)", "end")],
    ["a function in a line's braces at the end of a loop", inScene("& local v = hero.ann", "while kept do", "  if use() then", "    & kept()", "    & use(v.size)", "    There {v.size}.", "  end", `  There {keep(${TURNS})}.`, "end")],
    ["a function in an arm in a line's braces", inScene("& local v = hero.ann", `There {cycle | keep(${TURNS}) | 2 end}.`, "& v = hero.ann", "& kept()", "There {v.size}.")],
    ["a function in an arm in a line's braces in a loop", inScene("& local v = hero.ann", "while use() do", "  & use(v.size)", `  There {cycle | keep(${TURNS}) | 2 end}.`, "end")],
    ["a function in a line's braces in a loop in a loop", inScene("& local v = hero.ann", "for i = 1, 2 do", "  & use(v.size)", "  while kept do", `    There {keep(${TURNS})}.`, "  end", "end")],
    ["a function in an option", inScene("& local v = hero.ann", "choose", "  * One", `    & keep(${TURNS})`, "  * Two", "    & v = hero.ann", "    & kept()", "    There {v.size}.", "end", "There {v.size}.")],
    ["a function in an arm of the story", inScene("& local v = hero.ann", "cycle", "  |", `    & keep(${TURNS})`, "    There {v.size}.", "  |", "    Hi.", "end", "& kept()", "There {v.size}.")],
    ["a definition's method in a function", func("", "local v = hero.ann", "define foe.big {", "  go()", "    v = foe.rat", "  end", "}", "foe.big:go()", "use(v.size)", "v = hero.ann", "foe.big:go()", "define foe.huge {", "  n: number = v.size", "  go()", "    return v.size", "  end", "}", "return v.size")],
    ["a local function that assigns it, also through a definition", func("", "local v = hero.ann", "local function g()", "  v = hero.ann", "  define foe.big {", "    go()", "      v = foe.rat", "    end", "  }", "  foe.big:go()", "end", "g()", "use(v.size)")],
    ["a definition's method in a function of a scene", inScene("& local v = hero.ann", "& local g = function()", "  define foe.big {", "    go()", "      v = foe.rat", "    end", "  }", "  foe.big:go()", "end", "& g()", "& use(v.size)", "There {v.size}.")],
    ["a function in a store's table", lines("store t = {", "  f = function()", "    local v = hero.ann", `    local g = ${TURNS}`, "    g()", "    return v.size", "  end", "}") + HI],
    ["a function in a handler", lines("override layout main {", `  button "Go" @click={ local v = hero.ann local g = ${TURNS} g() use(v.size) }`, "}") + HI],
  ])("is not held to its earlier type for %s", async (_what, script) => {
    expect(await found(script)).toEqual([]);
  });

  test.each<[string, string[], string[]]>([
    ["an annotated property", [`declare turn: any = ${TURNS}`], ["foe.big.turn()"]],
    ["the table of an annotated property", [`declare turns: any = { one = ${TURNS} }`], ["foe.big.turns.one()"]],
    ["an annotated property beside a method that reads the local", [`declare turn: any = ${TURNS}`, "go()", "  return v.size", "end"], ["foe.big:go()"]],
    ["a method beside an annotated property that reads the local", ["go()", "  v = foe.rat", "end", "declare read: any = function() return v.size end"], ["foe.big:go()"]],
    ["an annotated property, called where it is written,", [`declare turned: any = (${TURNS})()`], []],
    ["an arm of an annotated property", [`declare turned: any = cycle | (${TURNS})() | 2 end`], []],
    ["a property, called where it is written,", [`n = (${TURNS})()`], []],
    ["an arm of a property", [`n = cycle | (${TURNS})() | 2 end`], []],
    ["a definition in a method", ["go()", "  define foe.small {", `    declare turned: any = (${TURNS})()`, "    go()", "      v = foe.rat", "    end", "  }", "end"], ["v = hero.ann", "foe.big:go()"]],
  ])("is not held to its earlier type after a function in %s of a definition", async (_what, body, after) => {
    const define = ["define foe.big {", ...indented(body), "}", ...after];
    expect(await found(func("", "local v = hero.ann", ...define, "return v.size"))).toEqual([]);
    expect(await found(box("f()", ...indented(["local v = hero.ann", ...define, "return v.size"]), "end"))).toEqual([]);
    expect(await found(inScene("& local v = hero.ann", "& local g = function()", ...indented(define), "end", "& g()", "There {v.size}."))).toEqual([]);
  });

  test.each([
    ["an annotated property", "declare turned: any = cycle | v = foe.rat | 2 end"],
    ["a property", "n = cycle | v = foe.rat | 2 end"],
  ])("is not held to its earlier type after an arm of %s of a definition assigns it", async (_what, property) => {
    const define = ["define foe.big {", `  ${property}`, "}"];
    expect(await found(func("", "local v = hero.ann", ...define, "return v.size"))).toEqual([]);
    expect(await found(func("", "local v = hero.ann", "while kept do", "  use(v.size)", ...indented(define), "end"))).toEqual([]);
  });

  test("keeps the type of a local that only a definition beside it assigns under the same name", async () => {
    const other = ["local function other()", "  local v = hero.ann", "  define foe.big {", `    declare turned: any = (${TURNS})()`, "    go()", "      v = foe.rat", "    end", "  }", "end"];
    expect(await found(func("", "local v = hero.ann", ...other, "return v.powr"))).toEqual([ofAnn]);
  });

  const BIG = ["define foe.big {", "  go()", "    return v.size", "  end", "}", "foe.big:go()"];
  const IN_FUNCTION = ["& local g = function()", ...indented(BIG), "end", "& g()"];

  test.each<[string, string[]]>([
    ["a line's braces keep a function above it", [`There {keep(${TURNS})}.`, ...IN_FUNCTION]],
    ["a line's braces below it keep a function", [...IN_FUNCTION, `There {keep(${TURNS})}.`]],
    ["a line's braces keep a function below it in a loop", ["while use() do", ...indented(IN_FUNCTION), `  There {keep(${TURNS})}.`, "end"]],
    ["an arm in a line's braces keeps a function", [`There {cycle | keep(${TURNS}) | 2 end}.`, "& v = hero.ann", ...IN_FUNCTION]],
    ["a line's braces assign the local", ["There {cycle | v = foe.rat | 2 end}.", ...IN_FUNCTION]],
    ["two options assign the local", ["choose", "  * One", "    & v = foe.rat", "  * Two", "    & v = hero.ann", "end", ...IN_FUNCTION]],
    ["the scene's own line keeps a function", [`& keep(${TURNS})`, ...IN_FUNCTION]],
  ])("is not held to its earlier type in a definition's method, where %s", async (_what, body) => {
    expect(await found(inScene("& local v = hero.ann", ...body))).toEqual([]);
  });

  test("is not held to its earlier type at the top level of a file, beside a `store` and written types", async () => {
    const top = lines("& local v = hero.ann", `& local f = ${TURNS}`, "& f()", "& use(v.size)");
    expect(await found(top + HI)).toEqual([]);
    expect(await found(lines("store first: number = 1", "store last = {}") + top + lines("store more: number = 2") + HI)).toEqual([]);
  });

  test("is not held to its earlier type in a `.sdm` file that a script runs", async () => {
    const file = "inmemory:///more.sdm";
    const text = lines("local v = hero.ann", `local g = ${TURNS}`, "print(hero.ann.powr, g())", "print(v.size)");
    const session = await newSessionReports({ [MAIN]: head + KINDS + lines("run more") + HI, [file]: text });
    expect(undeclared(session[file]!)).toEqual([ofAnn]);
  });

  test.each<[string, readonly string[], string[]]>([
    ["no function assigns", ["local v = hero.ann", "local f = function() return v end", "f()", "use(v.powr)"], [ofAnn]],
    ["a function reads before one assigns it", ["local v = hero.ann", "use(v.size)", `local f = ${TURNS}`, "f()"], [size]],
    ["has a written type", ["local v: hero = hero.ann", "local f = function() v = hero.ann end", "f()", "use(v.powr)"], [powr]],
    ["is assigned after a function that was called where it is written", ["local v = hero.ann", `use((${TURNS})())`, "v = hero.ann", "use(v.powr)"], [ofAnn]],
    ["has the name of a function's own local", ["local v = hero.ann", "local f = function() local v = 1; v = foe.rat; return v end", "f()", "use(v.powr)"], [ofAnn]],
    ["has the name of a function's parameter", ["local v = hero.ann", "local f = function(v) v = foe.rat; return v end", "f()", "use(v.powr)"], [ofAnn]],
    ["stands around one that a function assigns", ["local v = hero.ann", "if kept then", "  local v = hero.ann", `  keep(${TURNS})`, "  use(v.size)", "end", "use(v.powr)"], [ofAnn]],
  ])("keeps the type of a local that %s", async (_what, body, expected) => {
    expect(await found(func("", ...body))).toEqual(expected);
    expect(await found(inScene(...marked(body), "Hi."))).toEqual(expected);
  });

  test("keeps the type of a local that a loop declares, for a line above a function in braces", async () => {
    expect(await found(inScene("while kept do", "  & local v = hero.ann", "  There {v.powr}.", `  There {keep(${TURNS})}.`, "  There {v.size}.", "end"))).toEqual([ofAnn]);
  });

  test("keeps the type of a local for a line above the function", async () => {
    expect(await found(inScene("& local v = hero.ann", "There {v.powr}.", `& keep(${TURNS})`, "There {v.size}."))).toEqual([ofAnn]);
  });

  test("follows edits of the function, of its place and of the local", async () => {
    const session = livingSession({ [MAIN]: head + KINDS + SHARED + func("", "local v = hero.ann", `local f = ${TURNS}`, "f()", "use(v.size)", `return (plural(v.powr)${FORMS})`) });
    expect(undeclared((await session.step()).found)).toEqual([]);
    const steps: [from: string, to: string, expected: string[]][] = [
      [TURNS, "function() return v end", [ofAnn, size]],
      ["function() return v end", "function() local v = foe.rat; return v end", [ofAnn, size]],
      ["function() local v = foe.rat; return v end", `(${TURNS})()`, []],
      [`local f = (${TURNS})()`, "local f = use", [ofAnn, size]],
      ["v.powr", "v.power", [size]],
      ["use(v.size)", `use(${TURNS}, v.size)`, []],
    ];
    for (const [from, to, expected] of steps) {
      session.edit(MAIN, from, to);
      expect(undeclared((await session.step()).found).sort()).toEqual([...expected].sort());
    }
  });
});
