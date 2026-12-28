import { describe, expect, test, vi } from "vitest";
import { inScene, livingSession, reports, STRICT } from "./typeReports";
import { lines, MAIN, OTHER } from "./undeclaredPropertyReports";

vi.setConfig({ testTimeout: 60000 });

const kind = (...body: string[]) => lines("define hero {", "  size = 1", ...body.map((line) => `  ${line}`), "}", "define hero.ann {}");
const GREETER = kind("greet(name: string, other: string)", "  return 1", "end");
const MODES: [string, string][] = [
  ["the default mode", ""],
  ["`strict`", STRICT],
];

const said = (at: string, called: string, words: string) => `${at}: Function call to ${called} requires ${words}`;
const greet = (at: string, words: string) => said(at, "`greet`", words);
const calls = (...written: string[]) => inScene(...written.map((call) => `& ${call}`));
const NONE = "but there weren't any passed to it";
const COLON = "Did you mean `:` instead of `.`?";

describe.each(MODES)("a wrong number of arguments in %s", (_, mode) => {
  test.each<[string, string, string]>([
    ['hero.ann:greet("a")', "hero.ann:greet", "2 arguments, but only got 1"],
    ["hero.ann:greet()", "hero.ann:greet", `2 arguments, ${NONE}`],
    ['hero.ann:greet("a", "b", "c")', "hero.ann:greet", "2 arguments, but got 3"],
    ['hero:greet("a")', "hero:greet", "2 arguments, but only got 1"],
    ['hero.ann.greet(hero.ann, "a")', "hero.ann.greet", "2 arguments after `self`, but only got 1"],
    ["hero.ann.greet(hero.ann)", "hero.ann.greet", `2 arguments after \`self\`, ${NONE}`],
    ['hero.ann.greet(hero.ann, "a", "b", "c")', "hero.ann.greet", "2 arguments after `self`, but got 3"],
    ['hero.ann["greet"](hero.ann, "a")', 'hero.ann["greet"]', "2 arguments after `self`, but only got 1"],
    ['hero.ann.greet("a")', "hero.ann.greet", `3 arguments with \`self\` first, but only got 1. ${COLON}`],
    ['hero.ann.greet("a", "b")', "hero.ann.greet", `3 arguments with \`self\` first, but only got 2. ${COLON}`],
    ["hero.ann.greet()", "hero.ann.greet", `3 arguments with \`self\` first, ${NONE}. ${COLON}`],
    ['hero.ann.greet("a", "b", "c", "d")', "hero.ann.greet", "3 arguments with `self` first, but got 4"],
  ])("is reported once for `%s`", async (call, at, words) => {
    expect(await reports(mode + GREETER + calls(call))).toEqual([greet(at, words)]);
  });

  test.each<[string, string, string[]]>([
    ["function greet(…)", "function greet(name: string, other: string)", ["  return 1", "end"]],
    ["greet = function(self, …)", "greet = function(self, name: string, other: string)", ["  return 1", "end"]],
    ["greet(…) without types", "greet(name, other)", ["  return 1", "end"]],
  ])("is reported where the function is written as `%s`", async (_form, header, rest) => {
    expect(await reports(mode + kind(header, ...rest) + calls('hero.ann:greet("a")'))).toEqual([greet("hero.ann:greet", "2 arguments, but only got 1")]);
  });

  test("is reported in every place that holds a call", async () => {
    const call = 'hero.ann:greet("a")';
    const expected = [greet("hero.ann:greet", "2 arguments, but only got 1")];
    const places = [
      inScene(`Hi {${call}} there.`),
      inScene("choose", `  * One {${call}}`, "    One.", "end"),
      inScene(`if ${call} then`, "  One.", "end"),
      inScene("cycle", `  | {${call}}`, "  | Two.", "end"),
      inScene("match 1", "  | 1 =>", `    & ${call}`, "  | other => One.", "end"),
      inScene("Hi.", "-> b", "branch b", `  & ${call}`, "end"),
      lines(`store s = ${call}`) + inScene("Hi {s}."),
      lines("function q()", `  local w = function() return ${call} end`, "  return w", "end") + inScene("Hi {q()}."),
      kind("chain()", `  return ${call}`, "end").replaceAll("hero", "tool").replaceAll("tool.ann:greet", "hero.ann:greet") + inScene("Hi."),
    ];
    for (const place of places) expect(await reports(mode + GREETER + place)).toEqual(expected);
  });

  test("is reported in the file that calls", async () => {
    expect(await reports(mode + calls('hero.ann:greet("a")'), { [OTHER]: GREETER })).toEqual([greet("hero.ann:greet", "2 arguments, but only got 1")]);
  });

  test("is reported through a local, a parameter of the kind's type, what `new` makes and a block", async () => {
    const definitions = GREETER + lines("define tool {", "  talk {", "    say = function(self, n: number) return n end", "  }", "}");
    const taking = lines("function take(h: hero)", '  h:greet("a")', '  h.greet(h, "a")', "end");
    const made = calls("local h = hero.ann", 'h:greet("a")', "local m = new hero()", 'm:greet("a")', 'new hero.ann():greet("a")', "tool.talk:say()");
    expect((await reports(mode + definitions + taking + made)).sort()).toEqual(
      [
        greet("h:greet", "2 arguments, but only got 1"),
        greet("h.greet", "2 arguments after `self`, but only got 1"),
        greet("h:greet", "2 arguments, but only got 1"),
        greet("m:greet", "2 arguments, but only got 1"),
        greet("new hero.ann():greet", "2 arguments, but only got 1"),
        said("tool.talk:say", "`say`", `1 argument, ${NONE}`),
      ].sort(),
    );
  });

  test("is reported for `new` by the nearest `init`", async () => {
    const definitions = kind("init(a: number, b: number)", "end") + lines("define hero.bob {", "  init = function(self)", "  end", "}");
    const made = calls("local a = new hero(1)", "local b = new hero(1, 2, 3)", "local c = new hero.ann()", "local d = new hero.bob(1)", "local e = new hero(1, 2)", "local f = new hero.bob()");
    expect(await reports(mode + definitions + made)).toEqual([
      said("new hero", "`init` of `hero`", "2 arguments, but only got 1"),
      said("new hero", "`init` of `hero`", "2 arguments, but got 3"),
      said("new hero.ann", "`init` of `hero.ann`", `2 arguments, ${NONE}`),
      said("new hero.bob", "`init` of `hero.bob`", "0 arguments, but got 1"),
    ]);
  });

  test("gives what `new` makes to the first parameter of `init`, whatever its name", async () => {
    const definitions = kind("init = function(this, a: number)", "end") + lines("define box {", "  init = function()", "  end", "}");
    expect(await reports(mode + definitions + calls("local a = new hero(1)", "local b = new hero()", "local c = new box()", "local d = new box(1)"))).toEqual([
      said("new hero", "`init` of `hero`", `1 argument, ${NONE}`),
      said("new box", "`init` of `box`", "0 arguments, but got 1"),
    ]);
  });

  test("says which dot or colon was meant", async () => {
    const definitions = kind("wave()", "  return self.size", "end", "bare()", "  return 1", "end", "shout = function(who: string)", "  return who", "end");
    expect(await reports(mode + definitions + calls("hero.ann.wave()", "hero.ann.bare()", 'hero.ann:shout("a")', "hero.ann.shout()", 'hero.ann.shout("a")'))).toEqual([
      said("hero.ann.wave", "`wave`", `1 argument with \`self\` first, ${NONE}. ${COLON}`),
      said("hero.ann:shout", "`shout`", "1 argument, but got 2, because `:` passes the value before it as the first argument. Did you mean `.` instead of `:`?"),
      said("hero.ann.shout", "`shout`", `1 argument, ${NONE}`),
    ]);
  });

  test("counts parameters that take `nil` as ones that may be left out", async () => {
    const definitions = lines("type Maybe = string?") + kind("greet(a: string, b: Maybe, c: any)", "  return 1", "end", "init(a: Maybe)", "end");
    expect(await reports(mode + definitions + calls('hero.ann:greet("a")', 'hero.ann:greet("a", "b", 3)', "local a = new hero()", "hero.ann:greet()", 'hero.ann:greet("a", "b", 3, 4)'))).toEqual([
      greet("hero.ann:greet", `3 arguments, ${NONE}`),
      greet("hero.ann:greet", "3 arguments, but got 4"),
    ]);
  });
});

describe("nothing is said in the default mode", () => {
  test("where a last argument may give several values", async () => {
    const passing = lines("function two()", '  return "a", "b"', "end", "function pass(...)", "  hero.ann:greet(...)", '  hero.ann:greet("a", ...)', '  hero.ann:greet("a", "b", ...)', "  hero.ann:greet(two())", "end");
    expect(await reports(GREETER + passing + inScene("Hi."))).toEqual([]);
  });

  test("for a function that takes any number", async () => {
    expect(await reports(kind("greet(name: string, ...: number)", "  return 1", "end") + calls("hero.ann:greet()", 'hero.ann:greet("a", 1, 2)'))).toEqual([]);
  });

  const BOB = lines("define hero.bob {", "  greet(name: string)", "    return name", "  end", "}");
  test.each<[string, string]>([
    ["a definition that takes other parameters", BOB + calls('hero.bob:greet("a")', 'hero:greet("a")')],
    ["a parameter that may be such a definition", BOB + lines("function take(h: hero)", '  h:greet("a")', "end") + inScene("Hi.")],
    ["a value of one of two kinds", lines("store day = true", "define villain {", "  greet(a)", "  end", "}") + calls("local e = if day then hero.ann else villain", 'e:greet("a")')],
    ["a function that a script assigns", calls("hero.ann.greet = function(self, a) return a end", 'hero.ann:greet("a")')],
    ["a function given to `new`", calls("local m = new hero { greet = function(self, a) return a end }", 'm:greet("a")')],
    ["a local that is assigned again", calls("local h = hero.ann", "h = { greet = 1 }", 'h:greet("a")')],
    ["a parameter without a type", lines("function take(h)", '  h:greet("a")', "end") + inScene("Hi.")],
    ["a parameter whose type is the script's own", lines("type hero = { greet: (any, string) -> () }", "function take(h: hero)", '  h:greet("a")', "end") + inScene("Hi.")],
    ["a local with the kind's name", lines("function take(hero)", '  hero.ann:greet("a")', "end") + inScene("Hi.")],
    ["`self`", lines("define hero.eve {", "  meet()", '    self:greet("a")', "  end", "}") + inScene("Hi.")],
  ])("for %s", async (_, script) => {
    expect(await reports(GREETER + script)).toEqual([]);
  });

  test("where the property has a type of its own", async () => {
    const definitions = lines("define hero {", "  greet: (any, number?) -> number = function(self, n)", "    return 1", "  end", "}", "define hero.ann {}");
    for (const mode of ["", STRICT]) expect(await reports(mode + definitions + calls("hero.ann:greet()"))).toEqual([]);
  });

  test("where the file checks no types", async () => {
    expect(await reports(lines("---", "typecheck: nocheck", "---") + GREETER + calls('hero.ann:greet("a")'))).toEqual([]);
  });
});

describe("what only Luau counts in `strict`", () => {
  test("is told without the hidden `self`", async () => {
    const definitions = kind("greet(name: string, other: string)", "  return 1", "end", "add(name: string, ...: number)", "  return 1", "end");
    const one = lines("function one()", '  return "a"', "end");
    const script = one + calls("hero.ann:add()", "hero.ann.add(hero.ann)", "hero.ann:greet(one())", "local v = hero.ann", "v = hero", 'v:greet("a")');
    expect(await reports(STRICT + definitions + script)).toEqual([
      said("hero.ann:add", "`add`", `at least 1 argument, ${NONE}`),
      said("hero.ann.add", "`add`", `at least 1 argument after \`self\`, ${NONE}`),
      greet("hero.ann:greet", "2 arguments, but only got 1"),
      greet("v:greet", "2 arguments, but only got 1"),
    ]);
  });
});

test("an edit counts the calls again", async () => {
  const wrong = greet("hero.ann:greet", "2 arguments, but only got 1");
  const made = said("new hero", "`init` of `hero`", "2 arguments, but only got 1");
  const session = livingSession({
    [MAIN]: calls('hero.ann:greet("a")', "local h = new hero(1)"),
    [OTHER]: lines("type Id = string") + kind("greet(name: string, other: Id)", "  return 1", "end", "init(a: number, b: Id)", "end") + lines("function late()", "  local none = 1", "end"),
  });
  expect((await session.step()).found).toEqual([made, wrong]);
  const steps: [string, string, string[]][] = [
    ["type Id = string", "type Id = string?", []],
    ["type Id = string?", "type Id = string", [made, wrong]],
    ["other: Id", "other: any", [made]],
    ["other: any", "other", [made, wrong]],
    ["local none = 1", "hero.ann.greet = late", [made]],
    ["hero.ann.greet = late", "local none = 1", [made, wrong]],
    ["b: Id", "b: any", [wrong]],
  ];
  for (const [from, to, expected] of steps) {
    session.edit(OTHER, from, to);
    expect((await session.step()).found).toEqual(expected);
  }
});
