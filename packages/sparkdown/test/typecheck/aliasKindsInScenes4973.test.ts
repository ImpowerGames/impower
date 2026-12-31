import { describe, expect, test } from "vitest";
import { undeclaredKey, undeclaredProperty } from "../missingNames";
import { inScene, livingSession, reports, STRICT, wrong } from "./typeReports";
import { lines, MAIN, OTHER } from "./undeclaredPropertyReports";

const LIMIT = 240_000;
const MODES = { "the default mode": "", strict: STRICT };

const HERO = lines("define hero {", "  greet(who)", "    return who", "  end", "  power = 1", "  grip {", "    length = 1", "  }", "}", "define hero.ann {", "  declare bow = 1", "}");
const FOE = lines("define foe {", "  size = 1", "}", "define foe.rat {}");
const TEAM = lines("define team {", "  lead: hero = hero.ann", "}", "define team.red {}");
const HI = inScene("Hi.");

const H = lines("type H = hero");
const PICK = lines("function pick(x): hero", "  return x", "end");
const scene = (header: string, ...body: string[]) => lines(`scene two(${header})`, ...body.map((line) => `  ${line}`), "end");
const missing = (key: string, near = "", table = "hero") => `${key}: ${undeclaredKey(key, table, near)}`;
const powr = missing("powr", "power");
const gret = missing("gret", "greet");
const bow = missing("bow");

describe.each(Object.entries(MODES))("a name on a value whose kind comes from the file's prelude, in a scene, in %s (I-4973)", { timeout: LIMIT }, (mode, head) => {
  const found = (...parts: string[]) => reports(head + HERO + FOE + TEAM + parts.join("") + HI);

  test.each<[string, string, string[]]>([
    ["a parameter with an alias of the kind", H + scene("h: H", "Got {h.powr} {h.power}."), [powr]],
    ["a local with an alias", H + scene("x", "& local h: H = x", "Got {h.powr}."), [powr]],
    ["a write", H + scene("h: H", "& h.powr = 2", "& h.power = 3"), [`powr: ${undeclaredProperty("powr", "hero", "power")}`]],
    ["a call with a colon", H + scene("h: H", '& h:gret("a")', '& h:greet("a")', "& print(h:len())"), [gret]],
    ["a block of the kind", H + scene("h: H", "Got {h.grip.lenth}."), [missing("lenth", "length")]],
    ["a condition, a choice and an arm", H + scene("h: H", "if h.gret then", "  Yes.", "end", "choose", "  * Buy {h.powr}", "    Hi.", "end", "cycle", "  | Got {h.powr}.", "  | Two.", "end"), [gret, powr, powr]],
    ["a name that only one definition declares", H + scene("h: H", "Got {h.bow}."), [bow]],
    ["an alias of an alias", H + lines("type K = H") + scene("h: K", "Got {h.powr}."), [powr]],
    ["an alias of a list", lines("type L = { hero }") + scene("t: L", "Got {t[1].powr}.", "for _, h in t do", "  Got {h.gret}.", "end"), [powr, gret]],
    ["an alias of a map", lines("type M = { [string]: hero }") + scene("t: M", "Got {t.a.powr}."), [powr]],
    ["an alias of a union, after a test", lines("type U = hero | string") + scene("t: U", 'if type(t) == "table" then', "  Got {t.powr}.", "end"), [powr]],
    ["an alias of an optional kind", lines("type O = hero?") + scene("t: O", "if t then", "  Got {t.powr}.", "end"), [powr]],
    ["an alias of an intersection", lines("type I = hero & { extra: number }") + scene("t: I", "Got {t.powr} {t.extra}."), [powr]],
    ["an alias that refers to itself", lines("type P = { who: hero, next: P? }") + scene("t: P", "Got {t.who.powr}.", "if t.next then", "  Got {t.next.who.gret}.", "end"), [powr, gret]],
    ["a generic alias that holds the kind", lines("type Two<T> = { a: T, b: hero }") + scene("t: Two<number>", "Got {t.b.powr}."), [powr]],
    ["a generic alias that is given the kind by default", lines("type Box<T = hero> = { it: T }") + scene("t: Box<>", "Got {t.it.powr}."), [powr]],
    ["an alias of `typeof` a definition", lines("type A = typeof(hero.ann)") + scene("t: A", "Got {t.powr} {t.bow}."), [missing("powr", "power", "ann")]],
    ["an alias of `typeof` the kind", lines("type K = typeof(hero)") + scene("t: K", "Got {t.annn} {t.ann.powr}."), [missing("annn", "ann"), missing("powr", "power", "ann")]],
    ["an alias of a kind that holds the other", lines("type T = team") + scene("t: T", "Got {t.lead.powr} {t.lead.bow} {t.leed}."), [powr, missing("leed", "lead", "team")]],
    ["an alias of a built-in kind", lines("type An = animation") + scene("a: An", "Got {a.timing.durration}."), [missing("durration", "duration", "animation")]],
    ["the result of a function", PICK + scene("", "& local p = pick(hero.ann)", "Got {p.powr}."), [powr]],
    ["the result of a function that is called in the text", PICK + scene("x", "Got {pick(x).powr}."), [powr]],
    ["the result of a function with an alias", H + lines("function pick(x): H?", "  return x", "end") + scene("x", "& local h = pick(x)", "if h then", "  Got {h.powr}.", "end"), [powr]],
    ["the second result of a function", lines("function pick(x): (number, hero)", "  return 1, x", "end") + scene("x", "& local n, h = pick(x)", "Got {h.powr} {n}."), [powr]],
    ["a list that a function gives", lines("function all(): { hero }", "  return {}", "end") + scene("", "for _, h in all() do", "  Got {h.powr}.", "end"), [powr]],
    ["`typeof` a function's result", PICK + scene("x", "& local h: typeof(pick(x)) = x", "Got {h.powr}."), [powr]],
    ["the parameter of a function that a function takes", lines("function each(f: (hero) -> ())", "end") + scene("", "& each(function(h) print(h.powr) end)"), [powr]],
    ["a constant that holds a function", lines("const pick = function(x): hero", "  return x", "end") + scene("x", "Got {pick(x).powr}."), [powr]],
    ["a constant with a written function type", lines("const pick: (any) -> hero = function(x)", "  return hero.ann", "end") + scene("x", "Got {pick(x).powr}."), [powr]],
    ["a function in a constant table", lines("const tools = { pick = function(x): hero", "  return x", "end }") + scene("x", "Got {tools.pick(x).powr}."), [powr]],
    ["a function without a written result that takes one with the kind", lines("function each(f: (hero) -> ())", "  return hero.ann", "end") + scene("", "& each(function(h) print(h.powr) end)"), [powr]],
    ["the subject of a `match`", H + scene("h: H", "match h.gret", "  | 1 =>", "    Hi.", "end"), [gret]],
    ["a subject and an argument of a divert that read no local", PICK + lines("scene target(v)", "  Hi.", "end") + scene("", "match pick(hero.ann).powr", "  | 1 =>", "    Hi.", "end", "-> target(pick(hero.ann).gret)"), [powr, gret]],
    ["an argument of a divert that is cast to an alias", H + lines("store kept = 1", "scene target(v)", "  Hi.", "end") + scene("", "-> target(tostring((kept :: H).powr))"), [powr]],
    ["a branch in a scene", H + lines("scene two", "  Hi.", "  branch inner(h: H)", "    Got {h.powr}.", "  end", "end"), [powr]],
    ["a function of a definition", H + lines("define box {", "  open(h: H)", "    print(h.powr)", "  end", "}"), [powr]],
    ["a scene that also reads the kind", H + scene("h: H", "Got {h.powr} {hero.ann.gret}."), [powr, missing("gret", "greet", "ann")]],
  ])("is reported once for %s", async (_place, script, expected) => {
    expect((await found(script)).filter((report) => !report.startsWith("severity 4")).sort()).toEqual([...expected].sort());
  });

  test.each([
    ["a right name", H + PICK + scene("h: H", "Got {h.power} {h.grip.length} {h:greet(1)} {pick(h).power}.", "& h.power = 2")],
    ["a function without a written result", lines("function pick()", "  return hero.ann", "end") + scene("", "& local h = pick()", "Got {h.powr} {pick().powr}.")],
    ["a function without a written result that takes one with the kind", lines("function each(f: (hero) -> ())", "  return hero.ann", "end") + scene("f: any", "Got {each(f).powr}.")],
    ["a function without a written result in a constant table", lines("const tools = { pick = function(x)", "  return hero.ann", "end }") + scene("x", "Got {tools.pick(x).powr}.")],
    ["a local that another choice gives another kind", PICK + lines("function other(x): foe", "  return x", "end") + scene("x: any", "& local p = pick(x)", "choose", "  * One", "    & p = other(x)", "    Hi.", "  * Two", "    Got {p.power}.", "end", "So {p.power}.")],
    ["a local of a written kind that another choice gives another kind", scene("h: hero, f: foe", "& local p = h", "choose", "  * One", "    & p = f", "    Hi.", "  * Two", "    Got {p.power}.", "end", "So {p.power}.")],
    ["a function that the scene assigns", PICK + scene("x: any, y: any", "& pick = y", "Got {pick(x).powr}.")],
    ["a function that another function assigns", PICK + lines("function change(x)", "  pick = x", "end") + scene("x", "Got {pick(x).powr}.")],
    ["a parameter with the function's name", PICK + scene("pick", "Got {pick(1).powr}.")],
    ["a store", lines("store held = hero.ann", "store kept: hero = hero.ann") + scene("", "Got {held.powr} {kept.powr}.")],
    ["`typeof` a store", lines("store held = hero.ann", "type S = typeof(held)") + scene("s: S", "Got {s.powr}.")],
    ["an alias of a `$recursive` kind", lines("type S = style") + scene("s: S", "Got {s.whatever}.")],
    ["a property that a file gives", lines("type P = image") + scene("p: P", "Got {p.ext} {p.width} {p.src}.")],
  ])("is not reported for %s", async (_what, script) => {
    expect(await found(script)).toEqual([]);
  });

  test("stands beside the message of another mistake", async () => {
    const wrongly = mode === "strict" ? [wrong("1", "hero", "number")] : [];
    expect((await found(PICK, scene("", "Got {pick(1).powr}."))).sort()).toEqual([...wrongly, powr]);
  });

  test("follows an edit of the kind, the alias and the written result", async () => {
    const session = livingSession({ [MAIN]: head + H + lines("function pick(x): hero", "  return hero.ann", "end") + scene("h: H", "Got {h.powr}.", "& local p = pick(h)", "Got {p.gret}.") + HI, [OTHER]: HERO + FOE });
    const steps: [uri: string, from: string, to: string, expected: string[]][] = [
      [OTHER, "  power = 1", "  powr = 1", [gret]],
      [OTHER, "  powr = 1", "  power = 1", [powr, gret]],
      [MAIN, "type H = hero", "type H = any", [gret]],
      [MAIN, "type H = any", "type H = hero", [powr, gret]],
      [MAIN, "pick(x): hero", "pick(x)", [powr]],
      [MAIN, "pick(x)\n", "pick(x): any\n", [powr]],
      [MAIN, "pick(x): any", "pick(x): H", [powr, gret]],
    ];
    expect((await session.step()).found).toEqual([powr, gret]);
    for (const [uri, from, to, expected] of steps) {
      session.edit(uri, from, to);
      expect((await session.step()).found).toEqual(expected);
    }
  });

  test("checks no scene again when a function's body changes", async () => {
    const session = livingSession({ [MAIN]: head + HERO + H + PICK + scene("h: H", "Got {pick(h).powr}.") + HI });
    await session.step();
    session.edit(MAIN, "  return x\n", "  local y = x\n  return y\n");
    expect(await session.step()).toEqual({ found: [powr], checked: 1 });
  });
});

describe("a scene with a member that is not finished yet (I-4973)", { timeout: LIMIT }, () => {
  test("keeps the report on the subject of a `match`", async () => {
    const found = await reports(HERO + H + scene("h: H", "match h.gret", "  | 1 =>", "    Got {h.}.", "end") + HI);
    expect(found.filter((report) => !report.startsWith("severity 1"))).toEqual([gret]);
  });
});

describe("a name that a definition adds to a written type, in a scene (I-4973)", { timeout: LIMIT }, () => {
  test("is reported once in `strict` on a value of the kind's alias", async () => {
    const mob = lines("type Point = { x: number }", "define mob {", "  p: Point = { x = 1 }", "}", "define mob.bob {", "  p {", "    declare yy = 2", "  }", "}", "type M = mob");
    expect(await reports(STRICT + mob + scene("m: M", "Got {m.p.x} {m.p.yy}.") + HI)).toEqual([missing("yy", "", "mob")]);
  });

  test("is not reported in `nocheck`", async () => {
    expect(await reports(lines("---", "typecheck: nocheck", "---") + HERO + H + scene("h: H", "Got {h.powr}.") + HI)).toEqual([]);
  });
});
