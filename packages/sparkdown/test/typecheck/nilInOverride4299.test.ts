import { describe, expect, test, vi } from "vitest";
import { inScene, livingSession, reports, SCENE, STRICT, wrong } from "./typeReports";
import { lines, MAIN } from "./undeclaredPropertyReports";

vi.setConfig({ testTimeout: 240_000 });

const HERO = lines(
  "define hero {",
  '  nickname: string? = "Al"',
  "  mood: any = 1",
  "  hp: number = 2",
  "  size = 1",
  '  label = "x"',
  "  later = nil",
  "  stats {",
  "    note: string? = nil",
  "    deep: number = 1",
  "    weight = 2",
  "  }",
  "}",
  "define hero.ann {",
  "}",
);

const override = (...body: string[]) => lines("override hero {", ...body.map((line) => `  ${line}`), "}");

describe.each([
  ["nonstrict", ""],
  ["strict", STRICT],
])("`nil` in an `override` of a kind, in %s (I-4299)", (_mode, head) => {
  test("fits a property that may be nil", async () => {
    for (const property of ["nickname", "mood", "later"]) {
      for (const nil of ["nil", "(nil)", "nil :: any"]) expect(await reports(head + HERO + override(`${property} = ${nil}`) + SCENE)).toEqual([]);
    }
    expect(await reports(head + HERO + override("stats { note = nil }") + SCENE)).toEqual([]);
    expect(await reports(head + HERO + override("declare extra: string? = nil", "declare other = nil") + SCENE)).toEqual([]);
  });

  test("is reported with the type of any other property", async () => {
    expect(await reports(head + HERO + override("hp = nil") + SCENE)).toEqual([wrong("nil", "number", "nil")]);
    expect(await reports(head + HERO + override("size = nil") + SCENE)).toEqual([wrong("nil", "number", "nil")]);
    expect(await reports(head + HERO + override("size = (nil)") + SCENE)).toHaveLength(1);
    expect(await reports(head + HERO + override("label = nil") + SCENE)).toEqual([expect.stringMatching(/^nil: Expected this to be .*string.*, but got 'nil'$/)]);
    expect(await reports(head + HERO + override("stats {", "  deep = nil", "  weight = nil", "}") + SCENE)).toEqual([wrong("nil", "number", "nil"), wrong("nil", "number", "nil")]);
  });

  test("leaves the property known, with the type it had", async () => {
    const scene = inScene("& hero.nickname = nil", '& hero.ann.nickname = "Ann"', "{hero.size} {hero.ann.nickname} {hero.stats.note}");
    expect(await reports(head + HERO + override("nickname = nil", "size = nil :: any", "stats { note = nil }") + scene)).toEqual([]);
    expect(await reports(head + HERO + override("size = nil :: any") + lines("define hero.bob {", '  size = "big"', "}") + SCENE)).toEqual([wrong('"big"', "number", "string")]);
  });

  test("has one report at a name that the kind does not have", async () => {
    for (const [name, body] of [
      ["nicknme", "nicknme = nil"],
      ["nte", "stats { nte = nil }"],
      ["nte", "stats = { nte = (nil) }"],
      ["stat", "stat { note = nil }"],
    ] as const) {
      expect(await reports(head + HERO + override(body) + SCENE)).toEqual([expect.stringContaining(`${name}: Cannot add property \`${name}\` to hero.`)]);
    }
    expect(await reports(head + HERO + lines("override heroo {", "  nickname = nil", "}") + SCENE)).toEqual([expect.stringMatching(/^heroo: /)]);
  });

  test("in one definition is not reported where an inherited value shows again", async () => {
    const own = lines("define hero.bob {", "  hp = 5", "  size = 6", "  stats { deep = 7 }", "}");
    const cleared = lines("override hero.bob {", "  hp = nil", "  size = (nil)", "  stats { deep = nil :: any }", "}");
    expect(await reports(head + HERO + own + cleared + SCENE)).toEqual([]);
    expect(await reports(head + HERO + own + lines("define hero.cat as bob {", "  hp = 9", "}", "override hero.cat {", "  hp = nil", "}") + SCENE)).toEqual([]);
    expect(await reports(head + HERO + own + cleared + override("nickname = nil") + inScene("{hero.bob.hp + 1}", "& hero.bob.hp = 3"))).toEqual([]);
  });

  test("in one definition is reported with the type where nothing is inherited", async () => {
    const own = lines("define hero.bob {", "  declare rank: number = 5", "  declare level = 6", "  declare pet: string? = nil", "}");
    const cleared = (...body: string[]) => lines("override hero.bob {", ...body, "}");
    expect(await reports(head + HERO + own + cleared("  rank = nil", "  level = nil") + SCENE)).toEqual([wrong("nil", "number", "nil"), wrong("nil", "number", "nil")]);
    expect(await reports(head + HERO + own.replace("string? = nil", 'string? = "Rex"') + cleared("  pet = nil") + SCENE)).toEqual([]);
    expect(await reports(head + HERO + lines("define hero.bob {", "  declare rank: number = nil", "}") + SCENE)).toEqual([wrong("nil", "number", "nil")]);
  });

  test("in one definition is a warning where it removes nothing", async () => {
    const nothing = (why: string, keeps = "") => `nil: \`nil\` changes nothing here: ${why}. Leave this line out${keeps}.`;
    const only = "it only removes a value in an `override`";
    const inherits = (name: string, property: string, from: string) => `, and hero \`${name}\` keeps the \`${property}\` it inherits from ${from}`;
    const found = (...body: string[]) => reports(head + HERO + lines(...body) + SCENE);
    const kind = "the kind `hero`";
    const bob = ["define hero.bob {", '  nickname = "Bob"', "  stats { weight = 3 }", "}"];
    expect(await found("define hero.dan {", "  nickname = nil", "  stats { weight = nil }", "}")).toEqual([
      nothing(only, inherits("dan", "nickname", kind)),
      nothing(only, inherits("dan", "stats.weight", kind)),
    ]);
    expect(await found(...bob, "replace hero.bob {", "  nickname = nil", "}")).toEqual([nothing(only, inherits("bob", "nickname", kind))]);
    expect(await found("override hero.ann {", "  nickname = nil", "}")).toEqual([nothing("hero `ann` has no `nickname` of its own", inherits("ann", "nickname", kind))]);
    expect(await found(...bob, "override hero.bob {", "  hp = nil", "  stats { deep = nil, weight = nil }", "}")).toEqual([
      nothing("hero `bob` has no `hp` of its own", inherits("bob", "hp", kind)),
      nothing("hero `bob` has no `stats.deep` of its own", inherits("bob", "stats.deep", kind)),
    ]);
    const cat = ["define hero.cat as bob {", "}", "override hero.cat {", "  nickname = nil", "}"];
    expect(await found(...bob, ...cat)).toEqual([nothing("hero `cat` has no `nickname` of its own", inherits("cat", "nickname", "hero `bob`"))]);
    expect(await found(...bob, "override hero.bob {", "  nickname = nil", "}", ...cat)).toEqual([nothing("hero `cat` has no `nickname` of its own", inherits("cat", "nickname", kind))]);
    expect(await found("define hero.bob {", "  declare pet: string? = nil", "}", "override hero.bob {", "  pet = nil", "}")).toEqual([nothing("hero `bob` has no `pet` of its own")]);
  });

  test("in one definition is no warning where it may remove a value", async () => {
    const cleared = lines("override hero.bob {", "  mood = nil", "}");
    for (const property of ['mood = "own"', "mood = { 1, 2 }", "mood = function() return 1 end", "mood() return 1 end", '["mo" .. "od"] = 1', "mood { a = 1 }"]) {
      expect(await reports(head + HERO + lines("define hero.bob {", `  ${property}`, "}") + cleared + SCENE)).toEqual([]);
    }
    const empty = lines("define hero.bob {", "}");
    expect(await reports(head + HERO + empty + lines("override hero.bob {", '  mood = "own"', "}") + cleared + SCENE)).toEqual([]);
    expect(await reports(head + HERO + empty + lines("override hero.bob {", "  declare pet: string? = nil", "}") + SCENE)).toEqual([]);
  });

  test("in one definition takes a block that `nil` empties for no value of its own", async () => {
    const bob = lines("define hero.bob {", "  stats { weight = 3 }", "}", "override hero.bob {", "  stats { weight = nil }", "}");
    const cat = lines("define hero.cat as bob {", "}", "override hero.cat {", "  stats = nil", "}");
    const from = (owner: string) => `nil: \`nil\` changes nothing here: hero \`cat\` has no \`stats\` of its own. Leave this line out, and hero \`cat\` keeps the \`stats\` it inherits from ${owner}.`;
    expect(await reports(head + HERO + bob + cat + SCENE)).toEqual([from("the kind `hero`")]);
    expect(await reports(head + HERO + bob.replace("{ weight = 3 }", "{ weight = 3, deep = 4 }") + cat + SCENE)).toEqual([from("hero `bob`")]);
    const several = lines("define hero.bob {", "  stats { weight = 3, deep = 4 }", "}", ...["deep", "weight"].flatMap((key) => ["override hero.bob {", `  stats { ${key} = nil }`, "}"]));
    expect(await reports(head + HERO + several + cat + SCENE)).toEqual([from("the kind `hero`")]);
    const emptied = lines("define hero.bob {", "  stats { weight = nil }", "}", "override hero.bob {", "  stats = nil", "}");
    const found = await reports(head + HERO + emptied + SCENE);
    expect(found).toHaveLength(2);
    expect(found[1]).toContain("hero `bob` has no `stats` of its own");
  });

  test("in one definition is reported with the type where it removes a block that only the definition declares", async () => {
    const declared = lines("define hero.bob {", "  declare bag { gold = nil }", "}", "override hero.bob {", "  bag = nil", "}");
    expect(await reports(head + HERO + declared + SCENE)).toEqual([wrong("nil", "hero.bag", "nil")]);
    const twice = declared.replace("override hero.bob {", "override hero.bob {\n  bag { gold = nil }\n}\noverride hero.bob {");
    expect((await reports(head + HERO + twice + SCENE)).filter((report) => report.includes("has no `bag`"))).toEqual([]);
  });

  test.each(["stats { weight = nil }", "stats { weight = nil, deep = nil }"])("in one definition keeps an empty table its own value after `%s`", async (inner) => {
    const empty = lines("define hero.bob {", "  stats = {}", "}", "override hero.bob {", `  ${inner}`, "}", "override hero.bob {", "  stats = nil", "}");
    const found = await reports(head + HERO + empty + SCENE);
    expect(found.filter((report) => report.includes("has no `stats` of its own"))).toEqual([]);
    expect(found.some((report) => report.includes("has no `stats.weight` of its own"))).toBe(true);
    const again = empty.replace("  stats = {}", "  stats { weight = 3 }").replace("override hero.bob {\n  stats = nil", "override hero.bob {\n  stats = {}\n}\ndefine hero.cat as bob {\n}\noverride hero.cat {\n  stats = nil");
    expect((await reports(head + HERO + again + SCENE)).at(-1)).toContain("inherits from hero `bob`");
  });

  test("is no warning in what a property holds, whether the definition has the property or inherits it", async () => {
    for (const [equipped, own] of [["equipped", []], ["equipped", ["  equipped = weapon.axe"]], ["equipped: any", []]] as const) {
      const weapons = lines("define weapon {", "  power: number? = 1", "}", "define weapon.axe {", "}", "define soldier {", `  ${equipped} = weapon.axe`, "}");
      const soldier = weapons + lines("define soldier.max {", ...own, "}");
      const change = (line: string) => lines("override soldier.max {", `  equipped { ${line} }`, "}");
      expect(await reports(head + soldier + change("power = nil") + SCENE)).toEqual([]);
      const misspelt = await reports(head + soldier + change("powr = nil") + SCENE);
      expect(misspelt).toEqual(equipped === "equipped" ? [expect.stringMatching(/^powr: Cannot add property `powr` to weapon/)] : []);
    }
  });

  test("at a setting of a morph that a property holds is reported only where every definition then has `nil` for a setting that needs a value", async () => {
    const grow = lines("define morph.grow {", '  method = "match"', '  spread = "1px"', "  keyframes {", '    (from) { screen { state = "off" } }', '    (to) { screen { state = "on" } }', "  }", "  timing { duration = 1 }", "}");
    const heroes = grow + lines("define hero {", "  p = morph.grow", "}", "define hero.ann {", "}");
    for (const line of ["method = nil", "spread = nil", "timing { duration = nil }"]) {
      for (const change of ["override hero", "override hero.ann", "define hero.bob"]) {
        const expected = line.startsWith("timing") && change === "override hero" ? [wrong("nil", "number", "nil")] : [];
        expect([line, change, await reports(head + heroes + lines(`${change} {`, `  p { ${line} }`, "}") + inScene("Hi."))]).toEqual([line, change, expected]);
      }
    }
  });

  test.each(["p = tool.saw", "p: tool = tool.saw"])("at a value of a kind that a property holds is reported with the type for `%s`", async (held) => {
    const heroes = lines("define tool {", "  size = 1", "}", "define tool.saw {", "}", "define hero {", `  ${held}`, "}", "define hero.ann {", "}");
    expect(await reports(head + heroes + lines("override hero {", "  p { size = nil }", "}") + SCENE)).toEqual([wrong("nil", "number", "nil")]);
  });

  test("in one definition at a key that only the written type names", async () => {
    const atlas = lines("define atlas {", "  map: { [string]: number } = {}", "}");
    const own = lines("define atlas.town {", "  map = { a = 1 }", "}");
    const cleared = lines("override atlas.town {", "  map { a = nil }", "}");
    expect(await reports(head + atlas + own + cleared + SCENE)).toEqual([]);
    expect(await reports(head + atlas + own.replace("a = 1", "b = 1") + cleared + SCENE)).toEqual([
      "nil: `nil` changes nothing here: atlas `town` has no `map.a` of its own. Leave this line out.",
    ]);
  });
});

test("the reports on one definition in an edited program are those of a new one (I-4299)", async () => {
  const bob = lines("define hero.bob {", '  nickname = "Bob"', "}");
  const session = livingSession({ [MAIN]: STRICT + HERO + bob + lines("override hero.bob {", "  nickname = nil", "}") + SCENE });
  const found = async () => (await session.step()).found.map((report) => report.slice(0, 40));
  expect(await found()).toEqual([]);
  session.edit(MAIN, '  nickname = "Bob"\n', "");
  expect(await found()).toEqual(["nil: `nil` changes nothing here: hero `b"]);
  session.edit(MAIN, "define hero.bob {\n", 'define hero.bob {\n  nickname = "Rob"\n');
  expect(await found()).toEqual([]);
  session.edit(MAIN, 'nickname = "Rob"', "nickname = nil");
  expect(await found()).toHaveLength(2);
  session.edit(MAIN, "override hero.bob {\n  nickname = nil\n}\n", "");
  expect(await found()).toHaveLength(1);
});

test("the reports of an edited program are those of a new one (I-4299)", async () => {
  const session = livingSession({ [MAIN]: STRICT + HERO + override("size = 3") + SCENE });
  expect((await session.step()).found).toEqual([]);
  const steps: [string, string, string[]][] = [
    ["size = 3", "size = nil", [wrong("nil", "number", "nil")]],
    ["size = nil", "nickname = nil", []],
    ['nickname: string? = "Al"', 'nickname: string = "Al"', [wrong("nil", "string", "nil")]],
    ["  nickname = nil\n", "", []],
  ];
  for (const [from, to, expected] of steps) {
    session.edit(MAIN, from, to);
    expect((await session.step()).found).toEqual(expected);
  }
});
