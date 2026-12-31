import { describe, expect, test } from "vitest";
import { undeclaredKey } from "../missingNames";
import { inScene, livingSession, reports, STRICT } from "./typeReports";
import { lines, MAIN } from "./undeclaredPropertyReports";

const LIMIT = 240_000;
const MODES = { "the default mode": "", strict: STRICT };

const HERO = lines("define hero {", "  power = 1", "  greet(who)", "    return who", "  end", "}", "define hero.ann {}");
const FOE = lines("define foe {", "  size = 1", "}", "define foe.rat {}");
const H = lines("type H = hero");
const TARGET = lines("scene target(n)", "  Hi.", "end");
const HI = inScene("Hi.");
const FORMS = `|one=>"is"|other=>"are"`;

const scene = (header: string, ...body: string[]) => lines(`scene two(${header})`, ...body.map((line) => `  ${line}`), "end");
const missing = (key: string, near: string, table = "hero") => `${key}: ${undeclaredKey(key, table, near)}`;
const ofAnn = missing("powr", "power", "ann");
const powr = missing("powr", "power");
const gret = missing("gret", "greet");

describe.each(Object.entries(MODES))("a misspelt name inside an alternator in a story line's braces, in %s (I-4988)", { timeout: LIMIT }, (_mode, head) => {
  const found = (...parts: string[]) => reports(head + HERO + FOE + H + TARGET + parts.join("") + HI);

  test.each<[string, string, string[]]>([
    ["the subject of a `plural`", scene("h: H", `There {plural(hero.ann.powr)${FORMS}} one.`), [ofAnn]],
    ["the subject of a `match`", scene("h: H", 'There {match hero.ann.powr | 1 => "is" | other => "are" end} one.'), [ofAnn]],
    ["an arm of a `cycle`", scene("h: H", "There {cycle | hero.ann.powr | 2 end} one."), [ofAnn]],
    ["an arm of a `chain` and of a `shuffle`", scene("h: H", "There {chain | h.powr | 2 end} {shuffle | 1 | h.gret end}."), [powr, gret]],
    ["the arms of a `match`", scene("h: H", "There {match 1 | 1 => h.powr | other => h.gret end}."), [powr, gret]],
    ["a parameter with a kind", scene("h: hero", `There {plural(h.powr)${FORMS}} one.`), [powr]],
    ["a parameter with an alias", scene("h: H", `There {plural(h.powr)${FORMS}} one.`), [powr]],
    ["a local of the scene", scene("", "& local h = hero.ann", `There {plural(h.powr)${FORMS}} one.`), [ofAnn]],
    ["the variable of a loop", scene("h: H", "for _, k in { h } do", `  There {plural(k.powr)${FORMS}} one.`, "end"), [powr]],
    ["a store's field", lines("store cfg = { size = 1 }") + scene("", `There {plural(cfg.siez)${FORMS}} one.`), [missing("siez", "size", "cfg")]],
    ["an alternator in an arm", scene("h: H", "There {cycle | match h.powr | 1 => h.gret | other => 1 end | 2 end}."), [powr, gret]],
    ["braces and a string in an arm", scene("h: H", `There {cycle | "a {h.powr}" | "b {plural(h.gret)${FORMS}}" end}.`), [powr, gret]],
    ["an alternator inside a larger expression", scene("h: H", `There {"x" .. (plural(h.powr)${FORMS})} {if h.gret then (plural(h.powr)${FORMS}) else 1}.`), [powr, powr, gret]],
    ["a method and an assignment in an arm", scene("h: H", "There {cycle | h:gret(1) | h.powr = 2 end}."), [powr, gret]],
    ["an option and a story block's arm", scene("h: H", "choose", `  * Buy {plural(h.powr)${FORMS}}`, "    Hi.", "end", "cycle", "  |", "    There {match h.gret | 1 => 1 end}.", "  |", "    Two.", "end"), [powr, gret]],
    ["several lines", scene("h: H", "There {", "  match h.powr", "    | 1 => h.gret", "    | other => 2", "  end", "}."), [powr, gret]],
    ["the same text twice, beside a plain read", scene("h: H", `There {plural(h.powr)${FORMS}} {plural(h.powr)${FORMS}} {h.powr}.`), [powr, powr, powr]],
    ["a function in the braces", scene("h: H", `There {(function() return (plural(hero.ann.powr)${FORMS}) end)()}.`), [ofAnn]],
    ["a subject that begins with a bracket", scene("h: H", "There {match (h).powr | 1 => 1 | other => (h).gret end}.", "match (hero.ann).powr", "  | 1 =>", "    Hi.", "end"), [ofAnn, powr, gret]],
  ])("is reported once for %s", async (_place, script, expected) => {
    expect((await found(script)).sort()).toEqual([...expected].sort());
  });

  test.each<[string, string, string[]]>([
    ["a definition", "(hero.ann).powr", [ofAnn]],
    ["a parameter", "(h).powr", [powr]],
    ["two brackets", "((h)).powr", [powr]],
    ["a cast", "(h :: H).powr", [powr]],
    ["a key in brackets", '(h)["powr"]', [`"powr": ${undeclaredKey("powr", "hero", "power")}`]],
    ["a minus before it", "-(h).powr", [powr]],
    ["an operation after it", "(h).powr + 1", [powr]],
    ["a call around it", "tostring((h).powr)", [powr]],
    ["a string around it", '"a {(h).powr}"', [powr]],
    ["a right name", "(h).power + (hero.ann).power", []],
    ["a name of a table", "({ a = 1 }).b", []],
  ])("is reported once for a divert's argument that begins with a bracket, with %s", async (_what, argument, expected) => {
    expect(await found(scene("h: H", `-> target(${argument})`))).toEqual(expected);
  });

  test.each([
    ["right names", scene("h: H", `There {plural(h.power)${FORMS}} {match h.power | 1 => hero.ann.power | other => h:greet(1) end} {cycle | "x {h.power}" | h.power end}.`)],
    ["a parameter of a function in the braces", scene("h: H", `There {(function(h) return (plural(h.size)${FORMS}) end)(foe.rat)}.`)],
    ["such a parameter with a kind's name", scene("h: H", `There {(function(hero) return (plural(hero.size)${FORMS}) end)(foe.rat)}.`)],
    ["a loop variable in the braces", scene("h: H", `There {(function() for _, h in { foe.rat } do print((plural(h.size)${FORMS})) end end)()}.`)],
    ["a local of the arm", scene("h: H", "There {cycle | local h = foe.rat print(h.size) | 2 end}.")],
    ["a local of the scene with a kind's name", scene("h: H", "& local hero = foe.rat", `There {plural(hero.size)${FORMS}}.`)],
    ["a local that a function in the braces assigns", scene("", "& local v = hero.ann", `There {(function() v = foe.rat; return (plural(v.size)${FORMS}) end)()}.`)],
    ["a local that an earlier arm assigned", scene("", "& local v = hero.ann", "There {cycle | v = foe.rat | 2 end}.", `There {plural(v.size)${FORMS}} {v.size}.`)],
    ["a local that a function in earlier braces assigned", scene("", "& local v = hero.ann", "There {(function() v = foe.rat; return 1 end)()} {v.size}.")],
    ["an optional value after a test", scene("h: hero?", `There {h and (plural(h.power)${FORMS})}.`)],
    ["a value of two kinds", scene("h: hero | foe", `There {plural(h.power)${FORMS}} {match 1 | 1 => h.size end}.`)],
  ])("is not reported for %s", async (_what, script) => {
    expect(await found(script)).toEqual([]);
  });

  test("is reported again where a scene assigns the local after the braces", async () => {
    expect(await found(scene("", "& local v = hero.ann", "There {v.powr} {cycle | v = foe.rat | 2 end}.", "& v = hero.ann", "There {v.powr}."))).toEqual([ofAnn, ofAnn]);
  });

  test("follows an edit of the subject, of an arm and of what the braces assign", async () => {
    const session = livingSession({ [MAIN]: head + HERO + FOE + scene("", "& local v = hero.ann", "There {match v.powr | 1 => 1 | other => v.power end}.", "Then {v.gret}.") + HI });
    const [ofV, greetOfV] = [ofAnn, missing("gret", "greet", "ann")];
    expect((await session.step()).found).toEqual([ofV, greetOfV]);
    const steps: [from: string, to: string, expected: string[]][] = [
      ["match v.powr", "match v.power", [greetOfV]],
      ["other => v.power", "other => v.powr", [ofV, greetOfV]],
      ["other => v.powr", "other => v = foe.rat", []],
      ["other => v = foe.rat", "other => v.power", [greetOfV]],
      ["There {", "There, there {", [greetOfV]],
      ["Then {v.gret}", "Then {(v).powr}", [ofV]],
    ];
    for (const [from, to, expected] of steps) {
      session.edit(MAIN, from, to);
      expect((await session.step()).found).toEqual(expected);
    }
  });
});

describe("a misspelt name inside an alternator in a story line's braces (I-4988)", { timeout: LIMIT }, () => {
  test("is not reported in `nocheck`", async () => {
    expect(await reports(lines("---", "typecheck: nocheck", "---") + HERO + TARGET + scene("h: hero", `There {plural(h.powr)${FORMS}}.`, "-> target((h).powr)") + HI)).toEqual([]);
  });

  test("gives no other type message about the alternator", async () => {
    expect(await reports(STRICT + HERO + scene("h: hero", 'There {match "a" + 1 | 1 => 1 | other => h.power .. nil end}.') + HI)).toEqual([]);
  });
});
