import { describe, expect, test } from "vitest";
import { inScene, livingSession, reports, SCENE, STRICT, wrong } from "./typeReports";
import { lines, MAIN, OTHER } from "./undeclaredPropertyReports";

const LIMIT = 60_000;
const TYPES = lines('type Mood = "calm" | "angry"', "type Opt = { duration: number? }", "type Home = { town: string }");
const WORDS = '"angry" | "calm"';

const kind = (declared: string) => TYPES + lines("define hero {", `  ${declared}`, "}");
const giving = (declared: string, given: string, before = "") => before + kind(declared) + lines("define hero.bob {", `  ${given}`, "}") + SCENE;

const withoutReason = (report: string): string => report.replace(/; $/, "");

const inBothModes = async (text: string, files: Record<string, string> = {}): Promise<string[]> => {
  const found = (await reports(text, files)).map(withoutReason);
  expect((await reports(STRICT + text, files)).map(withoutReason)).toEqual(found);
  return found;
};

const slow = (type: string, value = '"slow"') => [wrong(value, type, "string")];

describe("a text given to a written table type (I-4869)", { timeout: LIMIT }, () => {
  test.each([
    ["fields that may all be left out", "{ duration: number? }", "{ duration: number? }"],
    ["the name of such a table", "Opt", "Opt"],
    ["a table that may be left out", "Opt?", "Opt?"],
    ["one of two tables", "{ a: number? } | { b: string? }", "{ a: number? } | { b: string? }"],
    ["a table or a number", "Opt | number", "Opt | number"],
    ["a table or story text", "Opt | StoryText", "Opt | StoryText"],
    ["two tables in one", "Opt & { x: number? }", "Opt & { x: number? }"],
    ["a field that is needed", "Home", "Home"],
    ["a list", "{ number }", "{number}"],
    ["a map", "{ [string]: number }", "{ [string]: number }"],
  ])("%s", async (_, type, shown) => {
    expect(await inBothModes(giving(`timing: ${type} = nil :: any`, 'timing = "slow"'))).toEqual(slow(shown));
    expect(await inBothModes(giving(`profile: { at: ${type} } = { at = nil :: any }`, 'profile { at = "slow" }'))).toEqual(slow(shown));
  });

  test("a word that is none of the type's words", async () => {
    expect(await inBothModes(giving('timing: Mood | Opt = "calm"', 'timing = "slow"'))).toEqual([wrong('"slow"', `${WORDS} | Opt`, '"slow"')]);
  });

  test.each([
    ["an item of a list", "steps: { Opt } = {}", 'steps = { "slow" }'],
    ["an item of a list in a block", "profile: { steps: { Opt } } = { steps = {} }", 'profile { steps = { "slow" } }'],
    ["an entry of a map", "points: { [string]: Opt } = {}", 'points { a = "slow" }'],
    ["an entry of a map in a table", "points: { [string]: Opt } = {}", 'points = { a = "slow" }'],
    ["a property under `...`", "stats { ...: Opt }", 'stats { a = "slow" }'],
    ["a block in a block", "profile: { at: { x: Opt } } = { at = { x = {} } }", 'profile { at { x = "slow" } }'],
  ])("%s", async (_, declared, given) => {
    expect(await inBothModes(giving(declared, given))).toEqual(slow("Opt"));
  });

  test("in the kind, a child, an `override`, a `replace` and a definition in a function", async () => {
    expect(await inBothModes(kind('timing: Opt = "slow"') + SCENE)).toEqual(slow("Opt"));
    const base = kind("timing: Opt = {}") + lines("define hero.bob {}");
    const given = '  timing = "slow"';
    for (const header of ["define hero.kim as bob", "override hero.bob", "override hero", "replace hero.bob"]) expect(await inBothModes(base + lines(`${header} {`, given, "}") + SCENE)).toEqual(slow("Opt"));
    expect(await inBothModes(base + lines("function make()", "  define hero.kim {", `  ${given}`, "  }", "end") + SCENE)).toEqual(slow("Opt"));
  });

  test("on a property that a definition or an `override` declares", async () => {
    const own = kind("size = 1") + lines("override hero {", "  declare timing: Opt = {}", "}", "define hero.kim {", "  declare extra: Opt = {}", "}");
    const given = lines("define hero.bob {", '  timing = "slow"', "}", "override hero.kim {", '  extra = "slow"', "}");
    expect(await inBothModes(own + given + SCENE)).toEqual([...slow("Opt"), ...slow("Opt")]);
  });

  test.each([
    ["a store", 'store word = "slow"', "word"],
    ["a store with a written type", 'store word: string = "slow"', "word"],
    ["a constant", 'const word = "slow"', "word"],
  ])("by %s", async (_, declares, value) => {
    const text = giving("timing: Opt = {}", `timing = ${value}`);
    expect(await inBothModes(lines(declares) + text)).toEqual(slow("Opt", value));
    expect(await inBothModes(text, { [OTHER]: lines(declares) })).toEqual(slow("Opt", value));
  });

  test.each([
    ["a text with a cast", [], '"slow" :: string'],
    ["a store that starts with one", ['store word = "slow" :: string'], "word"],
    ["a store that starts with joined text", ['store word = "slo" .. "w"'], "word"],
    ["a store that starts with joined names", ['const first = "slo"', 'const joined = first .. "w"', 'store word = "a" .. joined'], "word"],
  ])("by %s, in a property and in a list", async (_, declares, value) => {
    for (const [declared, given] of [
      ["timing: Opt = {}", `timing = ${value}`],
      ["steps: { Opt } = {}", `steps = { ${value} }`],
    ] as const) {
      const text = giving(declared, given);
      expect(await inBothModes(lines(...declares) + text)).toEqual(slow("Opt", value));
      expect(await inBothModes(text, { [OTHER]: lines(...declares) })).toEqual(slow("Opt", value));
    }
  });

  test.each(["string", "string?", "string | nil"])("a cast to `%s` in its place is held to its type, also on a right word", async (type) => {
    const value = `"calm" :: ${type}`;
    for (const declared of ['timing: Mood | Opt = "calm"', "timing: Opt? = nil"]) expect((await inBothModes(giving(declared, `timing = ${value}`))).map((report) => report.split(": Expected")[0])).toEqual([value]);
  });

  test("by a field of a store", async () => {
    expect(await inBothModes(giving("timing: Opt = {}", "timing = held.word", lines('store held = { word = "slow" }')))).toEqual(slow("Opt", "held.word"));
  });

  describe("in what `new` is given", () => {
    const VALUES = lines('store word = "slow"', 'store plain: string = "slow"', 'const fixed = "slow"', 'const joined = "a" .. fixed', "const two = 2", "store n = 1", "store maybe: { duration: number? }? = nil", "store full = { duration = 1 }");
    const made = (value: string, type = "Opt") => VALUES + kind(`timing: ${type} = nil :: any`) + inScene(`& print(new hero({ timing = ${value} }))`);

    test.each(['"slow"', "word", "plain", "fixed", "joined", '"a" .. word', '"a" .. plain', '"a" .. fixed', '"a" .. joined', '"a" .. n .. 2', '"a" .. two', "`a {n}`"])("%s", async (value) => {
      expect(await inBothModes(made(value))).toEqual(slow("Opt", value));
    });

    test.each([
      ['if n > 0 then "slow" else "fast"', ['"slow"', '"fast"']],
      ['if n > 0 then "slow" else full', ['"slow"']],
      ["(if n > 0 then full else (word))", ["word"]],
      ['maybe or "slow"', ['"slow"']],
      ['word or "fast"', ["word"]],
      ['n > 0 and "slow" or full', ['"slow"']],
      ['if n > 0 then maybe or "deep" else full', ['"deep"']],
      ["n > 0 and full or { duration = 2 }", []],
      ["word and full", []],
    ])("%s", async (value, texts) => {
      expect(await inBothModes(made(value))).toEqual(texts.flatMap((text) => slow("Opt", text)));
    });

    test.each(['maybe or "slow"', 'n > 0 and "slow" or full', "word or full"])("%s has one message where a field is needed", async (value) => {
      const found = await inBothModes(made(value, "{ duration: number }"));
      expect(found.map((report) => report.split(": ")[0])).toEqual([value]);
    });

    test("a store whose written type is made of words", async () => {
      const stores = lines('type Word = "slow" | "fast"', 'store inline: "slow" | "fast" = "slow"', 'store named: Word = "slow"', 'store left_out: Word? = "slow"', 'store with_nil: Word | nil = "slow"', 'store text_or_nil: string | nil = "slow"');
      for (const value of ["inline", "named"]) {
        expect(await inBothModes(stores + made(value))).toEqual([wrong(value, "Opt", '"fast" | "slow"')]);
        expect(await inBothModes(made(value), { [OTHER]: stores })).toEqual([wrong(value, "Opt", '"fast" | "slow"')]);
      }
      expect(await inBothModes(stores + made("(named)"))).toEqual([wrong("named", "Opt", '"fast" | "slow"')]);
      for (const value of ["left_out", "with_nil"]) expect(await inBothModes(stores + made(value))).toEqual([wrong(value, "Opt", '("fast" | "slow")?')]);
      expect(await inBothModes(stores + made("text_or_nil"))).toEqual([wrong("text_or_nil", "Opt", "string?")]);
      for (const value of ["left_out", "with_nil", "text_or_nil"]) expect(await inBothModes(stores + made(value, "Opt?"))).toHaveLength(1);
    });

    test("the right side of an `or` counts where the left one may be nil", async () => {
      const text = (value: string) => lines('store may_be: Mood? = "calm"', 'store always: Mood = "calm"') + kind('mood: Mood | Opt = "calm"') + inScene(`& print(new hero({ mood = ${value} }))`);
      expect(await inBothModes(text('may_be or "slow"'))).toEqual([wrong('"slow"', `${WORDS} | Opt`, '"slow"')]);
      expect(await inBothModes(text('may_be or "angry"'))).toEqual([]);
      expect(await inBothModes(text('always or "slow"'))).toEqual([]);
    });

    test("a store whose written type is the property's words", async () => {
      const store = lines('store own: Mood = "calm"');
      const text = kind('mood: Mood | Opt = "calm"') + inScene("& print(new hero({ mood = own }))");
      expect(await inBothModes(store + text)).toEqual([]);
      expect(await inBothModes(text, { [OTHER]: TYPES + store })).toEqual([]);
    });

    test("a store of another file is held to its written type, not to its first value", async () => {
      const stores = TYPES + lines('store may_be: Mood? = "calm"', 'store loose: any = "slow"', 'store wide: string | { duration: number } = "slow"', 'store mixed: Mood | number = "calm"');
      const text = (type: string, value: string) => kind(`mood: ${type} = nil :: any`) + inScene(`& print(new hero({ mood = ${value} }))`);
      for (const [type, value] of [["Mood?", "may_be"], ["Mood", "loose"], ["{ duration: number }", "loose"], ["{ duration: number }", "wide"], ["Mood | number", "mixed"]] as const) expect(await inBothModes(text(type, value), { [OTHER]: stores })).toEqual([]);
      expect(await inBothModes(text("string", "many"), { [OTHER]: lines("store many = 5") })).toEqual([wrong("many", "string", "number")]);
      expect(await inBothModes(text("Opt", "mixed"), { [OTHER]: stores })).toEqual(await inBothModes(stores.replace(TYPES, "") + text("Opt", "mixed")));
    });

    test.each([
      ["string | number", "Opt | number", '"slow"'],
      ["Mood | number", "Opt | number", '"calm"'],
      ["string | boolean", "Opt | boolean", '"slow"'],
      ["string | number | nil", "Opt | number", '"slow"'],
    ])("the text in `%s` does not fit `%s`", async (written, type, value) => {
      const store = lines(`store some: ${written} = ${value}`);
      const text = kind(`timing: ${type} = nil :: any`) + inScene("& print(new hero({ timing = some }))");
      for (const found of [await inBothModes(store + text), await inBothModes(text, { [OTHER]: TYPES + store })]) expect(found.map((report) => report.split(": ")[0])).toEqual(["some"]);
      expect(await inBothModes(giving(`timing: ${type} = nil :: any`, `timing = ${value} :: (${written})`))).toHaveLength(1);
      expect(await inBothModes(store + text.replace(type, `${type} | string`))).toHaveLength(written.includes("nil") ? 1 : 0);
    });

    test.each(["number?", "boolean?", "number | boolean"])("a store of `%s` in another file is checked as one in the same file", async (written) => {
      const store = lines(`store some: ${written} = ${written.startsWith("n") ? "5" : "true"}`);
      for (const type of ["string", "Mood", "number | boolean | nil"]) {
        const text = kind(`mood: ${type} = nil :: any`) + inScene("& print(new hero({ mood = some }))");
        const found = await inBothModes(store + text);
        expect(found).toHaveLength(type.endsWith("nil") ? 0 : 1);
        expect(await inBothModes(text, { [OTHER]: store })).toEqual(found);
      }
    });

    test("a field of a store in brackets", async () => {
      const held = lines('store held = { tone = "calm", word = "slow" }');
      expect(await inBothModes(held + kind('mood: Mood = "calm"') + inScene("& print(new hero({ mood = (held).tone }))"))).toEqual([]);
      expect(await inBothModes(held + kind("timing: Opt = {}") + inScene("& print(new hero({ timing = (held).word }))"))).toEqual(slow("Opt", "(held).word"));
    });

    test("stores that start with each other are no text", async () => {
      const text = lines('store one = "a" .. two', 'store two = "b" .. one') + kind("timing: Opt = {}") + inScene("& print(new hero({ timing = one }))");
      for (const mode of ["", STRICT]) expect((await reports(mode + text)).map(withoutReason)).not.toContain(wrong("one", "Opt", "string"));
    });

    test("a local that has the name of a constant is its own value", async () => {
      const texts = [inScene("& local fixed = { duration = 1 }", "& print(new hero({ timing = fixed }))"), lines("function make(fixed)", "  return new hero({ timing = fixed })", "end") + SCENE];
      for (const text of texts) for (const mode of ["", STRICT]) expect((await reports(mode + VALUES + kind("timing: Opt = {}") + text)).map(withoutReason)).not.toContain(wrong("fixed", "Opt", "string"));
    });
  });

  test("not by a store in `new` whose written type allows a table, since a scene may have stored one", async () => {
    const stores = lines('store wide: string | { duration: number? } = "slow"', 'store loose: any = "slow"', 'store held: { word: string | { duration: number? } } = { word = "slow" }');
    const made = (value: string) => kind("timing: Opt = {}") + inScene("& wide = { duration = 1 }", `& print(new hero({ timing = ${value} }))`);
    for (const value of ["wide", "loose", "held.word"]) expect(await inBothModes(stores + made(value))).toEqual([]);
    for (const value of ["wide", "loose"]) expect(await inBothModes(made(value), { [OTHER]: stores })).toEqual([]);
    expect(await inBothModes(lines('const fixed: string = "slow"') + kind("timing: Opt = {}") + inScene("& print(new hero({ timing = fixed }))"))).toEqual(slow("Opt", "fixed"));
  });

  test("the messages of a number and of a block without a written type stay", async () => {
    expect(await inBothModes(giving("timing: Opt = {}", "timing = 5"))).toEqual([wrong("5", "Opt", "number")]);
    expect(await inBothModes(giving("timing = { duration = 1 }", 'timing = "slow"'))).toEqual(slow("hero.timing"));
  });

  test.each([
    ["text", "string"],
    ["text that may be left out", "string?"],
    ["text or a table", "string | Opt"],
    ["any value", "any"],
    ["any value or a table", "any | Opt"],
    ["an unknown value", "unknown"],
    ["the word", '"slow" | Opt'],
    ["a table with it in one of two tables", "{ at: Opt } | { at: string }"],
  ])("%s takes it", async (_, type) => {
    const given = type.startsWith("{ at") ? 'timing { at = "slow" }' : 'timing = "slow"';
    expect(await inBothModes(giving(`timing: ${type} = nil :: any`, given))).toEqual([]);
  });

  test.each([
    ["a store with a right table", "store held = { duration = 1 }", "held"],
    ["a right table", "", "{ duration = 1 }"],
    ["an empty table", "", "{}"],
    ["a text that is said to be any value", "", '"slow" :: any'],
  ])("%s is not reported", async (_, declares, value) => {
    expect(await inBothModes(giving("timing: Opt = {}", `timing = ${value}`, lines(declares)))).toEqual([]);
  });
});

const PLACES: readonly (readonly [string, string, string])[] = [
  ["a property", 'mood: Mood = "calm"', "mood = tone"],
  ["a list", 'moods: { Mood } = { "calm" }', "moods = { tone }"],
  ["a block", 'profile: { at: Mood } = { at = "calm" }', "profile { at = tone }"],
  ["a table", 'profile: { at: Mood } = { at = "calm" }', "profile = { at = tone }"],
  ["an entry of a map", 'moods: { [string]: Mood } = { a = "calm" }', "moods { b = tone }"],
  ["a property under `...`", "moods { ...: Mood }", "moods { b = tone }"],
  ["words or a table", 'mood: Mood | Opt = "calm"', "mood = tone"],
];

const loud = (type = WORDS) => [wrong("tone", type, '"loud"')];

describe("a store or a constant that starts with a word (I-4871)", { timeout: LIMIT }, () => {
  describe.each([
    ["a store", (word: string) => `store tone = "${word}"`],
    ["a constant", (word: string) => `const tone = "${word}"`],
    ["a store with a written type", (word: string) => `store tone: string = "${word}"`],
  ])("%s", (_, declares) => {
    test.each(PLACES)("in %s, in its own file and in another", async (_place, declared, given) => {
      const text = giving(declared, given);
      const type = declared.includes("| Opt") ? `${WORDS} | Opt` : WORDS;
      expect(await inBothModes(lines(declares("calm")) + text)).toEqual([]);
      expect(await inBothModes(text, { [OTHER]: lines(declares("calm")) })).toEqual([]);
      expect(await inBothModes(lines(declares("loud")) + text)).toEqual(loud(type));
      expect(await inBothModes(text, { [OTHER]: lines(declares("loud")) })).toEqual(loud(type));
    });

    test("as the value that the property is declared with", async () => {
      const own = kind("mood: Mood = tone") + lines("define hero.bob {", "  declare moods: { Mood } = { tone }", "  declare more {", "    ...: Mood", "    a = tone", "  }", "}") + SCENE;
      expect(await inBothModes(lines(declares("calm")) + own)).toEqual([]);
      expect(await inBothModes(own, { [OTHER]: lines(declares("calm")) })).toEqual([]);
      expect(await inBothModes(lines(declares("loud")) + own)).toEqual([...loud(), ...loud(), ...loud()]);
    });
  });

  test.each([
    ["a store that starts with another store", ['store first = "WORD"', "store tone = first"], "tone"],
    ["a store that starts with a constant", ['const first = "WORD"', "store tone = first"], "tone"],
    ["a constant that starts with a constant", ['const first = "WORD"', "const tone = first"], "tone"],
    ["a field of a store", ['store held = { tone = "WORD" }'], "held.tone"],
    ["a name in brackets", ['store tone = ("WORD")'], "(tone)"],
    ["a store that starts with a cast", ['store tone = "WORD" :: string'], "tone"],
    ["one of several names", ['store n, tone = 1, "WORD"'], "tone"],
  ])("%s", async (_, declares, value) => {
    const text = (word: string) => giving('mood: Mood = "calm"', `mood = ${value}`, lines(...declares).replace("WORD", word));
    expect(await inBothModes(text("calm"))).toEqual([]);
    expect(await inBothModes(text("loud"))).toEqual([wrong(value.replace(/[()]/g, ""), WORDS, '"loud"')]);
  });

  test("a definition takes the first value, whatever a scene stores later", async () => {
    const text = (first: string, later: string) => lines(`store tone = "${first}"`) + kind('mood: Mood = "calm"') + lines("define hero.bob {", "  mood = tone", "}") + inScene(`& tone = "${later}"`, "A coin.");
    expect(await inBothModes(text("calm", "loud"))).toEqual([]);
    expect(await inBothModes(text("loud", "calm"))).toEqual(loud());
  });

  test.each([
    ["true", "true", "false"],
    ["false", "false", "true"],
    ["number | true", "true", "false"],
  ])("`%s` takes a store that starts with `%s`, not `%s`", async (type, right, bad) => {
    const text = (value: string) => giving(`mood: ${type} = ${right}`, "mood = tone", lines(`store tone = ${value}`));
    expect(await inBothModes(text(right))).toEqual([]);
    expect(await inBothModes(text(bad))).toEqual([wrong("tone", type, bad)]);
  });

  test("a number, whatever type the store is written with", async () => {
    for (const written of ["number?", "number | boolean", "string | number"]) {
      const store = lines(`store many: ${written} = 5`);
      const text = (type: string) => giving(`size: ${type} = nil :: any`, "size = many");
      for (const [own, files] of [[store, {}], ["", { [OTHER]: store }]] as const) {
        expect(await inBothModes(own + text("number"), files)).toEqual([]);
        expect(await inBothModes(own + text("Mood"), files)).toEqual([wrong("many", WORDS, "number")]);
      }
    }
  });

  test("a wrong kind of value keeps its message", async () => {
    expect(await inBothModes(giving("size: number = 1", "size = tone", lines('store tone = "calm"')))).toEqual([wrong("tone", "number", "string")]);
    expect(await inBothModes(giving('mood: Mood = "calm"', "mood = tone", lines("store tone = 5")))).toEqual([wrong("tone", WORDS, "number")]);
  });

  test("in what `new` is given, in a condition too", async () => {
    const made = (value: string) => lines('store tone = "calm"', "store n = 1") + kind('mood: Mood = "calm"') + inScene(`& print(new hero({ mood = ${value} }))`);
    for (const value of ["tone", 'if n > 0 then tone else "angry"', 'tone or "angry"']) expect(await inBothModes(made(value))).toEqual([]);
    expect(await inBothModes(made('if n > 0 then tone else "loud"'))).toEqual([wrong('"loud"', WORDS, '"loud"')]);
  });
});

describe("an edit (I-4872)", { timeout: LIMIT }, () => {
  test("of a store's first value is seen in the definition, in the same file and in another", async () => {
    const own = livingSession({ [MAIN]: lines('store tone = "calm"') + giving('mood: Mood = "calm"', "mood = tone") });
    expect((await own.step()).found).toEqual([]);
    own.edit(MAIN, 'store tone = "calm"', 'store tone = "loud"');
    expect((await own.step()).found).toEqual(loud());
    own.edit(MAIN, 'store tone = "loud"', 'store tone = "angry"');
    expect((await own.step()).found).toEqual([]);

    const other = livingSession({ [MAIN]: giving("mood: Mood = tone", "mood = tone"), [OTHER]: lines('store first = "calm"', "store tone = first") });
    expect((await other.step()).found).toEqual([]);
    other.edit(OTHER, '"calm"', '"loud"');
    expect((await other.step()).found).toEqual([...loud(), ...loud()]);
    other.edit(OTHER, '"loud"', '"calm"');
    expect((await other.step()).found).toEqual([]);
  });

  test("of the written type is seen where a text is given", async () => {
    const { edit, step } = livingSession({ [MAIN]: lines("define hero.bob {", '  timing = "slow"', "}") + SCENE, [OTHER]: lines("type At = { duration: number? }", "define hero {", "  timing: At = nil :: any", "}") });
    const found = async () => (await step()).found.map(withoutReason);
    expect(await found()).toEqual(slow("At"));
    edit(OTHER, "number? }", "number? } | string");
    expect(await found()).toEqual([]);
    edit(OTHER, "number? } | string", "number? }");
    expect(await found()).toEqual(slow("At"));
  });
});
