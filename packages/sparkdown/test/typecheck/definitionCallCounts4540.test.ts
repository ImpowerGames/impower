import { describe, expect, test, vi } from "vitest";
import type { SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import { compileTyped, newTypeChecks } from "./compiledTypes";
import { inScene, shown, STRICT, withoutUnused, written } from "./typeReports";
import { compilerOf, edit, lines, MAIN, OTHER } from "./undeclaredPropertyReports";

vi.setConfig({ testTimeout: 60000 });

const told = (text: string, diagnostic: SparkDiagnostic): string => {
  const { needed, needed_min, needed_max, given, called } = (diagnostic.data as { values?: Record<string, unknown> } | undefined)?.values ?? {};
  return called === undefined ? shown(text, diagnostic) : [written(text, diagnostic), diagnostic.code, called, needed ?? (needed_min === undefined ? undefined : `${needed_min}-${needed_max}`), given].filter((part) => part !== undefined).join(" | ");
};

const reports = async (text: string, files: Record<string, string> = {}): Promise<string[]> => {
  const { program } = await compileTyped(compilerOf({ [MAIN]: text, ...files }), MAIN);
  return withoutUnused(program.diagnostics?.[MAIN]).map((diagnostic) => told(text, diagnostic));
};

const kind = (...body: string[]) => lines("define hero {", "  size = 1", ...body.map((line) => `  ${line}`), "}", "define hero.ann {}");
const GREETER = kind("greet(name: string, other: string)", "  return 1", "end");
const calls = (...written: string[]) => inScene(...written.map((call) => `& ${call}`));
const FEW = "hero.ann:greet | wrong-argument-count | greet | 2 | 1";
const MODES: [string, string][] = [
  ["the default mode", ""],
  ["`strict`", STRICT],
];

describe.each(MODES)("a wrong number of arguments in %s", (_, mode) => {
  test.each<[string, string]>([
    ['hero.ann:greet("a")', FEW],
    ["hero.ann:greet()", "hero.ann:greet | wrong-argument-count | greet | 2 | 0"],
    ['hero.ann:greet("a", "b", "c")', "hero.ann:greet | wrong-argument-count | greet | 2 | 3"],
    ['hero:greet("a")', "hero:greet | wrong-argument-count | greet | 2 | 1"],
    ['hero.ann.greet(hero.ann, "a")', "hero.ann.greet | wrong-argument-count-self | greet | 3 | 2"],
    ["hero.ann.greet(hero.ann)", "hero.ann.greet | wrong-argument-count-self | greet | 3 | 1"],
    ['hero.ann.greet(hero.ann, "a", "b", "c")', "hero.ann.greet | wrong-argument-count-self | greet | 3 | 4"],
    ['hero.ann["greet"](hero.ann, "a")', 'hero.ann["greet"] | wrong-argument-count-self | greet | 3 | 2'],
    ['hero.ann.greet("a")', "hero.ann.greet | missing-self | greet | 3 | 1"],
    ['hero.ann.greet("a", "b")', "hero.ann.greet | missing-self | greet | 3 | 2"],
    ["hero.ann.greet()", "hero.ann.greet | missing-self | greet | 3 | 0"],
    ['hero.ann.greet("a", "b", "c", "d")', "hero.ann.greet | wrong-argument-count-self | greet | 3 | 4"],
  ])("is reported once for `%s`", async (call, expected) => {
    expect(await reports(mode + GREETER + calls(call))).toEqual([expected]);
  });

  test.each<[string, string, string[]]>([
    ["function greet(…)", "function greet(name: string, other: string)", ["  return 1", "end"]],
    ["greet = function(self, …)", "greet = function(self, name: string, other: string)", ["  return 1", "end"]],
    ["greet(…) without types", "greet(name, other)", ["  return 1", "end"]],
  ])("is reported where the function is written as `%s`", async (_form, header, rest) => {
    expect(await reports(mode + kind(header, ...rest) + calls('hero.ann:greet("a")'))).toEqual([FEW]);
  });

  test("is reported in every place that holds a call", async () => {
    const call = 'hero.ann:greet("a")';
    const places = [
      inScene(`Hi {${call}} there.`),
      inScene("choose", `  * One {${call}}`, "    One.", "end"),
      inScene(`if ${call} then`, "  One.", "end"),
      inScene("cycle", `  | {${call}}`, "  | Two.", "end"),
      inScene("match 1", "  | 1 =>", `    & ${call}`, "  | other => One.", "end"),
      inScene("Hi.", "-> b", "branch b", `  & ${call}`, "end"),
      lines(`store s = ${call}`) + inScene("Hi {s}."),
      lines("function q()", `  local w = function() return ${call} end`, "  return w", "end") + inScene("Hi {q()}."),
      lines("define tool {", "  size = 1", "  chain()", `    return ${call}`, "  end", "}") + inScene("Hi."),
    ];
    for (const place of places) expect(await reports(mode + GREETER + place)).toEqual([FEW]);
  });

  test("is reported in the file that calls", async () => {
    expect(await reports(mode + calls('hero.ann:greet("a")'), { [OTHER]: GREETER })).toEqual([FEW]);
  });

  test("is reported through a local, a parameter of the kind's type, what `new` makes and a block", async () => {
    const definitions = GREETER + lines("define tool {", "  talk {", "    say = function(self, n: number) return n end", "  }", "}");
    const taking = lines("function take(h: hero)", '  h:greet("a")', '  h.greet(h, "a")', "end");
    const made = calls("local h = hero.ann", 'h:greet("a")', "local m = new hero()", 'm:greet("a")', 'new hero.ann():greet("a")', "tool.talk:say()");
    expect((await reports(mode + definitions + taking + made)).sort()).toEqual([
      "h.greet | wrong-argument-count-self | greet | 3 | 2",
      "h:greet | wrong-argument-count | greet | 2 | 1",
      "h:greet | wrong-argument-count | greet | 2 | 1",
      "m:greet | wrong-argument-count | greet | 2 | 1",
      "new hero.ann():greet | wrong-argument-count | greet | 2 | 1",
      "tool.talk:say | wrong-argument-count-one | say | 0",
    ]);
  });

  test("is reported for `new` by the nearest `init`", async () => {
    const definitions = kind("init(a: number, b: number)", "end") + lines("define hero.bob {", "  init = function(self)", "  end", "}");
    const made = calls("local a = new hero(1)", "local b = new hero(1, 2, 3)", "local c = new hero.ann()", "local d = new hero.bob(1)", "local e = new hero(1, 2)", "local f = new hero.bob()");
    expect(await reports(mode + definitions + made)).toEqual([
      "new hero | wrong-argument-count | new hero | 2 | 1",
      "new hero | wrong-argument-count | new hero | 2 | 3",
      "new hero.ann | wrong-argument-count | new hero.ann | 2 | 0",
      "new hero.bob | wrong-argument-count | new hero.bob | 0 | 1",
    ]);
  });

  test("gives what `new` makes to the first parameter of `init`, whatever its name", async () => {
    const definitions = kind("init = function(this, a: number)", "end") + lines("define box {", "  init = function()", "  end", "}");
    expect(await reports(mode + definitions + calls("local a = new hero(1)", "local b = new hero()", "local c = new box()", "local d = new box(1)", "local e = new hero(1, 2)"))).toEqual([
      "new hero | wrong-argument-count-one | new hero | 0",
      "new box | wrong-argument-count | new box | 0 | 1",
      "new hero | wrong-argument-count-one | new hero | 2",
    ]);
  });

  test("says which dot or colon was meant", async () => {
    const definitions = kind("wave()", "  return self.size", "end", "shout = function(who: string)", "  return who", "end", "tell = function(who, what, how)", "  return who", "end", "none = function()", "  return 1", "end");
    const wrong = calls("hero.ann.wave()", 'hero.ann:shout("a")', "hero.ann.shout()", 'hero.ann.shout("a")', "hero.ann:tell(1)", "hero.ann:tell(1, 2, 3)", "hero.ann.wave(hero.ann, 2)", "hero.ann:none()");
    expect(await reports(mode + definitions + wrong)).toEqual([
      "hero.ann.wave | missing-self-one | wave | 0",
      "hero.ann:shout | too-many-arguments-colon-one | shout | 2",
      "hero.ann.shout | wrong-argument-count-one | shout | 0",
      "hero.ann:tell | too-few-arguments-colon | tell | 3 | 2",
      "hero.ann:tell | too-many-arguments-colon | tell | 3 | 4",
      "hero.ann.wave | wrong-argument-count-self-one | wave | 2",
      "hero.ann:none | too-many-arguments-colon | none | 0 | 1",
    ]);
  });

  test.each([
    ["does not name it", "return 1"],
    ["names it in a comment", "return 1 -- not self"],
    ["names it in text", 'return "self"'],
    ["names a field", "return hero.ann.self"],
    ["holds a function with a `self` of its own", "return function(self) return self end"],
  ])("needs no hidden `self` where the function %s", async (_name, body) => {
    expect((await reports(mode + kind("declare self = 1", "bare()", `  ${body}`, "end") + calls("hero.ann.bare()"))).filter((report) => report.includes("| bare"))).toEqual([]);
  });

  test("counts parameters that take `nil` as ones that may be left out", async () => {
    const definitions = lines("type Maybe = string?") + kind("greet(a: string, b: Maybe, c: any)", "  return 1", "end", "init(a: Maybe)", "end");
    expect(await reports(mode + definitions + calls('hero.ann:greet("a")', 'hero.ann:greet("a", "b", 3)', "local a = new hero()", "hero.ann:greet()", 'hero.ann:greet("a", "b", 3, 4)'))).toEqual([
      "hero.ann:greet | wrong-argument-count-range | greet | 1-3 | 0",
      "hero.ann:greet | wrong-argument-count-range | greet | 1-3 | 4",
    ]);
  });

  test("names the least and the most where parameters may be left out", async () => {
    const definitions = kind("greet(a: string, b: string?)", "  return self", "end", "tell = function(who, what, how: any)", "  return who", "end", "init(a: number, b: number?)", "end");
    const wrong = calls("hero.ann.greet()", 'hero.ann.greet(hero.ann, "a", "b", "c")', "hero.ann:tell()", "hero.ann:tell(1, 2, 3)", "local a = new hero()");
    expect(await reports(mode + definitions + wrong)).toEqual([
      "new hero | wrong-argument-count-range | new hero | 1-2 | 0",
      "hero.ann.greet | missing-self-range | greet | 2-3 | 0",
      "hero.ann.greet | wrong-argument-count-self-range | greet | 2-3 | 4",
      "hero.ann:tell | too-few-arguments-colon-range | tell | 2-3 | 1",
      "hero.ann:tell | too-many-arguments-colon-range | tell | 2-3 | 4",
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
    ["a parameter whose type is an alias in a function", lines("function q()", "  type hero = { greet: (any, string) -> () }", "  local function take(h: hero)", '    h:greet("a")', "  end", "  return take", "end") + inScene("Hi {q()}.")],
    ["a parameter whose type is generic", lines("function take<hero>(h: hero)", '  h:greet("a")', "end") + inScene("Hi.")],
    ["a local with the kind's name", lines("function take(hero)", '  hero.ann:greet("a")', "end") + inScene("Hi.")],
    ["a value of a local with the kind's name", calls("local hero = { ann = { greet = function(self) return 1 end } }", "local h = hero.ann", "h:greet()") + lines("function take(hero)", "  local h = hero.ann", "  h:greet()", "end")],
    ["`self`", lines("define hero.eve {", "  meet()", '    self:greet("a")', "  end", "}") + inScene("Hi.")],
  ])("for %s", async (_, script) => {
    expect(await reports(GREETER + script)).toEqual([]);
  });

  test("for a local whose type is an alias in a scene, where the alias itself is an error", async () => {
    const scene = inScene("type hero = { greet: (any, string) -> () }", "& local h: hero = { greet = function(self, a) end }", '& h:greet("a")');
    expect(await reports(GREETER + scene)).toEqual([expect.stringMatching(/^severity 1 type hero = /)]);
  });

  test("where the property has a type of its own", async () => {
    const definitions = lines("define hero {", "  greet: (any, number?) -> number = function(self, n)", "    return 1", "  end", "}", "define hero.ann {}");
    for (const mode of ["", STRICT]) expect(await reports(mode + definitions + calls("hero.ann:greet()"))).toEqual([]);
  });

  test.each([
    ["the property", ["init: (any, number?) -> () = function(self, n)", "end"]],
    ["the mark `...` of its level", ["...: (any, number?) -> ()", "init = function(self, n)", "end"]],
  ])("for `new` where the type of `init` is written on %s", async (_, body) => {
    const definitions = lines("define hero {", ...body.map((line) => `  ${line}`), "}", "define hero.ann {}");
    for (const mode of ["", STRICT]) expect(await reports(mode + definitions + calls("local a = new hero()", "local b = new hero.ann()", "local c = new hero(1)"))).toEqual([]);
  });

  test("where the file checks no types", async () => {
    expect(await reports(lines("---", "typecheck: nocheck", "---") + GREETER + calls('hero.ann:greet("a")'))).toEqual([]);
  });
});

describe("what only Luau counts in `strict`", () => {
  test("is told without the hidden `self`", async () => {
    const definitions = kind("greet(name: string, other: string)", "  return 1", "end", "add(name: string, ...: number)", "  return 1", "end", "put(a: string, b: string, ...: number)", "  return 1", "end");
    const one = lines("function one()", '  return "a"', "end");
    const script = one + calls("hero.ann:add()", "hero.ann:put()", 'hero.ann:put("a")', "hero.ann:greet(one())", "local v = hero.ann", "v = hero", 'v:greet("a")');
    expect(await reports(STRICT + definitions + script)).toEqual([
      "hero.ann:add | too-few-arguments-one | add | 0",
      "hero.ann:put | too-few-arguments | put | 2 | 0",
      "hero.ann:put | too-few-arguments | put | 2 | 1",
      FEW,
      "v:greet | wrong-argument-count | greet | 2 | 1",
    ]);
  });

  test("keeps Luau's words for a table of the script whose function takes another number", async () => {
    const script = calls("local v: { greet: () -> number } = { greet = function() return 1 end }", "v:greet()", "local w: { greet: (number) -> number } = { greet = function(x) return x end }", "w:greet(1)");
    expect(await reports(STRICT + GREETER + script)).toEqual([expect.stringContaining("Function expects 0 arguments, but 1 is specified"), expect.stringContaining("Function expects 1 argument, but 2 are specified")]);
  });
});

test("an edit counts the calls again", async () => {
  const made = "new hero | wrong-argument-count | new hero | 2 | 1";
  const texts: Record<string, string> = {
    [MAIN]: calls('hero.ann:greet("a")', "local h = new hero(1)"),
    [OTHER]: lines("type Id = string") + kind("greet(name: string, other: Id)", "  return 1", "end", "init(a: number, b: Id)", "end") + lines("function late()", "  local none = 1", "end"),
  };
  const compiler = compilerOf(texts);
  const checks = newTypeChecks();
  const reported = async () => withoutUnused((await compileTyped(compiler, MAIN, checks)).program.diagnostics?.[MAIN]).map((diagnostic) => told(texts[MAIN]!, diagnostic));
  expect(await reported()).toEqual([made, FEW]);
  const steps: [string, string, string[]][] = [
    ["type Id = string", "type Id = string?", []],
    ["type Id = string?", "type Id = string", [made, FEW]],
    ["other: Id", "other: any", [made]],
    ["other: any", "other", [made, FEW]],
    ["local none = 1", "hero.ann.greet = late", [made]],
    ["hero.ann.greet = late", "local none = 1", [made, FEW]],
    ["b: Id", "b: any", [FEW]],
  ];
  for (const [from, to, expected] of steps) {
    edit(compiler, OTHER, from, to);
    texts[OTHER] = texts[OTHER]!.replace(from, to);
    expect(await reported()).toEqual(expected);
    expect(await reports(texts[MAIN]!, { [OTHER]: texts[OTHER]! })).toEqual(expected);
  }
});
