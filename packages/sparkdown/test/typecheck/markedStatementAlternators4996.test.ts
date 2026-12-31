import { describe, expect, test } from "vitest";
import { undeclaredKey } from "../missingNames";
import { inScene, livingSession, reports, STRICT } from "./typeReports";
import { lines, MAIN } from "./undeclaredPropertyReports";

const LIMIT = 240_000;
const MODES = { "the default mode": "", strict: STRICT };

const KINDS = lines("define hero {", "  power = 1", "  greet(who)", "    return who", "  end", "}", "define hero.ann {}", "define foe {", "  size = 1", "}", "define foe.rat {}");
const SHARED = lines("type H = hero", "function use(...)", "  return 1", "end");
const HI = inScene("Hi.");
const FORMS = `|one=>1|other=>2`;
const TURNS_FOE = "(function() v = foe.rat; return 1 end)()";

const METHOD = ["& local f = function()", "  local t = { size = 1 }", "  function t:m()", `    return (plural(self.size)${FORMS})`, "  end", "  return t:m()", "end"];

const scene = (header: string, ...body: string[]) => lines(`scene two(${header})`, ...body.map((line) => `  ${line}`), "end");
const missing = (key: string, near: string, table = "hero") => `${key}: ${undeclaredKey(key, table, near)}`;
const ofAnn = missing("powr", "power", "ann");
const powr = missing("powr", "power");
const gret = missing("gret", "greet");
const ofGret = (table: string) => `gret: ${undeclaredKey("gret", table)}`;
const siez = missing("siez", "size", "foe");
const ofH = `plural(h.powr)${FORMS}`;

describe.each(Object.entries(MODES))("a misspelt name inside an alternator in a scene's marked statement, in %s (I-4996)", { timeout: LIMIT }, (_mode, head) => {
  const found = (...parts: string[]) => reports(head + KINDS + SHARED + parts.join("") + HI);

  test.each<[string, string, string[]]>([
    ["a parameter with a kind", scene("h: hero", `& local x = ${ofH}`), [powr]],
    ["a parameter with an alias", scene("h: H", `& local x = ${ofH}`), [powr]],
    ["a definition", scene("h: H", `& local x = plural(hero.ann.powr)${FORMS}`), [ofAnn]],
    ["a definition and a parameter together", scene("h: H", `& local x = plural(hero.ann.powr + h.gret)${FORMS}`), [ofAnn, gret]],
    ["a local of the scene", scene("", "& local h = hero.ann", `& local x = ${ofH}`), [ofAnn]],
    ["the variable of a loop", scene("h: H", "for _, k in { h } do", `  & local x = plural(k.powr)${FORMS}`, "end"), [powr]],
    ["an assignment", scene("h: H", "& local x = 1", `& x = ${ofH}`, `& x += ${ofH}`), [powr, powr]],
    ["a call's argument", scene("h: H", `& use(1, (${ofH}), h.gret)`), [powr, gret]],
    ["a statement that gives its local the same name", scene("h: H", `& local h = ${ofH}`), [powr]],
    ["a statement that assigns the local it reads", scene("", "& local h = hero.ann", `& h = ${ofH}`), [ofAnn]],
    ["the subject and the arms of a `match`", scene("h: H", "& local x = match h.powr | 1 => h.gret | other => 2 end"), [powr, gret]],
    ["the arms of a `cycle`, a `chain` and a `shuffle`", scene("h: H", "& local x = cycle | h.powr | 2 end", "& local y = chain | h.powr | 2 end", "& local z = shuffle | 1 | h.gret end"), [powr, powr, gret]],
    ["an alternator in an arm", scene("h: H", "& local x = cycle | match h.powr | 1 => h.gret | other => 1 end | 2 end"), [powr, gret]],
    ["strings, in an arm and around an alternator", scene("h: H", `& local x = cycle | "a {h.powr}" | 2 end`, `& local y = "b {plural(h.gret)${FORMS}} {h.powr}"`), [powr, powr, gret]],
    ["a table and an `if` expression", scene("h: H", `& local x = { a = (${ofH}), if h.power == 1 then (plural(h.gret)${FORMS}) else 1 }`), [powr, gret]],
    ["a statement that is an alternator", scene("h: H", "& match h.powr | 1 => use(h.gret) | other => use(2) end", `& cycle | local z = (${ofH}) use(z) | use(h.gret) end`), [powr, powr, gret, gret]],
    ["the conditions of an `if`", scene("h: H", `if (${ofH}) == 1 then`, "  Hi.", `elseif (plural(h.gret)${FORMS}) == 1 then`, "  Ho.", "end"), [powr, gret]],
    ["the headers of loops", scene("h: H", `while (${ofH}) == 1 do`, "  Hi.", "end", `for i = 1, (plural(h.gret)${FORMS}) do`, "  Hi.", "end"), [powr, gret]],
    ["a condition after `until`", scene("", "repeat", "  & local h = hero.ann", `until (${ofH}) == 1`), [ofAnn]],
    ["an arm and an option of the story", scene("h: H", "cycle", "  |", `    & local x = ${ofH}`, "end", "choose", "  * Buy", `    & local y = plural(h.gret)${FORMS}`, "end"), [powr, gret]],
    ["a branch", scene("h: H", "Hi.", "branch b(k: hero)", `  & local x = plural(k.powr)${FORMS}`, `  & local y = plural(h.gret)${FORMS}`, "end", "-> b(h)"), [powr, gret]],
    ["a function's own parameter and the scene's", scene("h: H", `& local f = function(k: foe) return (plural(k.siez)${FORMS}) + (${ofH}) end`), [siez, powr]],
    ["a named function's parameter and the scene's", scene("h: H", `& local function f(k: foe) return (plural(k.siez)${FORMS}) + (${ofH}) end`), [siez, powr]],
    ["the scene's `self` in a function without its own", scene("self: hero", `& local f = function() return (plural(self.powr)${FORMS}) end`), [powr]],
    ["blocks of a function", scene("h: H", "& local f = function(k: foe)", "  if k.size == 1 then", `    return (plural(k.siez)${FORMS})`, "  end", "  for _, m in { h } do", `    use((plural(m.powr)${FORMS}))`, "  end", "  return 1", "end"), [siez, powr]],
    ["the scene's local beside a function with a parameter of its name", scene("h: H", "& local x = cycle | (function(h) return h end)(1) | h.powr end"), [powr]],
    ["several lines", scene("h: H", "& local x = (", `  ${ofH}`, ")"), [powr]],
    ["an optional value after a test", scene("h: hero?", `& local x = h and (${ofH})`), [powr]],
  ])("is reported once for %s", async (_place, script, expected) => {
    expect((await found(script)).sort()).toEqual([...expected].sort());
  });

  test.each([
    ["right names", scene("h: H", `& local x = plural(h.power)${FORMS}`, "& x = match h.power | 1 => h:greet(1) | other => hero.ann.power end", `& use((cycle | "x {h.power}" | h.power end))`)],
    ["a parameter of a function", scene("h: H", `& local f = function(h) return (plural(h.size)${FORMS}) end`)],
    ["a parameter of a function, with a kind", scene("h: H", `& local f = function(h: foe) return (plural(h.size)${FORMS}) end`)],
    ["a parameter of a function, with a kind's name", scene("h: H", `& local f = function(hero) return (plural(hero.size)${FORMS}) end`)],
    ["a parameter of a function in a condition", scene("h: H", `if (function(h) return (plural(h.size)${FORMS}) end)(foe.rat) == 1 then`, "  Hi.", "end")],
    ["a parameter of a function in an arm", scene("h: H", `& local x = cycle | (function(h) return (plural(h.size)${FORMS}) end)(foe.rat) | 2 end`)],
    ["the `self` of a method, beside a parameter of the scene with that name", scene("self: hero", ...METHOD)],
    ["the `self` of a method, beside a local of the scene with that name", scene("", "& local self = hero.ann", ...METHOD)],
    ["the `self` of a method in an arm", scene("self: hero", "& local x = cycle | (function()", "  local t = { size = 1 }", "  function t:m()", `    return (plural(self.size)${FORMS}) + self.size`, "  end", "  return t:m()", "end)() | 2 end")],
    ["the name of a function, beside a parameter of the scene with that name", scene("h: H", `& local function h() return (plural(h.size)${FORMS}) end`)],
    ["the locals of a function's blocks", scene("h: H", "& local f = function()", "  for _, h in { foe.rat } do", `    use((plural(h.size)${FORMS}))`, "  end", "  repeat", "    local h = foe.rat", `  until (plural(h.size)${FORMS}) == 1`, "end")],
    ["a function in a condition after `until`", scene("h: H", "repeat", "  & local h = foe.rat", `until (function(k) return (plural(h.size)${FORMS}) end)(1) == 1`)],
    ["a local of an arm", scene("h: H", "& local x = cycle | local h = foe.rat use(h.size) | 2 end")],
    ["a local of an arm in a condition", scene("h: H", "if (cycle | local h = foe.rat use(h.size) | 2 end) then", "  Hi.", "end")],
    ["a local of an arm, with a kind's name", scene("h: H", "& local x = cycle | local hero = foe.rat use(hero.size) | 2 end")],
    ["a local of an arm in a string", scene("h: H", `& local x = "a {cycle | local h = foe.rat use(h.size) | 2 end}"`)],
    ["the variables of a loop, read in its header", scene("h: foe", `for _, h in { hero.ann, (plural(h.size)${FORMS}) } do`, "  Hi.", "end")],
    ["a local of the scene with a kind's name", scene("h: H", "& local hero = foe.rat", `& local x = plural(hero.size)${FORMS}`)],
    ["a local that an earlier statement assigned", scene("", "& local v = hero.ann", "& v = foe.rat", `& local x = plural(v.size)${FORMS}`)],
    ["a local that an earlier alternator assigned", scene("", "& local v = hero.ann", `& local x = cycle | ${TURNS_FOE} | 2 end`, `& local y = plural(v.size)${FORMS}`, "& use(v.size)", "There {v.size}.")],
    ["a local that an earlier part of the statement assigned", scene("", "& local v = hero.ann", `& use((cycle | ${TURNS_FOE} | 2 end), (plural(v.size)${FORMS}), v.size)`)],
    ["a local that a condition assigned", scene("", "& local v = hero.ann", "if 1 == 2 then", "  Hi.", `elseif (cycle | ${TURNS_FOE} | nil end) then`, "  There {v.size}.", "else", "  & use(v.size)", "end", "& use(v.size)")],
    ["a value of two kinds", scene("h: hero | foe", `& local x = plural(h.power)${FORMS}`, "& local y = match 1 | 1 => h.size end")],
    ["an optional value after a test", scene("h: hero?", `& local x = h and (plural(h.power)${FORMS})`)],
    ["a parameter without a type", scene("h", `& local x = ${ofH}`)],
  ])("is not reported for %s", async (_what, script) => {
    expect(await found(script)).toEqual([]);
  });

  test("is not reported for a local of an arm in a function outside a scene, with a kind's name", async () => {
    const all = await found(lines("function g()", "  return (cycle | local hero = foe.rat use(hero.size) | 2 end)", "end"));
    expect(all.filter((report) => report.includes("undeclared"))).toEqual([]);
  });

  test("is reported again after the scene assigns the local that an alternator assigned", async () => {
    expect(await found(scene("", "& local v = hero.ann", `& local x = cycle | ${TURNS_FOE} | 2 end`, "& v = hero.ann", `& use((plural(v.powr)${FORMS}))`))).toEqual([ofAnn]);
  });

  test("follows edits of the subject, of an arm, of a function's parameter and of what an arm assigns", async () => {
    const session = livingSession({
      [MAIN]:
        head + KINDS + SHARED + scene("", "& local v = hero.ann", "& local x = match v.powr | 1 => 1 | other => v.power end", `& local f = function(k: hero) return (plural(v.gret)${FORMS}) end`) + HI,
    });
    const greetOfV = missing("gret", "greet", "ann");
    expect((await session.step()).found).toEqual([ofAnn, greetOfV]);
    const steps: [from: string, to: string, expected: string[]][] = [
      ["match v.powr", "match v.power", [greetOfV]],
      ["other => v.power", "other => v.powr", [ofAnn, greetOfV]],
      ["other => v.powr", `other => ${TURNS_FOE}`, []],
      [`other => ${TURNS_FOE}`, "other => 2", [greetOfV]],
      ["function(k: hero)", "function(v: foe)", [ofGret("foe")]],
      ["function(v: foe)", "function(v)", []],
      ["function(v)", "function()", [greetOfV]],
      ["local v = hero.ann", "local v = foe.rat", [`power: ${undeclaredKey("power", "rat")}`, ofGret("rat")]],
    ];
    for (const [from, to, expected] of steps) {
      session.edit(MAIN, from, to);
      expect((await session.step()).found).toEqual(expected);
    }
  });
});

test("a misspelt name inside an alternator in a marked statement is not reported in `nocheck` (I-4996)", { timeout: LIMIT }, async () => {
  expect(await reports(lines("---", "typecheck: nocheck", "---") + KINDS + SHARED + scene("h: hero", `& local x = ${ofH}`) + HI)).toEqual([]);
});
