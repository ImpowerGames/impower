import { describe, expect, test } from "vitest";
import { isExplicitRuleName } from "../../src/compiler/syntax/ruleNames";
import { parseSource } from "../compiler/grammarSnapshot";
import { tokenize } from "../compiler/vscodeGrammarSnapshot";
import { compileTyped, newTypeChecks } from "./compiledTypes";
import { inScene, ITEM, notATime, reports, SCENE, shown, STRICT, withoutUnused, written, wrong } from "./typeReports";
import { compilerOf, edit, inFunction, lines, MAIN, OTHER, textOf } from "./undeclaredPropertyReports";

const LIMIT = 240_000;

const contextOf = async (text: string) => (await compileTyped(compilerOf({ [MAIN]: text }), MAIN)).program.context as Record<string, Record<string, Record<string, unknown>>>;

describe("Sparkdown's constructs have types (I-412)", { timeout: LIMIT }, () => {
  test("the ticket's script gets a warning on each of its four mistakes", async () => {
    const text =
      STRICT +
      lines("define item {", "  sharpness = 1", "}", "define item.sword {", "  sharpness = 2", "}", "define animation.fade {", '  timing = { duration = "fast" }', "}") +
      inScene("& local sword = new item()", '& sword.sharpness = "very"', "& local edge: string = item.sword.sharpness", "The blade has {sword.sharpnes} edges.");
    expect((await reports(text)).sort()).toEqual([
      notATime('"fast"', "duration"),
      wrong('"very"', "number", "string"),
      wrong("item.sword.sharpness", "string", "number"),
      "sharpnes: Key `sharpnes` not found in table `item`. Did you mean `sharpness`?",
    ]);
  });

  test("a definition's values are held to the types its kind writes, in every mode but `nocheck`", async () => {
    const hero = lines("define hero {", "  hp: number = 10", '  mood: "calm" | "angry" = "calm"', "}");
    const wrongValues = lines("define hero.bob {", '  mood = "sleepy"', "}", "define hero.ann {", '  hp = "full"', '  mood = "angry"', "}");
    const expected = [wrong('"sleepy"', '"angry" | "calm"', '"sleepy"'), wrong('"full"', "number", "string")];
    expect(await reports(hero + wrongValues + SCENE)).toEqual(expected);
    expect(await reports(STRICT + hero + wrongValues + SCENE)).toEqual(expected);
    expect(await reports(STRICT.replace("strict", "nocheck") + hero + wrongValues + SCENE)).toEqual([]);
  });

  test("a value inside a block or a list is held to the type of the default there", async () => {
    const values = ['timing { duration = "slow" }', "timing = 5", 'tags = { "new", 3 }', "sharpness = { 1 }", "name { short = 2 }"];
    const text = ITEM + values.map((value, i) => lines(`define item.at_${i} {`, `  ${value}`, "}")).join("") + SCENE;
    expect(await reports(text)).toEqual([
      wrong('"slow"', "number", "string"),
      wrong("5", "item.timing", "number"),
      wrong("3", "string", "number"),
      wrong("{ 1 }", "number", "{number}"),
      wrong("{ short = 2 }", "string", "{ short: number }"),
    ]);
  });

  const GADGET = lines(
    "type Modulator = { on: boolean, rate: number }",
    "type Point = { time: number, level: number }",
    "define gadget {",
    "  ring: Modulator = { on = false, rate = 1 }",
    "  plain = { on = false, inner = { rate = 1, depth = 2 } }",
    "  points: { Point } = { { time = 0, level = 1 } }",
    "  steps = { { time = 0, level = 1 } }",
    "}",
  );

  test("a table laid over a default may leave out any field, and a value it does write is checked", async () => {
    const text = (rate: string) =>
      GADGET +
      lines("define gadget.a {", `  ring = { rate = ${rate} }`, `  plain = { inner = { rate = ${rate} } }`, "}", "override gadget.a {", `  ring { rate = ${rate} }`, "}") +
      lines("define synth.hum {", `  ring = { rate = ${rate} }`, "  bandpass = { q = 2 }", "}") +
      SCENE;
    expect(await reports(text("5"))).toEqual([]);
    expect(await reports(text('"fast"'))).toEqual(["severity 1 define synth.hum : ring.rate expects a finite number.", ...Array(3).fill(wrong('"fast"', "number", "string"))]);
  });

  test("a list replaces its default, so a table in it needs each field its written type requires", async () => {
    const text = GADGET + lines("define gadget.a {", "  points = { { time = 1, level = 2 }, { time = 3 } }", "  steps = { { time = 1 } }", "}", "override gadget.a {", "  points = { { level = 1 } }", "}") + SCENE;
    const missing = (value: string, has: string, field: string) => `${value}: Table type '{ ${has}: any }' not compatible with type 'Point' because the former is missing field '${field}'`;
    expect(await reports(text)).toEqual([missing("{ time = 3 }", "time", "level"), missing("{ level = 1 }", "level", "time")]);
  });

  test("a field that nothing declares in a nested table is reported once, as before", async () => {
    const text = GADGET + lines("define gadget.a {", '  ring = { speed = "x" }', "  plain = { inner = { speed = 3 } }", "  points = { { time = 1, level = 2, speed = 3 } }", "}", "define synth.hum {", "  ring = { speed = 1 }", "}") + SCENE;
    expect((await reports(text)).map((report) => report.split(". ")[0])).toEqual([...Array(3).fill("speed: Cannot add property `speed` to gadget `a`"), "speed: Cannot add property `speed` to synth `hum`"]);
  });

  test("a time or a count that the game also reads from text may be text", async () => {
    const text = (time: string, loops: string) =>
      lines('store pause = "0.5s"') +
      lines("define animation.a {", `  timing { delay = ${time}, duration = ${time}, end_delay = ${time} }`, "}", "define animation.b {", "  timing { delay = pause }", "}") +
      lines("define texteffect.c {", `  timing { delay = ${time}, stagger_delay = ${time}, iterations = ${loops} }`, "}") +
      lines("define gradient.d {", '  stops = { { color = "red", position = "50%" } }', "}") +
      SCENE;
    const types = async (source: string) => (await reports(source)).filter((report) => report.includes("Expected this to be"));
    expect(await types(text('"200ms"', '"infinite"'))).toEqual([]);
    expect(await types(text('"0.2s"', "3"))).toEqual([]);
    expect(await types(lines("define morph.a {", '  timing { iterations = "infinite" }', "}") + SCENE)).toEqual([]);
    expect(await reports(STRICT + lines("define animation.a {", "}") + inScene('& animation.a.timing.end_delay = "200ms"', '& animation.a.timing.duration = "200ms"'))).toEqual([]);
    const notTimes = lines("define animation.a {", '  timing { delay = "slow", duration = "1.5 s", end_delay = true }', "}", "define texteffect.c {", '  timing { delay = "slow" }', "}");
    expect((await reports(notTimes + SCENE)).sort()).toEqual([
      notATime('"1.5 s"', "duration"),
      notATime('"slow"', "delay"),
      `severity 1 ${notATime('"slow"', "delay").replace("0.5", "0")}`,
      wrong("true", "(number | string)?", "boolean"),
    ]);
  });

  test("a value of a built-in kind is held to the type the built-in definitions write", async () => {
    const text = lines(
      "define animation.a {",
      '  timing { fill = "sideways", direction = "reverse", iterations = "never" }',
      "}",
      "define gradient.b {",
      '  type = "conic"',
      '  stops = { { position = true } }',
      "}",
      "define layeredimage.c {",
      "  assets = { body = image.none, face = 5 }",
      "}",
      "override config.ui {",
      '  breakpoints { xs = "wide", sm = 700 }',
      "}",
    );
    expect(await reports(text + SCENE)).toEqual([
      wrong('"sideways"', '"auto" | "backwards" | "both" | "forwards" | "none"', '"sideways"'),
      wrong('"never"', '"infinite" | number', '"never"'),
      wrong('"conic"', '"linear" | "radial"', '"conic"'),
      wrong("true", "(number | string)?", "boolean"),
      wrong("5", "filteredimage | image | layeredimage", "number"),
      wrong('"wide"', "number", "string"),
    ]);
  });

  test("a script does not see the built-ins' aliases, and its own alias of the same name changes no built-in", async () => {
    const own = lines("type Picture = number", "define filteredimage.a {", "  image = image.none", "}", "define filteredimage.b {", "  image = 5", "}");
    expect(await reports(own + inScene("& local wave: Waveform = 1", "& local size: Picture = 3", "& print(wave, size)"))).toEqual([
      "Waveform: Unknown type 'Waveform'",
      wrong("5", "filteredimage | image | layeredimage", "number"),
    ]);
  });

  test("a built-in kind written again keeps the built-in's types", async () => {
    const text = lines("define gradient {", '  type = "conic"', "}", "define shadow {", '  layers = { { x = "wide" } }', "}") + SCENE;
    expect((await reports(text)).filter((report) => !report.includes("Redefinition"))).toEqual([wrong('"conic"', '"linear" | "radial"', '"conic"'), wrong('"wide"', "number?", "string")]);
  });

  test("a store given as a value has the store's type, in a built-in kind, an own kind and from another file (I-4197)", async () => {
    const stores = lines('store title = "wide"', "store hp = 3");
    const framing = lines("define framing.mine {", "  zoom = title", "}", "define framing.other {", "  zoom = hp", "}");
    expect(await reports(stores + framing + SCENE)).toEqual([wrong("title", "number", "string")]);
    expect(await reports(framing + SCENE, { [OTHER]: stores })).toEqual([wrong("title", "number", "string")]);
    const own = (value: string) => lines("define gadget {", "  value = 0", "}", "define gadget.mine {", `  value = ${value}`, "}");
    expect(await reports(stores + own("title") + SCENE)).toEqual([wrong("title", "number", "string")]);
    expect(await reports(stores + own("hp") + SCENE)).toEqual([]);
  });

  test("a layout given as a value gets no warning, whatever the property's default or type is", async () => {
    const layout = lines('layout shop { text "x" }');
    for (const view of ["view = nil", 'view = "main"', "view = 1", 'view: string = "main"', 'view: any = "main"'])
      for (const block of [["define item.a {"], ["define item.a {", "}", "override item.a {"], ["define item.a {", "}", "replace item.a {"]])
        expect(await reports(STRICT + layout + lines("define item {", `  ${view}`, "}", ...block, "  view = layout.shop", "}") + SCENE)).toEqual([]);
  });

  test("a definition given as a value is one of its kind, and one that nothing defines is reported by its name alone", async () => {
    const text = ITEM + lines("define item.axe {", "  sharpness = item.sword", "  name = item.missing", "}") + SCENE;
    expect(await reports(text)).toEqual(["item.missing: Cannot find item or path named `item.missing`", wrong("item.sword", "number", "item")]);
  });

  test("a type in a definition is held to its kind's type", async () => {
    const text = ITEM + lines("define item.axe {", '  sharpness: string = "dull"', '  name: string = "Axe"', "}") + SCENE;
    expect(await reports(text)).toEqual([wrong("string", "number", "string")]);
  });

  test("an alias in a type is the alias of the kind's own file", async () => {
    const kind = lines('type Mood = "calm" | "angry"', "define hero {", '  mood: Mood = "calm"', "}");
    const named = lines("define hero.bob {", '  mood = "sleepy"', "}");
    expect(await reports(named + SCENE, { [OTHER]: kind })).toEqual([wrong('"sleepy"', '"angry" | "calm"', '"sleepy"')]);
    expect(await reports(named + lines("type Mood = number") + SCENE, { [OTHER]: kind })).toEqual([wrong('"sleepy"', '"angry" | "calm"', '"sleepy"')]);
  });

  test("a path, a kind's name as a type and what `new` makes are followed through locals and parameters", async () => {
    const text =
      STRICT +
      ITEM +
      lines("function sharpen(tool: item, by: number)", "  tool.sharpness = tool.sharpness + by", "end") +
      inFunction(
        "local made: item = item.sword",
        "sharpen(made, 1)",
        "sharpen(5, 1)",
        "local blade = new item.sword()",
        "blade.timing.duration = true",
        "local length: string = blade.timing.duration",
        "item.sword.name = 3",
      ) +
      SCENE;
    expect((await reports(text)).sort()).toEqual([
      wrong("3", "StoryText | string", "number"),
      wrong("5", "item", "number"),
      wrong("blade.timing.duration", "string", "number"),
      wrong("true", "number", "boolean"),
    ]);
  });

  test("`declare` adds a property with the type of its value", async () => {
    const text = STRICT + ITEM + lines("define item.bow {", '  declare string_type = "gut"', "}") + inFunction("local text: number = item.bow.string_type", 'item.bow.string_type = "silk"') + SCENE;
    expect(await reports(text)).toEqual([wrong("item.bow.string_type", "number", "string")]);
  });

  const HERO = lines("define hero {", '  name = ""', "  stats {", "    ...: number", "    strength = 3", "  }", "}");

  test("`...: Type` types each property that is added to its level, in definitions and in script code", async () => {
    const values = lines(
      "define hero.bob {",
      '  stats { strength = "weak", agility = "fast", luck = 4 }',
      "}",
      "override hero.bob {",
      '  stats { dexterity = "clumsy", wit = 5 }',
      "}",
      "replace hero.bob {",
      '  stats { nerve = "steel", wit = 6 }',
      "}",
      "define hero.ann as bob {",
      '  stats { charm = "some", luck = 2 }',
      "}",
    );
    const inDefinitions = ['"weak"', '"fast"', '"clumsy"', '"steel"', '"some"'].map((value) => wrong(value, "number", "string"));
    expect(await reports(HERO + values + SCENE)).toEqual(inDefinitions);
    const code = inScene(
      '& hero.bob.stats.agility = "quick"',
      "& hero.bob.stats.courage = 3",
      "& local h = new hero.bob()",
      '& h.stats.grace = "none"',
      "& h.stats.grace = 2",
      "& local label: string = h.stats.luck",
      "& local points: number = h.stats.luck",
      "Bob has {math.abs(hero.bob.stats.luck)}.",
    );
    const bob = lines("define hero.bob {", "  stats { luck = 4 }", "}");
    expect(await reports(STRICT + HERO + bob + code)).toEqual([wrong('"quick"', "number?", "string"), wrong('"none"', "number?", "string"), wrong("h.stats.luck", "string", "number")]);
  });

  test("`...: Type` types the properties of a kind, blocks among them, and those of the tables in a list", async () => {
    const bag = lines("type Slot = { count: number, note: string? }", "define bag {", "  ...: Slot", "}", "define bag.big {", "  coins { count = 3 }", '  gems { count = "many" }', "  rocks = 5", "}");
    expect(await reports(bag + SCENE)).toEqual([wrong('"many"', "number", "string"), wrong("5", "Slot", "number")]);
    const either = lines("define shelf {", "  slots {", "    ...: number | string", "    first = 1", "  }", "}", "define shelf.low {", '  slots { first = "a", second = true }', "}");
    expect(await reports(either + SCENE)).toEqual([wrong("true", "number | string", "boolean")]);
    const listed = lines("define path {", "  steps {", "    {", "      ...: number", "      x = 1", "    }", "  }", "}", "define path.up {", "  steps {", "    {", '      y = "far"', "      z = 2", "    }", "  }", "}");
    expect(await reports(listed + SCENE)).toEqual([wrong('"far"', "number", "string")]);
  });

  test("an open level without a type stays free, and a named property of a typed one keeps its own type", async () => {
    const values = (label: string) => lines("define bag.big {", `  slots { label = ${label}, coins = 3, gems = true, note = "x" }`, "}");
    const code = inScene('& bag.big.slots.coins = "none"', "& bag.big.slots.label = true");
    const free = lines("define bag {", "  slots {", "    ...", '    label = ""', "  }", "}");
    expect(await reports(STRICT + free + values('"a"') + code)).toEqual([wrong("true", "StoryText | string", "boolean")]);
    const typed = lines("define bag {", "  slots {", "    ...: number", '    label: string = ""', "  }", "}");
    expect((await reports(typed + values('"a"') + SCENE)).sort()).toEqual([wrong('"x"', "number", "string"), wrong("true", "number", "boolean")]);
    expect((await reports(typed + values("5") + SCENE)).sort()).toEqual([wrong('"x"', "number", "string"), wrong("5", "string", "number"), wrong("true", "number", "boolean")]);
  });

  test("a type a definition gives `...` is checked against the one its kind gives", async () => {
    const bob = lines("define hero.bob {", "  stats {", "    ...: string", "  }", "}");
    expect(await reports(HERO + bob + SCENE)).toEqual([wrong("string", "number", "string")]);
    expect(await reports(HERO + bob.replace("string", "number") + SCENE)).toEqual([]);
    expect(await reports(HERO + bob.replace("...: string", "...") + SCENE)).toEqual([]);
  });

  test("what a project adds to an open level of the built-ins has its type", async () => {
    const text = lines("override config.ui {", '  breakpoints { huge = 2000, tiny = "x" }', "}", "override config.interpreter {", '  directives { shout = "!", odd = 3 }', "}");
    expect(await reports(text + SCENE)).toEqual([wrong('"x"', "number", "string"), wrong("3", "string", "number")]);
  });

  test("an edit of `...: Type` in one file changes the warnings of another", async () => {
    const compiler = compilerOf({ [MAIN]: lines("define hero.bob {", "  stats { agility = 5 }", "}") + SCENE, [OTHER]: HERO });
    const checks = newTypeChecks();
    const step = async () => {
      const { program } = await compileTyped(compiler, MAIN, checks);
      return withoutUnused(program.diagnostics?.[MAIN]).map((diagnostic) => shown(textOf(compiler, MAIN), diagnostic));
    };
    expect(await step()).toEqual([]);
    edit(compiler, OTHER, "...: number", "...: string");
    expect(await step()).toEqual([wrong("5", "string", "number")]);
    edit(compiler, OTHER, "...: string", "...");
    expect(await step()).toEqual([]);
  });

  test("a script with no mistake gets no warning, and what the built-ins write is accepted", async () => {
    const text =
      STRICT +
      ITEM +
      lines(
        'store pause = "1s"',
        "define item.axe as sword {",
        '  timing { duration = 2.5 }',
        "  tags = {}",
        "}",
        "define animation.wobble {",
        '  timing = { duration = "750ms", iterations = "infinite", delay = 1 }',
        "}",
        "define animation.wait {",
        "  timing { duration = pause }",
        "}",
        "define transition.wobble {",
        "  on_show = animation.wobble",
        "}",
        "define character.bob {",
        '  name = "Bob"',
        '  aliases = { "B" }',
        "}",
      ) +
      inScene("& animation.wobble.timing.iterations = 3", "& local axe = new item.axe()", "& axe.sharpness = 3 + item.sword.sharpness", "{axe.name} is {axe.sharpness * 2} sharp.");
    expect(await reports(text)).toEqual([]);
  });
});

describe("a value is held to the type its property writes, not to the type of the default (I-4348)", { timeout: LIMIT }, () => {
  const WARE = lines("define ware {", "  price = 1", "}", "define ware.lamp {", "  price = 2", "}");
  const tool = (property: string, ...blocks: string[]) => WARE + lines("define tool {", `  ${property}`, "}") + blocks.join("") + SCENE;
  const saw = (value: string) => lines("define tool.saw {", `  x = ${value}`, "}");

  test.each([
    ["x: number | string = 1", '"text"'],
    ['x: number | string = "a"', "1"],
    ["x: any = 1", '"text"'],
    ["x: any = 1", "true"],
    ["x: any = 1", "ware.lamp"],
    ["x: unknown = 1", '"text"'],
    ["x: unknown = 1", "true"],
    ["x: unknown = 1", "ware.lamp"],
    ["x: any = nil", '"text"'],
    ['x: string? = "a"', '"text"'],
  ])("`%s` accepts %s", async (property, value) => {
    expect(await reports(tool(property, saw(value)))).toEqual([]);
    expect(await reports(tool(property, lines("define tool.saw {", "}"), lines("override tool.saw {", `  x = ${value}`, "}")))).toEqual([]);
  });

  test.each([
    ["x: number | string = 1", "true", "number | string", "boolean"],
    ["x: number = 1", '"text"', "number", "string"],
    ["x = 1", '"text"', "number", "string"],
  ])("`%s` warns once about %s", async (property, value, expected, found) => {
    expect(await reports(tool(property, saw(value)))).toEqual([wrong(value, expected, found)]);
  });

  test("a default that its own type does not allow is the only mistake", async () => {
    expect(await reports(tool("x: string? = 1", saw('"text"')))).toEqual([wrong("1", "string?", "number")]);
  });
});

describe("`override` and `replace` are held to their target's types (I-412)", { timeout: LIMIT }, () => {
  test.each(["override", "replace"])("a value in `%s` is held to its target's type, on the value", async (word) => {
    const text = ITEM + lines(`${word} item.sword {`, '  sharpness = "very"', '  timing { duration = "slow" }', '  name = "Blade"', "}") + SCENE;
    expect(await reports(text)).toEqual([wrong('"very"', "number", "string"), wrong('"slow"', "number", "string")]);
  });

  test.each(["override", "replace"])("a type in `%s` checks its value and the target, is highlighted, and changes no value", async (word) => {
    const typed = lines(`${word} item.sword {`, '  sharpness: number = "very"', "  name: number = 3", "  timing { duration: number = 2 }", "}");
    const plain = typed.replaceAll(": number", "");
    expect((await reports(ITEM + typed + SCENE)).sort()).toEqual([wrong('"very"', "number", "string"), wrong("number", "string", "number")]);
    expect((await contextOf(ITEM + typed + SCENE))["item"]).toEqual((await contextOf(ITEM + plain + SCENE))["item"]);
    const types: string[] = [];
    parseSource(ITEM + typed).iterate({
      enter: (node) => {
        if (isExplicitRuleName(node.name, "LuauPrimitiveType")) types.push((ITEM + typed).slice(node.from, node.to).trim());
      },
    });
    expect(types).toEqual(["number", "number", "number"]);
    const scoped = (await tokenize(typed)).flatMap(({ tokens }) => tokens.filter(({ scopes }) => scopes.at(-1)?.startsWith("support.type")).map(({ text }) => text));
    expect(scoped).toEqual(["number", "number", "number"]);
  });

  test("a property an `override` adds has the type it is given there, and `...: Type` types the rest", async () => {
    const added = lines("override item {", "  declare weight: number = 2", "}", "define item.axe {", '  weight = "heavy"', "}");
    expect(await reports(ITEM + added + SCENE)).toEqual([wrong('"heavy"', "number", "string")]);
    const open = lines("define bag {", "  ...", "  size = 1", "}", "override bag {", "  ...: string", "  coins = 5", "}");
    const later = lines("define bag.big {", "  size = 2", "  gems = 3", '  keys = "two"', "}", "override bag.big {", "  rings = 4", "}");
    expect(await reports(open + later + SCENE)).toEqual(["5", "3", "4"].map((value) => wrong(value, "string", "number")));
  });
});

describe("an expression in a display line is checked like any other (I-412)", { timeout: LIMIT }, () => {
  const PLACES: [string, string[]][] = [
    ["a line", ["The blade {EXPR}."]],
    ["a choice", ["choose", "  * Take {EXPR}", "    Taken.", "end"]],
    ["a line below a choice", ["choose", "  * Take", "    Taken {EXPR}.", "end"]],
    ["a line inside an `if`", ["if true then", "  The blade {EXPR}.", "end"]],
    ["a line inside an `elseif`", ["if false then", "  A.", "elseif true then", "  The blade {EXPR}.", "end"]],
    ["a line inside an `else`", ["if false then", "  A.", "else", "  The blade {EXPR}.", "end"]],
    ["a line inside a `for`", ["for i = 1, 2 do", "  The blade {EXPR}.", "end"]],
    ["a line inside a `for … in`", ["for k, v in pairs({ 1 }) do", "  The blade {EXPR}.", "end"]],
    ["a line inside a `while`", ["while false do", "  The blade {EXPR}.", "end"]],
    ["a line inside a `repeat`", ["repeat", "  The blade {EXPR}.", "until true"]],
    ["a line inside a `do`", ["do", "  The blade {EXPR}.", "end"]],
    ["a line inside nested blocks", ["for i = 1, 2 do", "  if i == 1 then", "    A.", "  else", "    do", "      choose", "        * Take {EXPR}", "      end", "    end", "  end", "end"]],
  ];

  test.each(PLACES)("in %s", async (_, place) => {
    const text = (expr: string) => STRICT + ITEM + inScene('& local s: string = "a"', ...place.map((line) => line.replace("EXPR", expr)));
    expect(await reports(text("math.abs(s)"))).toEqual([wrong("s", "number", "string")]);
    expect(await reports(text("s"))).toEqual([]);
    expect(await reports(text("item.sword.sharpness + 1"))).toEqual([]);
  });

  test("a local that a loop or a branch declares has its type in that block and is unknown outside it", async () => {
    const loops = STRICT + inScene("for i = 1, 2 do", "  A {string.upper(i)} {i}.", "end", 'for k, v in { "x" } do', "  A {string.upper(k)} {string.upper(v)}.", "end");
    expect(await reports(loops)).toEqual([wrong("i", "string", "number"), wrong("k", "string", "number")]);
    const branch = STRICT + inScene("if true then", "  & local q = 1", "  A {string.upper(q)}.", "else", "  B {q}.", "end", "C {q}.");
    expect((await reports(branch)).filter((report) => !report.includes("Cannot find variable"))).toEqual([
      wrong("q", "string", "number"),
      "q: Unknown global 'q'; consider assigning to it first",
      "q: Unknown global 'q'; consider assigning to it first",
    ]);
  });

  test("a line in an alternator's arm gets no false warning about a local of that arm", async () => {
    expect(await reports(STRICT + inScene("queue", "| A.", "| & local q = 1", "  B {q} {q + 1}.", "end"))).toEqual([]);
  });

  describe("a local that an arm or an option assigns", () => {
    const half = lines("function half(n: number): number", "  return n / 2", "end");
    const either = "s: Expected this to be 'number', but got 'number | string'; ";
    const after = (...block: string[]) => reports(STRICT + half + inScene('& local s = "a"', ...block, "{half(s)}"));

    test("has after an alternator the values that its arms leave", async () => {
      expect(await after("cycle", "| & s = 1", "| & s = 2", "end")).toEqual([]);
      expect(await after("queue", "| & s = 1", "  {half(s)}", "| {half(s)}", "end")).toEqual([either]);
      expect(await after("cycle", '| & s = "b"', '| & s = "c"', "end")).toEqual([wrong("s", "number", "string")]);
    });

    test("has its value in the option, in an arm, a loop and an `if`, and either after it", async () => {
      expect(await after("choose", "  queue", "  |", "    * One {half(s)}", "      & s = 1", "      {half(s)}", "  | Two.", "  end", "end")).toEqual([either]);
      expect(await after("choose", "  for i = 1, 2 do", "    * One {half(i)}", "      & s = 1", "      {half(s)}", "  end", "end")).toEqual([either]);
      expect(await after("choose", "  if true then", "    * One {half(s)}", "      & s = 1", "      {half(s)}", "  end", "  * Two {half(s)}", "end")).toEqual([wrong("s", "number", "string"), either, either]);
    });
  });

  test("a scene whose only code is in an arm has its lines and its arm checked", async () => {
    const typo = "sharpnes: Key `sharpnes` not found in table `item`. Did you mean `sharpness`?";
    const text = STRICT + ITEM + inScene("cycle", "|", "  & local one: item = new item()", "  & print(one.sharpnes)", "  {one.sharpnes} {one.sharpness} {math.abs(`x`)}", "| Two.", "end", "{math.abs(`y`)}");
    expect((await reports(text)).sort()).toEqual([wrong("`y`", "number", "string"), typo, typo].sort());
  });

  test("a string in script code is checked once, with its statement", async () => {
    expect(await reports(STRICT + inScene('& local s = "a"', "& print(`{math.abs(s)}`)"))).toEqual([wrong("s", "number", "string")]);
    expect((await reports(STRICT + inScene("for i = 1, do", "  A {i} {k}.", "end"))).filter((report) => report.startsWith("i:"))).toEqual([]);
  });

  test("in a scene that has no script code, with the file's stores, aliases and functions", async () => {
    const text = STRICT + lines("store coins = 3", "function half(n: number): number", "  return n / 2", "end") + inScene("You have {half(coins)}, or {half(`x`)}, or {coins:upper()}.");
    expect(await reports(text)).toEqual([wrong("`x`", "number", "string"), "coins:upper: Type 'number' does not have key 'upper'"]);
  });

  test("a label, a branch and a count of visits are numbers a line can name", async () => {
    const text = inScene("label gather", "Seen {gather} times, or {READ_COUNT(-> start)}, {TURNS_SINCE(-> start)} turns ago.", "& print(gather)", "branch stitch", "  Seen {stitch} times.", "end");
    expect((await reports(text)).filter((report) => report.includes("Unknown global"))).toEqual([]);
    const elsewhere = inScene("label gather", "A coin.") + lines("scene other", "  Seen {gather} times.", "end");
    expect(await reports(elsewhere)).toEqual(["gather: Cannot find variable named `gather`"]);
  });

  test("a local has the type it has at the line", async () => {
    const text = STRICT + inScene("& local n = 1", "& local n = `one`", "First {math.abs(n)}.", "& local n = 2", "Then {math.abs(n)}.");
    expect(await reports(text)).toEqual([wrong("n", "number", "string")]);
  });

  test("a name that nothing declares is reported once, and not at all where a script may set it", async () => {
    expect(await reports(STRICT + inScene("It is {nowhere()}.", "& nowhere()"))).toEqual(["nowhere: Cannot find variable named `nowhere`", "nowhere: Unknown global 'nowhere'; consider assigning to it first"]);
    expect(await reports(inScene("{x}", "& local x = 5"))).toEqual(["x: Unknown global 'x'; consider assigning to it first"]);
    for (const set of [["& _G.f = print"], ['& _G["f"] = print'], ['& local key = "f"', "& _G[key] = print"]]) expect(await reports(inScene(...set, "It is {f()}."))).toEqual([]);
  });

  test("a function written in a line may return a value, and what it does is checked", async () => {
    const half = lines("function half(n: number): number", "  return n / 2", "end");
    const line = (body: string) => STRICT + half + inScene('& local s = "x"', `First {(function() ${body} end)()} and {math.max((function() return 1, 2 end)())}.`);
    expect(await reports(line("return 1"))).toEqual([]);
    expect(await reports(line("return half(2)"))).toEqual([]);
    expect(await reports(line("return half(s)"))).toEqual([wrong("s", "number", "string")]);
    expect(await reports(line("return missing"))).toEqual(["missing: Cannot find variable named `missing`"]);
  });

  test("an unknown name in an alternator's arm is reported once, in its text and in its statements", async () => {
    const missing = "missing: Cannot find variable named `missing`";
    const arms = (...arm: string[]) => STRICT + inScene("queue", ...arm, "| Two.", "end");
    expect(await reports(arms("| Shown {missing}."))).toEqual([missing]);
    expect(await reports(arms("| & print(missing)", "  One."))).toEqual([missing]);
    expect(await reports(STRICT + inScene("Shown {cycle|{missing}|2}."))).toEqual([missing]);
    expect(await reports(STRICT + inFunction("queue", "| print(missing)", "| print(1)", "end") + SCENE)).toEqual([missing]);
  });

  test("not where it is not an expression, nor in a file that is not checked", async () => {
    expect(await reports(STRICT.replace("strict", "nocheck") + inScene('& local s = "a"', "The blade {math.abs(s)}."))).toEqual([]);
    expect((await reports(STRICT + inScene("The blade {red|blue}."))).filter((report) => !report.startsWith("severity 1"))).toEqual(["red: Cannot find variable named `red`"]);
  });
});

describe("what the checker keeps to itself (I-412)", { timeout: LIMIT }, () => {
  test("a warning about a kind names the kind", async () => {
    const text = STRICT + ITEM + lines("define item.a {", "  sharpness = item", "}") + inScene("& print(math.abs(item))");
    expect(await reports(text)).toEqual([wrong("item", "number", "typeof(item)"), wrong("item", "number", "typeof(item)")]);
  });
});

describe("a type the checker cannot finish (I-412)", { timeout: LIMIT }, () => {
  test("costs only the definition that writes it", async () => {
    const deep = "{ a: ".repeat(150) + "number" + " }".repeat(150);
    const text = STRICT + ITEM + lines("define item.deep {", `  sharpness: ${deep} = 1`, "}", "define item.wrong {", '  sharpness = "x"', "}") + inFunction("local text: string = 5", "print(text)") + SCENE;
    const found = await reports(text);
    expect(found).toContainEqual(expect.stringContaining("define item.deep {: The types in this definition could not be checked, because the type checker failed"));
    expect(found).toContain(wrong('"x"', "number", "string"));
    expect(found).toContain(wrong("5", "string", "number"));
    expect(found.filter((report) => report.includes("could not be checked"))).toHaveLength(1);
  });
});

describe("no mistake is reported twice (I-412)", { timeout: LIMIT }, () => {
  test.each(["define item.a", "override item.sword", "replace item.sword"])("a name of the kind that nothing has, in `%s`, with a type and without", async (block) => {
    for (const property of ["sharpness", "sharpness: number"])
      expect(await reports(ITEM + lines(`${block} {`, `  ${property} = item.stand`, "}") + SCENE)).toEqual(["item.stand: Cannot find item or path named `item.stand`"]);
  });

  test.each<[string, string, string[]]>([
    ["a value of the wrong type", lines("define item.a {", '  sharpness = "x"', "}") + SCENE, ['"x"']],
    ["a value whose own type it breaks", lines("override item.sword {", '  sharpness: number = "x"', "}") + SCENE, ['"x"']],
    ["a type that its property and its value break", lines("override item.sword {", "  sharpness: string = 3", "}") + SCENE, ["3"]],
    ["a definition that nothing makes", lines("define item.a {", "  sharpness = item.none", "}") + SCENE, ["item.none"]],
    ["a definition that nothing makes, with a type", lines("define item.a {", "  sharpness: number = item.none", "}") + SCENE, ["item.none"]],
    ["a misspelt definition, as a value", lines("define item.a {", "  sharpness = item.swrd", "}") + SCENE, ["item.swrd"]],
    ["a misspelt definition, as a value in a list", lines("define item.a {", "  tags = { item.swrd }", "}") + SCENE, ["item.swrd"]],
    ["a misspelt definition, as a value with a type", lines("override item.sword {", "  sharpness: number = item.swrd", "}") + SCENE, ["item.swrd"]],
    ["a value a synth cannot hold", lines("define synth.a {", '  volume = "x"', "}") + SCENE, ['"x"']],
    ["a nested value a synth cannot hold", lines("define synth.a {", '  bandpass = { q = "x" }', "}") + SCENE, ["define synth.a "]],
    ["a property nothing declares", lines("define item.a {", '  sharpnes = "x"', "}") + SCENE, ["sharpnes"]],
    ["a missing key in script code", inFunction("print(item.sword.sharpnes)") + SCENE, ["sharpnes"]],
    ["a missing key in a line", inScene("The {item.sword.sharpnes}."), ["sharpnes"]],
    ["a missing key of a made value, in a line", inScene("& local made = new item()", "The {made.sharpnes}."), ["sharpnes"]],
    ["a missing key of a value whose type is a kind", inFunction("local made: item = item.sword", "print(made.sharpnes)") + SCENE, ["sharpnes"]],
    ["a name nothing declares, in a line", inScene("The {missing}."), ["missing"]],
    ["a call to a function nothing declares, in a line", inScene("The {missing(1)}."), ["missing"]],
    ["a call to a function nothing declares, in a choice", inScene("choose", "  * Take {missing(1)}", "    Taken.", "end"), ["missing"]],
    ["a name nothing declares, as a value", lines("define item.a {", "  sharpness = missing", "}") + SCENE, ["missing"]],
    ["a missing library function, in a line", inScene('The {string.uper("x")}.'), ["string.uper"]],
    ["a call without an argument it needs, in a line", lines("function half(n: number)", "  return n / 2", "end") + inScene("The {half()}."), ["half"]],
    ["a call with an argument it does not take", lines("function one()", "  return 1", "end") + inScene("& print(one(2))"), ["one"]],
    ["a library call without an argument it needs, in a line", inScene("The {math.abs()}."), ["math.abs"]],
    ["a call with a wrong number of arguments, in a choice", lines("function half(n: number)", "  return n / 2", "end") + inScene("choose", "  * Take {half()}", "    Taken.", "end"), ["half"]],
    ["a call with a wrong number of arguments, in a condition", lines("function half(n: number)", "  return n / 2", "end") + inScene("if half() then", "  A coin.", "end"), ["half"]],
    ["a call in the arguments of a scene", lines("function half(n: number)", "  return n / 2", "end") + inScene("-> room(half())") + lines("scene room(a: number)", "  Hi {a}.", "end"), ["half"]],
    ["a type checking mode there is none of", lines("override config.typecheck {", '  mode = "loose"', "}") + SCENE, ['"loose"']],
    ["a value a framing cannot hold", lines("define framing.low {", "  y = -2", "}") + SCENE, ["-2"]],
  ])("%s", async (_, text, places) => {
    for (const mode of [STRICT, ""]) {
      const source = mode + ITEM + text;
      const { program } = await compileTyped(compilerOf({ [MAIN]: source }), MAIN);
      expect(withoutUnused(program.diagnostics?.[MAIN]).map((diagnostic) => written(source, diagnostic))).toEqual(places);
    }
  });

  test("each form of a call or a divert with a wrong number of arguments", async () => {
    const functions = lines("function half(n: number)", "  return n / 2", "end", "store tools = { cut = half }", "scene room(a: number)", "  Hi {a}.", "end");
    const FORMS: [call: string, strict: string, byDefault?: string][] = [
      ["& half(1, 2)", "half", "half"],
      ["& half()", "half", "half"],
      ["& print((half)())", "(half)"],
      ["& tools.cut()", "tools.cut"],
      ["& tools:cut(1)", "tools"],
      ['& string.rep("a")', "string.rep", 'string.rep("a")'],
      ['& ("a"):rep()', '("a"):rep', '("a"):rep()'],
      ['& ("a"):upper(1, 2)', '("a"):upper', '("a"):upper(1, 2)'],
      ["-> room(1, 2)", "-> room(1, 2)", "-> room(1, 2)"],
      ["-> room", "-> room", "-> room"],
    ];
    const places = async (text: string) => withoutUnused((await compileTyped(compilerOf({ [MAIN]: text }), MAIN)).program.diagnostics?.[MAIN]).map((diagnostic) => written(text, diagnostic));
    const found: typeof FORMS = [];
    for (const [call] of FORMS) {
      const text = functions + inScene(call);
      const [strict, byDefault] = [await places(STRICT + text), await places(text)];
      found.push([call, strict.join(" and "), ...(byDefault.length > 0 ? ([byDefault.join(" and ")] as const) : ([] as const))]);
    }
    expect(found).toEqual(FORMS);
  });
});

describe("a function in a definition (I-412, I-4249)", { timeout: LIMIT }, () => {
  const inHero = (header: string, ...body: string[]) => lines(`${header} {`, ...body.map((line) => `  ${line}`), "}");
  const GREET = inHero("define hero", "hp = 1", "greet: (string) -> string = function(who)", "  return who", "end", "wave = function()", "  return 1", "end");

  test("a function that fits its kind's type gets no warning, however it returns", async () => {
    const fitting = [
      ["greet = function(who)", "  return who", "end"],
      ["greet = function()", '  return "x"', "end"],
      ["greet = function(who: string): string", '  if who == "" then', "    return who", "  end", '  return ""', "end"],
      ["wave = function(times)", "  return times", "end"],
    ];
    const text = GREET + fitting.map((body, i) => inHero(`define hero.at_${i}`, ...body)).join("") + inHero("override hero", ...fitting[0]!) + SCENE;
    expect(await reports(text)).toEqual([]);
    expect(await reports(STRICT + text)).toEqual([]);
  });

  test("a function that does not fit is reported on the function", async () => {
    const said = async (...body: string[]) => (await reports(GREET + inHero("define hero.bob", ...body) + SCENE)).map((report) => report.slice(0, report.indexOf(": Expected") + 1 || report.indexOf(":")));
    expect(await said("greet = function(who: number)", "  return who", "end")).toEqual(["function(who: number)…:"]);
    expect(await said("greet = function(who): number", "  return 1", "end")).toEqual(["function(who): number…:"]);
    expect(await said("greet = function(who)", "end")).toEqual(["end"]);
    expect(await said("greet = 5")).toEqual(["5:"]);
  });

  test.each<[string, (body: string[]) => string]>([
    ["without a type", (body) => inHero("define hero.bob", 'hp = "one"', "wave = function()", ...body, "end")],
    ["whose kind has a type", (body) => inHero("define hero.bob", 'hp = "one"', "greet = function(who)", ...body, "end")],
    ["with a type", (body) => inHero("define hero.bob", 'hp = "one"', "greet: (string) -> string = function(who)", ...body, "end")],
    ["in an `override`", (body) => inHero("override hero", 'hp = "one"', "greet = function(who)", ...body, "end")],
    ["in a definition in a function", (body) => lines("function make()") + inHero("define hero.bob", 'hp = "one"', "greet = function(who)", ...body, "end") + lines("end")],
  ])("a mistake inside a function %s is reported once, and so is one beside it", async (_, define) => {
    for (const mode of [STRICT, ""]) {
      const source = mode + GREET + define(['  local _n = math.abs("a")', '  return "x"']) + SCENE;
      const { program } = await compileTyped(compilerOf({ [MAIN]: source }), MAIN);
      expect(withoutUnused(program.diagnostics?.[MAIN]).map((diagnostic) => written(source, diagnostic)).sort()).toEqual(['"a"', '"one"']);
    }
  });
});

describe("a store has the type a scene gives it (I-412, I-4264)", { timeout: LIMIT }, () => {
  const STORES = STRICT + lines('store title = "a"', "store points = 1", "store later = nil", "store bag = {}", "store typed: number = 1");
  const WRITES = ["& bag.coins = 1", "& later = 2"];

  test.each(["title", "points", "later", "bag.coins", "typed"])("`%s` in a definition's value and in a line", async (read) => {
    const inCode = await reports(STORES + inScene(...WRITES, `& local n: number = ${read}`, "& print(n)"));
    expect(inCode).toEqual(read === "title" ? [wrong("title", "number", "string")] : []);
    expect(await reports(STORES + ITEM + lines("define item.a {", `  sharpness = ${read}`, "}") + inScene(...WRITES))).toEqual(inCode);
    expect(await reports(STORES + inScene(...WRITES, `The {math.abs(${read})}.`))).toEqual(inCode);
  });
});

describe("edits to a definition's types (I-412)", { timeout: LIMIT }, () => {
  test("each edit gives the warnings a new session gives, and rechecks only what it changes", async () => {
    const files: Record<string, string> = {
      [MAIN]: STRICT + lines("define hero.bob {", "  hp = 3", "}", "scene start", "  & hero.bob.hp = 4", "  {hero.bob.hp}", "end", "scene other", "  & print(1)", "end"),
      [OTHER]: lines("type Points = number", "define hero {", "  hp: Points = 1", "}"),
    };
    const compiler = compilerOf(files);
    const checks = newTypeChecks();
    const step = async () => {
      const texts = Object.fromEntries(Object.keys(files).map((uri) => [uri, textOf(compiler, uri)]));
      const { program, stats } = await compileTyped(compiler, MAIN, checks);
      const warm = Object.fromEntries(Object.keys(files).map((uri) => [uri, withoutUnused(program.diagnostics?.[uri]).map((diagnostic) => shown(texts[uri]!, diagnostic))]));
      for (const uri of Object.keys(files)) expect(warm[uri]).toEqual(await reports(texts[MAIN]!, { [OTHER]: texts[OTHER]! }, uri));
      return { main: warm[MAIN]!, checked: stats!.checkedUnits };
    };
    expect((await step()).main).toEqual([]);

    edit(compiler, OTHER, "type Points = number", "type Points = string");
    expect((await step()).main.sort()).toEqual([wrong("3", "string", "number"), wrong("4", "string", "number")]);

    edit(compiler, OTHER, "hp: Points", "hp: number");
    expect((await step()).main).toEqual([]);

    edit(compiler, MAIN, "hp = 3", 'hp = "x"');
    expect((await step()).main).toEqual([wrong('"x"', "number", "string")]);

    edit(compiler, MAIN, "scene start\n", "\n\nscene start\n");
    expect(await step()).toEqual({ main: [wrong('"x"', "number", "string")], checked: 0 });
  });
});
