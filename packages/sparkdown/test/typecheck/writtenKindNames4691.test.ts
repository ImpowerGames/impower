import { describe, expect, test } from "vitest";
import { closeMatchesOf } from "../../src/compiler/diagnostics/messageFormatting";
import { undeclaredKey, undeclaredProperty } from "../missingNames";
import { compileTyped } from "./compiledTypes";
import { inScene, livingSession, reports, STRICT, wrong } from "./typeReports";
import { compilerOf, lines, MAIN, OTHER, undeclaredIn } from "./undeclaredPropertyReports";

const LIMIT = 240_000;
const MODES = { "the default mode": "", strict: STRICT };

const HERO = lines("define hero {", "  greet(who)", "    return who", "  end", "  power = 1", "  grip {", "    length = 1", "  }", "}", "define hero.ann {", "  declare bow = 1", "}");
const FOE = lines("define foe {", "  size = 1", "}", "define foe.rat {}");
const HI = inScene("Hi.");

const taking = (header: string, ...body: string[]) => lines(`function go(${header})`, ...body.map((line) => `  ${line}`), "end");
const missing = (key: string, near = "", table = "hero", written = key) => `${written}: ${undeclaredKey(key, table, near)}`;
const powr = missing("powr", "power");
const gret = missing("gret", "greet");

describe.each(Object.entries(MODES))("a name on a value whose written type is a kind, in %s (I-4691)", { timeout: LIMIT }, (mode, head) => {
  const found = (...parts: string[]) => reports(head + HERO + FOE + parts.join("") + HI);

  test.each<[string, string, string[]]>([
    ["a read", taking("h: hero", "print(h.powr)"), [powr]],
    ["a read of a function", taking("h: hero", "print(h.gret)"), [gret]],
    ["a call with a colon", taking("h: hero", 'h:gret("a")'), [gret]],
    ["a call with a dot", taking("h: hero", 'h.gret(h, "a")'), [gret]],
    ["brackets", taking("h: hero", 'print(h["powr"])'), [missing("powr", "power", "hero", '"powr"')]],
    ["a block of it", taking("h: hero", "print(h.grip.lenth)"), [missing("lenth", "length")]],
    ["a write", taking("h: hero", "h.powr = 2"), [`powr: ${undeclaredProperty("powr", "hero", "power")}`]],
    ["a compound assignment", taking("h: hero", "h.powr += 2"), [`powr: ${undeclaredProperty("powr", "hero", "power")}`]],
    ["its own test", taking("h: hero", "if h.powr then print(h.powr) end"), [powr]],
    ["an optional", taking("h: hero?", "if h then print(h.powr, h.power) end"), [powr]],
    ["a union with another type, after a test", taking("h: hero | string", 'if type(h) == "table" then print(h.powr, h.power) end'), [powr]],
    ["an intersection", taking("h: hero & { extra: number }", "print(h.powr, h.extra)"), [powr]],
    ["a local", taking("x", "local h: hero = x", "print(h.powr)"), [powr]],
    ["a cast", taking("x", "print((x :: hero).powr)"), [powr]],
    ["the result of a function", lines("function pick(x): hero", "  return x", "end") + taking("x", "print(pick(x).powr)", "local h = pick(x)", "print(h.gret)"), [powr, gret]],
    ["a field of a table", taking("t: { who: hero }", "print(t.who.powr)"), [powr]],
    ["an item of a list", taking("t: { hero }", "print(t[1].powr)", "for _, h in t do print(h.gret) end"), [powr, gret]],
    ["an entry of a map", taking("t: { [string]: hero }", "print(t.a.powr)"), [powr]],
    ["the rest of the parameters", taking("...: hero", "local h = ...", "print(h.powr)"), [powr]],
    ["an alias of the kind", lines("type H = hero") + taking("h: H", "print(h.powr)"), [powr]],
    ["an alias that holds the kind", lines("type Pair = { who: hero, next: Pair? }") + taking("p: Pair", "print(p.who.powr)"), [powr]],
    ["a parameter named as the kind", taking("hero: hero", "print(hero.powr, hero.power)"), [powr]],
    ["a function inside a function", taking("h: hero", "return function() return h.powr end"), [powr]],
    ["a function of a definition", lines("define box {", "  open(h: hero)", "    print(h.powr)", "  end", "}"), [powr]],
    ["a property of the parameter's kind that holds the other kind", lines("define box {", "  who: hero = hero.ann", "}", "define box.a {}") + taking("b: box", "print(b.who.powr)"), [powr]],
    ["a scene's parameter", lines("scene two(h: hero)", "  Got {h.powr}.", "  if h.gret then", "    Yes.", "  end", "end"), [gret, powr]],
    ["a local of a scene", lines("scene two(x)", "  & local h: hero = x", "  Got {h.powr}.", "end"), [powr]],
    ["a unit that also reads the kind", taking("h: hero", "print(h.powr, hero.ann)"), [powr]],
    ["two kinds", taking("h: hero, f: foe", "print(h.size, f.size)"), [missing("size")]],
    ["a built-in kind", taking("a: animation", "print(a.timing.durration)"), [missing("durration", "duration", "animation")]],
    ["a name that only one definition declares", taking("h: hero", "print(h.bow)"), [missing("bow")]],
  ])("is reported once in %s", async (_place, script, expected) => {
    expect((await found(script)).sort()).toEqual([...expected].sort());
  });

  test.each([
    ["a right name", taking("h: hero", 'print(h.greet, h.power, h.grip.length, h:greet("a"), h.greet(h, "a"))', "h.power = 2")],
    ["a parameter without a type", taking("h", "print(h.powr)")],
    ["`any`", taking("h: any", "print(h.powr)")],
    ["a table's own method", taking("h: hero", "print(h:len(), h:keys())")],
    ["a type of the script that has the kind's name", lines("function go()", "  type hero = { powr: number }", "  local function inner(h: hero)", "    print(h.powr)", "  end", "  return inner", "end")],
    ["a property that a file gives", taking("p: image", "print(p.ext, p.width, p.src)")],
    ["a keyframe", taking("a: animation", "print(a.keyframes[1].opacity)")],
    ["a kind that takes any name", lines("define bag {", "  ...", "  n = 1", "}", "define bag.a {}") + taking("b: bag", "print(b.whatever)")],
    ["a `$recursive` kind", taking("s: style", "print(s.whatever)")],
  ])("is not reported for %s", async (_what, script) => {
    expect(await found(script)).toEqual([]);
  });

  test("stands beside the message of another mistake", async () => {
    const wrongly = mode === "strict" ? [wrong("1", "hero", "number")] : [];
    expect((await found(taking("h: hero", "print(h.powr)"), lines("function other()", "  go(1)", "end"))).sort()).toEqual([...wrongly, powr]);
  });

  test("follows the edits of the kind and of the written type", async () => {
    const session = livingSession({ [MAIN]: head + taking("h: hero", "print(h.powr)") + HI, [OTHER]: HERO });
    expect((await session.step()).found).toEqual([powr]);

    session.edit(OTHER, "  power = 1", "  powr = 1");
    expect((await session.step()).found).toEqual([]);

    session.edit(OTHER, "  powr = 1", "  power = 1");
    expect((await session.step()).found).toEqual([powr]);

    session.edit(MAIN, "h: hero", "h: any");
    expect((await session.step()).found).toEqual([]);

    session.edit(MAIN, "h: any", "h: { hero }");
    session.edit(MAIN, "h.powr", "h[1].powr");
    expect((await session.step()).found).toEqual([powr]);
  });
});

describe("the report on a value whose written type is a kind (I-4691)", { timeout: LIMIT }, () => {
  test("is a warning on the name alone, with the name its quick fix writes", async () => {
    const text = HERO + taking("h: hero", 'h:gret("a")') + HI;
    const { program } = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
    const [report, ...others] = undeclaredIn(program);
    expect(others).toEqual([]);
    expect(report).toMatchObject({ code: "undeclared-key-with-match", severity: 2, range: { start: { line: 13, character: 4 }, end: { line: 13, character: 8 } }, data: { expect: "gret" } });
    expect(closeMatchesOf(report!.data)).toEqual(["greet"]);
  });

  test("is not made in `nocheck`", async () => {
    expect(await reports(lines("---", "typecheck: nocheck", "---") + HERO + taking("h: hero", "print(h.powr)") + HI)).toEqual([]);
  });
});
