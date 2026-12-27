import { describe, expect, test, vi } from "vitest";
import { compileTyped } from "./compiledTypes";
import { askSparkdown } from "./luauCompletions";
import { inScene, livingSession, reports, STRICT, wrong } from "./typeReports";
import { compilerOf, lines, MAIN, OTHER } from "./undeclaredPropertyReports";

vi.setConfig({ testTimeout: 60000 });

const kind = (...body: string[]) => lines("define hero {", ...body.map((line) => `  ${line}`), "}", "define hero.ann {}");

const FORMS: [string, string][] = [
  ["function greet(…)", "function greet(who: string): string"],
  ["greet(…)", "greet(who: string): string"],
  ["greet = function(self, …)", "greet = function(self, who: string): string"],
];

const GREETER = kind("greet(who: string): string", '  return "Hi " .. who', "end");

const PLACES: [string, (call: string) => string][] = [
  ["a scene's line", (call) => inScene(`& ${call}`)],
  ["a story line", (call) => inScene(`{${call}}`)],
  ["a function", (call) => lines("function inside()", `  ${call}`, "end", inScene("Hi."))],
];

describe("a call of a definition's function", () => {
  describe.each(FORMS)("written as `%s`", (_, header) => {
    const greeter = kind(header, '  return "Hi " .. who', "end");
    test.each(PLACES)("is held to the parameter types in %s", async (_place, at) => {
      expect(await reports(STRICT + greeter + at("hero.ann:greet(5)"))).toEqual([wrong("5", "string", "number")]);
      expect(await reports(STRICT + greeter + at("hero.ann.greet(hero.ann, 5)"))).toEqual([wrong("5", "string", "number")]);
      expect(await reports(STRICT + greeter + at('hero.ann:greet("Bob")'))).toEqual([]);
    });
    test("has the result's type", async () => {
      expect(await reports(STRICT + greeter + inScene('& local n: number = hero.ann:greet("Bob")', "{n}"))).toEqual([wrong('hero.ann:greet("Bob")', "number", "string")]);
    });
    test("is silent in the default mode", async () => {
      expect(await reports(greeter + inScene("& hero.ann:greet(5)", '& local n: number = hero.ann:greet("Bob")', "{n}"))).toEqual([]);
    });
  });

  test.each([
    ["the kind", "hero:greet(5)"],
    ["what `new` makes of the kind", "new hero():greet(5)"],
    ["what `new` makes of a definition", "new hero.ann():greet(5)"],
    ["a name in brackets", 'hero.ann["greet"](hero.ann, 5)'],
  ])("is checked through %s", async (_, call) => {
    expect(await reports(STRICT + GREETER + inScene(`& ${call}`))).toEqual([wrong("5", "string", "number")]);
  });

  test("is held to the number of arguments in `strict`, with `self` counted", async () => {
    const calls = inScene("& hero.ann:greet()", '& hero.ann:greet("a", 1)', '& hero.ann.greet("a")', '& hero.greet("a")');
    const expected = ["but only 1 is specified", "but 3 are specified", "but only 1 is specified", "but only 1 is specified"];
    expect(await reports(STRICT + GREETER + calls)).toEqual(expected.map((given) => expect.stringContaining(`Function expects 2 arguments, ${given}`)));
    expect(await reports(GREETER + calls)).toEqual([]);
  });

  test("may stand where the function is known to be there", async () => {
    expect(await reports(STRICT + GREETER + inScene("if hero.ann.greet then", '  & hero.ann:greet("a")', "  & hero.ann:greet(5)", "end"))).toEqual([wrong("5", "string", "number")]);
  });

  test("is checked through a local and a parameter of the kind's type", async () => {
    const taking = lines("function take(h: hero)", "  h:greet(5)", "end");
    expect(await reports(STRICT + GREETER + taking + inScene("& local h = hero.ann", "& h:greet(6)", "& take(h)"))).toEqual([wrong("5", "string", "number"), wrong("6", "string", "number")]);
  });

  test("is checked where the function stands in a block or a table", async () => {
    const definitions = kind("talk {", "  say = function(self, n: number) end", "}", "lit = { say = function(self, n: number) end }");
    expect(await reports(STRICT + definitions + inScene('& hero.ann.talk:say("a")', '& hero.ann.lit:say("b")', "& hero.ann.talk:say(1)"))).toEqual([
      wrong('"a"', "number", "string"),
      wrong('"b"', "number", "string"),
    ]);
  });

  test("is checked for a function that only the definition or its parent gives", async () => {
    const definitions = lines("define hero {}", "define hero.ann {", "  wave(n: number)", "  end", "}", "define hero.eve as ann {}");
    expect(await reports(STRICT + definitions + inScene('& hero.ann:wave("a")', '& hero.eve:wave("b")'))).toEqual([wrong('"a"', "number", "string"), wrong('"b"', "number", "string")]);
  });
});

describe("a header", () => {
  const strictly = async (header: string, ...calls: string[]) => reports(STRICT + lines('type Mood = "calm" | "angry"') + kind(header, "end") + inScene(...calls.map((call) => `& ${call}`)));

  test("may have no `self`, for a call with a dot", async () => {
    const definitions = kind("shout = function(who: string): string", "  return who", "end");
    const calls = inScene("& hero.ann.shout(5)", '& hero.ann.shout("a")', '& local n: number = hero.ann.shout("b")', "{n}");
    expect(await reports(STRICT + definitions + calls)).toEqual([wrong("5", "string", "number"), wrong('hero.ann.shout("b")', "number", "string")]);
  });
  test("without written types leaves its calls unchecked", async () => {
    expect(await strictly("greet(who)", "hero.ann:greet(5)", "hero.ann:greet()", "local n: number = hero.ann:greet({})")).toEqual([]);
  });
  test("leaves what it does not type as any", async () => {
    expect(await strictly("greet(who: string, loud)", 'hero.ann:greet("a", 5)', 'local n: number = hero.ann:greet("a")', "hero.ann:greet(5)")).toEqual([wrong("5", "string", "number")]);
  });
  test("takes any `self`, whatever type is written for it", async () => {
    expect(await strictly("greet = function(self: hero, n: number)", "hero:greet(1)", "hero.ann.greet(5, 1)", 'hero.ann:greet("a")')).toEqual([wrong('"a"', "number", "string")]);
  });
  test("may have optional parameters", async () => {
    expect(await strictly("greet(a: number, b: string?)", "hero.ann:greet(1)", 'hero.ann:greet(1, "a")', "hero.ann:greet(1, 2)")).toEqual([wrong("2", "string?", "number")]);
  });
  test("may take any number of values", async () => {
    expect(await strictly("greet(...: number)", "hero.ann:greet()", "hero.ann:greet(1, 2)", 'hero.ann:greet(1, "a")')).toEqual([wrong('"a"', "number", "string")]);
  });
  test("may be generic", async () => {
    expect(await strictly("greet = function<T>(self, a: T): T", "local n: number = hero.ann:greet(1)", 'local m: number = hero.ann:greet("a")')).toHaveLength(1);
  });
  test("may name an alias of its file and a kind", async () => {
    expect(await strictly("greet(m: Mood, h: hero)", 'hero.ann:greet("calm", hero.ann)', 'hero.ann:greet("calm", 5)', 'hero.ann:greet("sad", hero.ann)')).toEqual([
      wrong("5", "hero", "number"),
      wrong('"sad"', '"angry" | "calm"', '"sad"'),
    ]);
  });
});

describe("where the function cannot be known, nothing is said", () => {
  const TWO = lines(
    "define hero {",
    "  greet(who: string): string",
    "    return who",
    "  end",
    "}",
    "define hero.ann {}",
    "define hero.bob {",
    "  greet(who: number): string",
    '    return "a"',
    "  end",
    "}",
    "define villain {",
    "  greet(who: number): string",
    '    return "a"',
    "  end",
    "}",
    "define villain.zed {}",
  );

  test("a definition with a function of its own, and its kind", async () => {
    const taking = lines("function take(h: hero)", "  h:greet(5)", '  h:greet("a")', "end");
    expect(await reports(STRICT + TWO + taking + inScene("& hero.bob:greet(5)", '& hero.bob:greet("a")', "& hero:greet(5)", "& take(hero.bob)", "& take(hero.ann)"))).toEqual([]);
    expect(await reports(STRICT + TWO + inScene("& hero.ann:greet(5)"))).toEqual([wrong("5", "string", "number")]);
  });
  test("a value of one of two kinds", async () => {
    expect(await reports(STRICT + TWO + lines("store day = true") + inScene("& local e = if day then hero.ann else villain.zed", "& e:greet(5)"))).toEqual([]);
  });
  test("`self` in another function of the definition", async () => {
    expect(await reports(STRICT + kind("greet(who: string)", "end", "wave()", "  self:greet(5)", "end") + inScene("& hero.ann:wave()"))).toEqual([]);
  });
  test.each([
    ["to the property", "& hero.ann.greet = function(self, n: number) end"],
    ["as a function statement", "& function hero.ann.greet(self, n: number) end"],
    ["by a computed key", '& local key: any = "greet"\n  & hero.ann[key] = function(self, n: number) end'],
  ])("a function that a script assigns %s", async (_, assigned) => {
    expect((await reports(STRICT + GREETER + inScene(assigned, "& hero.ann:greet(5)"))).filter((report) => report.startsWith("5"))).toEqual([]);
  });
  test("an `override` that gives another function, and a definition that gives no function", async () => {
    const definitions = GREETER + lines("override hero.ann {", "  greet = function(self, who: number) end", "}", "define hero.cat {", "  greet = 5", "}");
    expect(await reports(STRICT + definitions + inScene("& hero.ann:greet(5)", "& hero.cat:greet(5)"))).toEqual([]);
  });
  test.each(["greet = {}", "greet {}", "greet = { power = 1 }"])("a definition that writes `%s`", async (table) => {
    const taking = lines("define hero.cat {", `  ${table}`, "}", "function take(h: hero)", "  h:greet(5)", "end");
    expect(await reports(STRICT + GREETER + taking + inScene("& take(hero.cat)"))).toEqual([]);
  });
  test("a definition written in a function", async () => {
    const late = lines("function make()", "  define hero.late {", "    greet(who: number)", "    end", "  }", "end");
    expect(await reports(STRICT + GREETER + late + inScene("& hero.late:greet(5)", "& hero:greet(5)"))).toEqual([]);
  });
});

describe("a table given where a value of the kind is wanted", () => {
  const given = (table: string) => GREETER + inScene(`& local h: hero = ${table}`, "{h.greet}");
  const FITTING = "{ greet = function(self, who: string): string return who end }";
  test("needs the function that a header types", async () => {
    expect(await reports(STRICT + given("{}"))).toEqual([expect.stringContaining("missing field 'greet'")]);
    expect(await reports(STRICT + given("{ greet = 5 }"))).toEqual([wrong("5", "(any, string) -> string", "number")]);
    expect(await reports(STRICT + given(FITTING))).toEqual([]);
    expect(await reports(given("{}"))).toEqual([]);
  });
  test("needs a typed `init` as well, and nothing more than all of the fields", async () => {
    const definitions = STRICT + kind('name = "Ann"', "greet(who: string): string", "  return who", "end", "init(name: string)", "end");
    const table = (...fields: string[]) => definitions + inScene(`& local h: hero = { ${fields.join(", ")} }`, "{h.name}");
    const GREET = "greet = function(self, who: string): string return who end";
    const INIT = "init = function(self, name: string) end";
    expect(await reports(table('name = "a"'))).toEqual([expect.stringMatching(/missing fields (?=.*'greet').*'init'/)]);
    expect(await reports(table('name = "a"', GREET))).toEqual([expect.stringContaining("missing field 'init'")]);
    expect(await reports(table('name = "a"', GREET, INIT))).toEqual([]);
  });
  test("does not need one without types in its header", async () => {
    expect(await reports(STRICT + kind("greet(who)", "end") + inScene("& local h: hero = {}", "{h.greet}"))).toEqual([]);
  });
});

describe("definitions of a kind in two files", () => {
  const other = (type: string, header: string) => lines(`type Id = ${type}`, "define hero.zed {", `  ${header}`, "  end", "}");
  test("agree where their headers name only Luau's own types", async () => {
    const text = STRICT + kind("greet(who: string)", "end") + inScene("& hero.zed:greet(5)");
    expect(await reports(text, { [OTHER]: other("number", "greet(name: string)") })).toEqual([wrong("5", "string", "number")]);
  });
  test("are not compared where a header names an alias", async () => {
    const text = STRICT + lines("type Id = string") + kind("greet(who: Id)", "end") + inScene("& hero.zed:greet(5)", "& hero.ann:greet(6)");
    expect(await reports(text, { [OTHER]: other("number", "greet(who: Id)") })).toEqual([wrong("6", "string", "number")]);
  });
});

describe("`new` holds its arguments to the nearest `init`", () => {
  const MAKERS = lines(
    "define hero {",
    '  owner = "x"',
    "  init = function(self, owner: string)",
    "    self.owner = owner",
    "  end",
    "}",
    "define hero.ann {}",
    "define hero.bob {",
    "  init(size: number)",
    "  end",
    "}",
    "define hero.kid as bob {}",
  );
  test("of the kind, the definition or its parent", async () => {
    const wrongly = inScene("& local a = new hero(5)", "& local b = new hero.ann(6)", '& local c = new hero.bob("c")', '& local d = new hero.kid("d")');
    expect(await reports(STRICT + MAKERS + wrongly)).toEqual([wrong("5", "string", "number"), wrong("6", "string", "number"), wrong('"c"', "number", "string"), wrong('"d"', "number", "string")]);
    const rightly = inScene('& local a = new hero("a")', '& local b = new hero.ann("b")', "& local c = new hero.bob(1)", "& local d = new hero.kid(2)", "{a.owner}");
    expect(await reports(STRICT + MAKERS + rightly)).toEqual([]);
    expect(await reports(MAKERS + wrongly)).toEqual([]);
  });
  test.each([
    ["define hero.cat {", "  init = {}", "}"],
    ["define hero.cat {", "  init {}", "}"],
    ["define hero.cat {}", "override hero.cat {", "  init = {}", "}"],
  ])("and to none where a table stands in its place: %s %s %s", async (...cat) => {
    expect(await reports(STRICT + MAKERS + lines(...cat) + inScene("& local a = new hero.cat(5)", "{a.owner}"))).toEqual([]);
  });
  test.each([
    ["a `replace` without one", ["replace hero.bob {", '  owner = "y"', "}"], "string"],
    ["a `replace` with one", ["replace hero.bob {", "  init(is: boolean)", "  end", "}"], "boolean"],
    ["a `replace` after an `override`", ["override hero.bob {", "  init(is: boolean)", "  end", "}", "replace hero.bob {}"], "string"],
    ["an `override` after a `replace`", ["replace hero.bob {}", "override hero.bob {", "  init(is: boolean)", "  end", "}"], "boolean"],
  ])("that is left by %s", async (_, amendments, type) => {
    const calls = inScene("& local a = new hero.bob(5)", "& local b = new hero.kid(6)");
    const expected = [wrong("5", type, "number"), wrong("6", type, "number")];
    expect(await reports(STRICT + MAKERS + lines(...amendments) + calls)).toEqual(expected);
    expect(await reports(STRICT + lines(...amendments) + MAKERS + calls)).toEqual(expected);
  });
  test("and to their number in `strict`", async () => {
    const calls = inScene("& local a = new hero()", '& local b = new hero("b", 2)');
    const expected = ["but none are specified", "but 2 are specified"];
    expect(await reports(STRICT + MAKERS + calls)).toEqual(expected.map((given) => expect.stringContaining(`Function expects 1 argument, ${given}`)));
    expect(await reports(MAKERS + calls)).toEqual([]);
  });
  test("and says nothing where there is none, or none with types", async () => {
    const definitions = lines("define plain {", "  size = 1", "}", "define loose {", "  init(a)", "  end", "}");
    expect(await reports(STRICT + definitions + inScene("& local a = new plain({})", "& local b = new loose({})", "& local c: plain = a", "{a.size}"))).toEqual([]);
  });
  test("and keeps the type of what it makes", async () => {
    expect(await reports(STRICT + MAKERS + inScene('& local a = new hero("a")', "& a.owner = 5"))).toEqual([wrong("5", "StoryText | string", "number")]);
  });
});

describe("what `new` is given gets one warning", () => {
  const INIT = ["  init(name: string)", "  end"];
  const plain = (...body: string[]) => lines("define hero {", "  size = 1", ...body, "}", "define hero.ann {}");
  const unused = "5: `hero` has no `init`, so this is not used. `new` takes only a table of its properties here: `new hero { … }`.";
  const MADE = inScene("& local a = new hero(5)", "{a.size}");

  test.each<[string, string, string[], string[]]>([
    ["with an `init`", plain(...INIT), [wrong("5", "string", "number")], []],
    ["with an `init` without types", plain("  init(name)", "  end"), [], []],
    ["with an `init` that only an `override` gives", plain() + lines("override hero {", "  declare init = function(self, name: string) end", "}"), [wrong("5", "string", "number")], []],
    ["without an `init`", plain(), [unused], [unused]],
  ])("%s", async (_, definitions, strict, byDefault) => {
    expect(await reports(STRICT + definitions + MADE)).toEqual(strict);
    expect(await reports(definitions + MADE)).toEqual(byDefault);
  });

  test("for a table where the `init` wants text", async () => {
    const made = inScene('& local a = new hero { size = "x", nope = 1 }', "{a.size}");
    expect(await reports(STRICT + plain(...INIT) + made)).toEqual([wrong('{ size = "x", nope = 1 }', "string", "{ nope: number, size: string }")]);
    expect(await reports(plain(...INIT) + made)).toEqual([]);
  });

  test("for a list with a gap, which only a kind without an `init` is told about", async () => {
    const given = "{ layers = { [2] = { x = 1 } } }";
    const made = inScene(`& local a = new shadow ${given}`, "{a.layers}");
    const init = (type: string) => lines("override shadow {", `  declare init = function(self, given: ${type}) end`, "}");
    const gap = "2: The numbers of a list must run from 1 without a gap.";
    for (const mode of [STRICT, ""]) {
      expect(await reports(mode + made)).toEqual([gap]);
      expect(await reports(mode + init("any") + made)).toEqual([]);
    }
    expect(await reports(STRICT + init("string") + made)).toEqual([expect.stringContaining(`${given}: Expected this to be 'string'`)]);
  });

  test("and is not held to the only `init` where a `replace` takes it away", async () => {
    const definitions = plain() + lines("define hero.bob {", "  declare init = function(self, name: string) end", "}", "replace hero.bob {}");
    const made = inScene("& local a = new hero.bob(5)", "{a.size}");
    for (const mode of [STRICT, ""]) expect((await reports(mode + definitions + made)).filter((report) => report.includes("Expected"))).toEqual([]);
  });

  test.each([
    ["the kind", "hero.init = give"],
    ["a local that holds the kind", "local kind = hero\n  kind.init = give"],
    ["a parameter that may be the kind", "give.init = give"],
    ["a variable that is given the kind", "local kind = nil\n  kind = hero\n  kind.init = give"],
  ])("and none where a script assigns the `init` of %s", async (_, assigned) => {
    const script = `function _set(give)\n  ${assigned}\nend\n`;
    for (const mode of [STRICT, ""]) for (const init of [INIT, []]) expect((await reports(mode + plain(...init) + script + MADE)).filter((report) => report.startsWith("5"))).toEqual([]);
  });
});

describe("the checker's own names stay out of what an author reads", () => {
  const TYPED = kind("greet(who: string)", "end", "init(who: string)", "end");
  const probe = (type: string, value: string, before = "") => STRICT + TYPED + before + lines("function probe()", `  local x: ${type} = ${value}`, "  return x", "end") + inScene("Hi.");
  const KEYS = lines("type function keys(t)", "  local all = nil", "  for key in t:properties() do", "    all = if all then types.unionof(all, key) else key", "  end", "  return all", "end");
  const namesIn = (text = "") => [...new Set(text.match(/(?<=['"`\\])\w+(?=['"`\\])/g))].filter((name) => ["ann", "greet", "init", "make", "new", "value"].includes(name)).sort();

  test("the fields that a table lacks", async () => {
    const [message, ...more] = await reports(probe("typeof(hero)", "{}"));
    expect(more).toEqual([]);
    expect(namesIn(message!.slice(message!.indexOf("missing")))).toEqual(["ann", "greet", "init"]);
  });

  test("the reasons of a mismatch", async () => {
    const text = probe("typeof(hero)", "tool", lines("define tool {", "  size = 1", "}"));
    const { program } = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
    const messages = (program.diagnostics?.[MAIN] ?? []).filter(({ origin }) => origin === "types").map(({ message }) => JSON.stringify(message));
    expect(messages).toHaveLength(1);
    expect(namesIn(messages[0])).toEqual(["ann", "greet", "init"]);
    expect(messages[0]).not.toMatch(/u0001|x01/);
  });

  test("the properties a script's type function walks", async () => {
    expect(await reports(probe("keys<typeof(hero)>", "5", KEYS))).toEqual([wrong("5", '"ann" | "greet" | "init"', "number")]);
  });

  test("the completions of the kind's names", async () => {
    for (const form of ['hero["¦"]', "hero[¦]", "hero.¦"]) {
      const answer = await askSparkdown(STRICT + TYPED + lines("function probe()", `  return ${form}`, "end"));
      if (answer.status !== "ok") throw new Error(JSON.stringify(answer));
      const names = answer.entries.filter(({ kind }) => kind === "string" || kind === "property").map(({ name }) => name.replaceAll('"', ""));
      expect(names.sort()).toEqual(["ann", "greet", "init"]);
    }
  });
});

describe("an edit", () => {
  const both = [wrong("5", "string", "number"), wrong("6", "string", "number")];
  test.each<[string, [string, string, string[]][]]>([
    ["an alias", [["type Id = string", "type Id = number", []], ["type Id = number", "type Id = string", both]]],
    ["a header", [["greet(who: Id)", "greet(who)", [both[1]!]], ["greet(who)", "greet(who: string)", both]]],
    ["an assignment", [["local none = 1", "hero.ann.greet = none", [both[1]!]], ["hero.ann.greet = none", "local none = 1", both]]],
    ["a definition", [["hero.ann {}", "hero.ann {\n  greet(n: number)\n  end\n}", [both[1]!]], ["greet(n: number)", "greet(n: Id)", both]]],
    ["`init`", [["init(who: Id)", "init(who: number)", [both[0]!]], ["init(who: number)", "init(who: string)", both]]],
    ["a `replace`", [["type Id = string", "type Id = string\nreplace hero.ann {\n  init(n: number)\n  end\n}", [both[0]!]], ["replace hero.ann", "replace hero.bob", both]]],
  ])("of %s checks the calls again", async (_, steps) => {
    const session = livingSession({
      [MAIN]: STRICT + inScene("& hero.ann:greet(5)", "& local h = new hero.ann(6)"),
      [OTHER]: lines("type Id = string") + kind("greet(who: Id)", "end", "init(who: Id)", "end") + lines("define hero.bob {}", "function late()", "  local none = 1", "end"),
    });
    expect((await session.step()).found).toEqual(both);
    for (const [from, to, expected] of steps) {
      session.edit(OTHER, from, to);
      expect((await session.step()).found).toEqual(expected);
    }
  });
});
