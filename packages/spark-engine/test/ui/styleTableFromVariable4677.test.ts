import { describe, expect, test } from "vitest";
import { buildDefinesContext, compiledStylesOf, declaredStylesOf, shownStyleOrigins } from "@impower/sparkdown/src/compiler/context";
import { compileUI, createHarness } from "./harness/uiTestHarness";

type Struct = Record<string, any>;

const SCENE = ["scene start", "  One.", "  Two.", "end", ""];

const READ = [
  "function read(name, first, second, third)",
  "  local value = style[name][first]",
  "  if second then value = value[second] end",
  "  if third then value = value[third] end",
  "  return value",
  "end",
];

const MINE = "store mine = { color = 'red' }";
const TINT = "store tint = 'red'";
const KIND = "define style { hover { color = 'blue', opacity = 1 } }";
const KIND_NESTED = "define style { hover { active { color = 'blue', opacity = 1 }, opacity = 1 } }";
const KIND_CONDITION = "define style { (@hovered) { color = 'blue', opacity = 1 } }";
const KIND_CHILD = "define style { (> text) { color = 'blue', opacity = 1 } }";
const GAP = "define style.box { gap = '1px' }";

const sourceOf = (lines: readonly string[], scene: readonly string[] = SCENE) => [...lines, ...READ, ...scene].join("\n");

const gameWith = (...lines: string[]) => gameOf(sourceOf(lines));

async function gameOf(source: string, connect = true) {
  const harness = createHarness(source, 0, { connect });
  if (connect) await harness.ready;
  expect(harness.errors).toEqual([]);
  const { game } = harness;
  const redefined = Object.values(game.program.diagnostics ?? {}).flat().filter(({ code }) => code === "redefined-builtin");
  expect(redefined).toHaveLength(source.split("\n").filter((line) => line.startsWith("define style {")).length);
  const drawnSheet = (sheet: string): Struct =>
    (harness.snapshotFiltered("ui/create") as Struct[]).findLast(({ params }) => params?.name === sheet)?.["params"].content.styles ?? {};
  return {
    game,
    published: (name = "box"): Struct => (buildDefinesContext(game.vm.defines()) as Struct)["style"][name],
    looked: (name = "box"): Struct => (game.context as Struct)["style"][name],
    drawn: (name = "box"): Struct => drawnSheet("style-styles")[name],
    drawnBuiltin: (name: string): Struct => drawnSheet("style-builtins")[name],
    sent: (name = "box"): Struct => game.styleOrigins.authored[name]!,
    toDraw: (name = "box"): Struct => shownStyleOrigins(compiledStylesOf(game.program), declaredStylesOf(game.vm.defines())).authored[name]!,
    readIn: (...path: string[]): unknown => {
      const called = game.vm.callTracked("read", path.map((value) => ({ kind: "value", value })));
      if (!called.ok) throw new Error(`The story could not read ${path.join(".")}: ${JSON.stringify(called)}`);
      const [value] = called.values;
      return value?.kind === "value" ? value.value : undefined;
    },
  };
}

const at = (style: Struct, path: readonly string[]): unknown => path.reduce<any>((value, key) => value?.[key], style);

const fieldsOf = (style: Struct): Struct => Object.fromEntries(Object.entries(style).filter(([key]) => !key.startsWith("$")));

const comparable = (value: unknown) => (value == null ? undefined : String(value));

const RED = { color: "red" };
const RED_OPAQUE = { color: "red", opacity: 1 };

describe("a table given to a style is that very table wherever the style is read", () => {
  test.each<[string, string[], string[], Struct]>([
    ["a state block of a `define`", [MINE, KIND, "define style.box { hover = mine }"], ["hover"], RED],
    ["an `override`", [MINE, KIND, GAP, "override style.box { hover = mine }"], ["hover"], RED],
    ["an `override` of a table with a table", [MINE, "store other = { color = 'green', opacity = 3 }", KIND, "define style.box { hover = other }", "override style.box { hover = mine }"], ["hover"], { color: "red", opacity: 3 }],
    ["a `replace`", [MINE, KIND, "define style.box { hover { opacity = 0.5, border = '1px' } }", "replace style.box { hover = mine }"], ["hover"], RED],
    ["a `define … as`", [MINE, KIND, "define style.base { gap = '1px' }", "define style.box as base { hover = mine }"], ["hover"], RED],
    ["the result of a function", [KIND, "function make()", "  return { color = 'red' }", "end", "store mine = make()", "define style.box { hover = mine }"], ["hover"], RED],
    ["another definition's block", [KIND, "define palette { warm { color = 'red' } }", "define style.box { hover = palette.warm }"], ["hover"], RED],
    ["an empty table", ["store mine = {}", KIND, "define style.box { hover = mine }"], ["hover"], {}],
    ["a condition", [MINE, KIND_CONDITION, "define style.box { (@hovered) = mine }"], ["@hovered"], RED],
    ["a child block", [MINE, KIND_CHILD, "define style.box { (> text) = mine }"], ["> text"], RED],
    ["a table inside the table", ["store mine = { active = { color = 'red' } }", KIND_NESTED, "define style.box { hover = mine }"], ["hover", "active"], RED],
    ["a table in a block written in place", [MINE, KIND_NESTED, "define style.box { hover { active = mine } }"], ["hover", "active"], RED],
  ])("%s", async (_name, lines, path, table) => {
    const style = await gameWith(...lines);
    for (const field of ["color", "opacity", "border"]) {
      expect(comparable(style.readIn("box", ...path, field)), `the story's ${field}`).toBe(comparable(table[field]));
    }
    expect(at(style.published(), path)).toEqual(table);
    expect(at(style.looked(), path)).toEqual(table);
    expect(at(style.drawn(), path)).toEqual(table);
  });

  test("and the block around it keeps the kind's other fields", async () => {
    const style = await gameWith(MINE, KIND_NESTED, "define style.box { hover { active = mine } }");
    for (const read of [style.published, style.looked, style.drawn]) expect(read()["hover"]).toEqual({ opacity: 1, active: RED });
    const whole = await gameWith("store mine = { active = { color = 'red' } }", KIND_NESTED, "define style.box { hover = mine }");
    for (const read of [whole.published, whole.looked, whole.drawn]) expect(read()["hover"]).toEqual({ active: RED });
  });

  test("on a built-in style, which keeps its own fields in the built-in sheet", async () => {
    const style = await gameWith(MINE, KIND_CONDITION, "override style.button { (@hovered) = mine }");
    expect(style.published("button")["@hovered"]).toEqual(RED);
    expect(style.drawn("button")["@hovered"]).toEqual(RED);
    const plain = await gameWith(GAP);
    expect(style.drawnBuiltin("button")).toEqual(plain.drawnBuiltin("button"));
  });
});

describe("a block written in place keeps the kind's other fields", () => {
  test.each<[string, string[], string[], Struct]>([
    ["a state block", [TINT, KIND, "define style.box { hover { color = tint } }"], ["hover"], RED_OPAQUE],
    ["an `override`", [TINT, KIND, GAP, "override style.box { hover { color = tint } }"], ["hover"], RED_OPAQUE],
    ["a condition", [TINT, KIND_CONDITION, "define style.box { (@hovered) { color = tint } }"], ["@hovered"], RED_OPAQUE],
    ["a child block", [TINT, KIND_CHILD, "define style.box { (> text) { color = tint } }"], ["> text"], RED_OPAQUE],
    ["a block in a block", [TINT, KIND_NESTED, "define style.box { hover { active { color = tint } } }"], ["hover", "active"], RED_OPAQUE],
    ["the style itself", [TINT, "define style { color = 'blue', opacity = 1 }", "define style.box { color = tint }"], [], RED_OPAQUE],
  ])("%s", async (_name, lines, path, block) => {
    const style = await gameWith(...lines);
    for (const [field, value] of Object.entries(block)) expect(style.readIn("box", ...path, field)).toBe(value);
    for (const read of [style.published, style.looked, style.drawn]) expect(fieldsOf(at(read(), path) as Struct)).toEqual(block);
  });
});

describe("a style's own value is shown over the kind's, fixed or from the story", () => {
  const places: [string, string[], (body: string) => string][] = [
    ["a plain property", [], (body) => body],
    ["a state block", ["hover"], (body) => `hover { ${body} }`],
    ["a condition", ["@hovered"], (body) => `(@hovered) { ${body} }`],
    ["a child block", ["> text"], (body) => `(> text) { ${body} }`],
  ];
  const [FIXED, READ_FROM_STORY] = ["opacity = 1, color = 'blue', border = '2px'", "opacity = full, color = cold, border = wide"];
  const kinds: [string, string, string][] = [
    ["fixed", "define", FIXED],
    ["from the story", "define", READ_FROM_STORY],
    ["fixed in an `override`", "override", FIXED],
    ["from the story in an `override`", "override", READ_FROM_STORY],
  ];
  const owns: [string, string, string][] = [
    ["fixed", "opacity = 0.5", "color = tint"],
    ["from the story", "opacity = half", "color = 'red'"],
  ];
  const cases = places.flatMap(([place, path, inPlace]) =>
    kinds.flatMap(([kind, keyword, ofKind]) =>
      owns.map(([own, first, second]) => [place, own, kind, path, `${keyword} style { ${inPlace(ofKind)} }`, inPlace(`${first}, ${second}`)] as const),
    ),
  );

  test.each(cases)("%s: %s in the style, %s in the kind", async (_place, _own, _kind, path, ofKind, ofStyle) => {
    const style = await gameWith(
      TINT,
      "store half = 0.5",
      "store full = 1",
      "store cold = 'blue'",
      "store wide = '2px'",
      ofKind,
      `define style.box { ${ofStyle} }`,
    );
    for (const read of [style.looked, style.drawn]) {
      const block = fieldsOf(at(read(), path) as Struct);
      expect({ ...block, opacity: String(block["opacity"]) }).toEqual({ opacity: "0.5", color: "red", border: "2px" });
    }
  });

  const KEYWORDS = ["define", "override"];

  test.each(KEYWORDS)("the kind's block for a state, in a `%s`, stays after the style's plain properties, and its plain properties stay before the style's blocks", async (keyword) => {
    const style = await gameWith(
      "store size = '40px'",
      `${keyword} style { (@screen_size(sm)) { text_size = '10px' }, gap = '2px' }`,
      "define style.box { text_size = size, (@screen_size(md)) { gap = size } }",
    );
    const keys = Object.keys(fieldsOf(style.drawn()));
    expect(keys).toEqual(["gap", "text_size", "@screen_size(sm)", "@screen_size(md)"]);
  });

  test.each(KEYWORDS)("the style's own blocks stay last when its constants and its values from the story are mixed, over the kind's in a `%s`", async (keyword) => {
    const screens = await gameWith(
      "store size = '40px'",
      `${keyword} style { (@screen_size(sm)) { text_size = '10px' }, gap = '2px' }`,
      "define style.box { text_size = size, (@screen_size(md)) { gap = '8px' } }",
    );
    expect(Object.keys(fieldsOf(screens.drawn()))).toEqual(["gap", "text_size", "@screen_size(sm)", "@screen_size(md)"]);
    const states = await gameWith(TINT, `${keyword} style { (@hovered) { color = 'blue' } }`, "define style.box { border_color = tint, (@focused) { color = 'green' } }");
    expect(Object.keys(fieldsOf(states.drawn()))).toEqual(["border_color", "@hovered", "@focused"]);
    const nested = await gameWith(
      TINT,
      `${keyword} style { (@hovered) { (@focused) { color = 'blue' } } }`,
      "define style.box { (@hovered) { border_color = tint, (@pressed) { color = 'green' } } }",
    );
    expect(Object.keys(nested.drawn()["@hovered"])).toEqual(["border_color", "@focused", "@pressed"]);
  });

  test.each(KEYWORDS)("a property that the kind, in a `%s`, and the style spell in two ways is drawn once, with the style's value", async (keyword) => {
    const style = await gameWith(
      TINT,
      `${keyword} style { ['background-color'] = 'seagreen', ['--edge'] = 'blue', (@hovered) { ['background-color'] = 'navy' } }`,
      "define style.box { background_color = 'purple', __edge = 'red', (@hovered) { background_color = tint } }",
    );
    for (const read of [style.looked, style.drawn]) {
      expect(fieldsOf(read())).toEqual({ background_color: "purple", __edge: "red", "@hovered": { background_color: "red" } });
    }
  });

  const opacity = (keyword: string) => (keyword === "define" ? 0.5 : "0.5");

  const inEachKeyword = (...properties: string[]) => properties.flatMap((property) => KEYWORDS.map((keyword) => [property, keyword] as const));

  test.each(inEachKeyword("text_weight", "['text-weight']"))("the kind's %s, in a `%s`, does not cover the value that a built-in style sets itself", async (weight, keyword) => {
    const style = await gameWith(TINT, `${keyword} style { ${weight} = 700, opacity = 0.5 }`, "override style.button { text_color = tint }");
    expect(style.looked("button")).toMatchObject({ text_weight: "400", opacity: opacity(keyword), text_color: "red" });
    expect(fieldsOf(style.drawn("button"))).toEqual({ text_color: "red" });
    expect(style.drawnBuiltin("button")).toMatchObject({ text_weight: "400", opacity: opacity(keyword) });
    expect(style.drawnBuiltin("button")).not.toHaveProperty("text-weight");
  });

  test.each(inEachKeyword("pointer_events", "['pointer-events']"))("the kind's %s in a state block of a `%s` leaves no empty block over a built-in style's", async (events, keyword) => {
    const style = await gameWith(TINT, `${keyword} style { (@disabled) { ${events} = "auto" } }`, "override style.button { text_color = tint }");
    expect(fieldsOf(style.drawn("button"))).toEqual({ text_color: "red" });
    expect(style.sent("button")).not.toHaveProperty(["@disabled"]);
    expect(style.drawnBuiltin("button")["@disabled"]).toMatchObject({ pointer_events: "none" });
  });
});

describe("a style written `as` another takes the values that the other reads from the story (I-4702)", () => {
  const PARENT = [TINT, "define style.base { color = tint, gap = '1px', (@hovered) { color = tint, opacity = 1 } }"];
  const HOVERED = { color: "red", opacity: "1" };

  test.each<[string, string[], Struct]>([
    ["with constants of its own", ["define style.box as base { gap = '2px', (@hovered) { opacity = 0.5 } }"], { color: "red", gap: "2px", "@hovered": { color: "red", opacity: "0.5" } }],
    ["with nothing of its own", ["define style.box as base { }"], { color: "red", gap: "1px", "@hovered": HOVERED }],
    ["with a value of its own over the parent's", ["define style.box as base { color = 'green' }"], { color: "green", gap: "1px", "@hovered": HOVERED }],
    ["with a value from the story over a constant", ["define style.box as base { gap = tint }"], { color: "red", gap: "red", "@hovered": HOVERED }],
    ["through a style between them", ["define style.box as middle { }", "define style.middle as base { gap = '3px' }"], { color: "red", gap: "3px", "@hovered": HOVERED }],
  ])("%s", async (_name, lines, expected) => {
    const style = await gameWith(...PARENT, ...lines);
    for (const read of [style.looked, style.drawn]) expect(fieldsOf(read())).toEqual(expected);
  });

  test.each<[string, string[]]>([
    ["fixed", ["define style { color = 'blue', border = '2px' }"]],
    ["fixed in an `override`", ["override style { color = 'blue', border = '2px' }"]],
    ["from the story", ["store cold = 'blue'", "store wide = '2px'", "override style { color = cold, border = wide }"]],
  ])("with the kind's values beneath, %s", async (_name, kind) => {
    const style = await gameWith(...PARENT, ...kind, "define style.box as base { }");
    for (const read of [style.looked, style.drawn]) {
      expect(fieldsOf(read())).toEqual({ color: "red", gap: "1px", border: "2px", "@hovered": HOVERED });
    }
  });

  const HELD = "define style.base { (@hovered) { color = 'blue', opacity = 1 } }";
  const TWO = ["define style.base { color = 'blue' }", "define style.middle as base { gap = '1px' }"];

  test.each<[string, string[], Struct]>([
    ["one value over a constant of the style above it", ["define style.base { color = 'blue' }", "define style.middle as base { color = tint }", "define style.box as middle { gap = '1px' }"], { color: "red", gap: "1px" }],
    ["one value that an `override` gives the style between them", [...TWO, "override style.middle { color = tint }", "define style.box as middle { }"], { color: "red", gap: "1px" }],
    ["one value spelled in another way", ["define style.base { background_color = 'blue' }", "define style.middle as base { ['background-color'] = tint }", "define style.box as middle { }"], { "background-color": "red" }],
    ["one value inside a block, which keeps the rest of it", [HELD, "define style.middle as base { (@hovered) { color = tint } }", "define style.box as middle { }"], { "@hovered": { color: "red", opacity: "1" } }],
    ["a whole table, which keeps nothing of the block", [MINE, HELD, "define style.box as base { (@hovered) = mine }"], { "@hovered": RED }],
    ["a whole table in an `override`", [MINE, HELD, "define style.box as base { }", "override style.box { (@hovered) = mine }"], { "@hovered": RED }],
    ["a whole table over a block that reads the story", [MINE, "define style.base { (@hovered) { color = tint, opacity = 1 } }", "define style.box as base { (@hovered) = mine }"], { "@hovered": RED }],
  ])("nearer styles that take %s", async (_name, lines, expected) => {
    const style = await gameWith(TINT, ...lines);
    for (const read of [style.looked, style.drawn]) expect(fieldsOf(read())).toEqual(expected);
  });

  const GIVEN = "define style.box as base { (@hovered) = mine }";

  test.each<[string, string[], Struct]>([
    ["a constant", [GIVEN, "override style.box { (@hovered) { gap = '2px' } }"], { color: "red", gap: "2px" }],
    ["a constant over a value of the table", [GIVEN, "override style.box { (@hovered) { color = 'green' } }"], { color: "green" }],
    ["a value from the story", [GIVEN, "override style.box { (@hovered) { gap = tint } }"], { color: "red", gap: "red" }],
    ["a constant, in two `override`s after an `override` that gives the table", ["define style.box as base { gap = '1px' }", "override style.box { (@hovered) = mine }", "override style.box { (@hovered) { gap = '2px' } }", "override style.box { (@hovered) { border = '3px' } }"], { color: "red", gap: "2px", border: "3px" }],
  ])("a table given to a block, and then %s in that block, keeps the block of the style above away", async (_name, lines, block) => {
    const nearer = lines.map((line) => line.replace("style.box", "style.middle"));
    for (const styles of [lines, [...nearer, "define style.box as middle { }"]]) {
      const style = await gameWith(TINT, MINE, HELD, ...styles);
      expect(comparable(style.readIn("box", "@hovered", "opacity"))).toBeUndefined();
      for (const read of [style.looked, style.drawn]) expect(read()["@hovered"]).toEqual(block);
    }
  });

  test.each<[string, string[], string]>([
    ["a store's table", ["store palette = { block = { color = 'red' } }"], "palette.block"],
    ["another definition's block", ["define palette { block { color = 'red' } }"], "palette.block"],
    ["a table two fields down", ["store palette = { warm = { block = { color = 'red' } } }"], "palette.warm.block"],
  ])("%s, read with a dot, is given like any other table", async (_name, lines, table) => {
    const given = `define style.middle as base { (@hovered) = ${table} }`;
    const half = "store half = 0.5";
    const written = await gameWith(...lines, half, HELD, given, "override style.middle { (@hovered) { gap = '2px', opacity = half } }", "define style.box as middle { }");
    const replaced = await gameWith(...lines, half, HELD, given, "replace style.middle { (@hovered) { gap = '2px' } }", "define style.box as middle { }");
    for (const read of [written.looked, written.drawn]) {
      const block = read()["@hovered"];
      expect({ ...block, opacity: String(block["opacity"]) }).toEqual({ color: "red", gap: "2px", opacity: "0.5" });
    }
    for (const read of [replaced.looked, replaced.drawn]) expect(read()["@hovered"]).toEqual({ color: "blue", gap: "2px", opacity: "1" });
  });

  test.each<[string, string[], Struct]>([
    ["in a `define`", ["define style.box as button { (@disabled) = mine }"], RED],
    ["in an `override`", ["define style.box as button { }", "override style.box { (@disabled) = mine }"], RED],
    ["and written into later", ["define style.box as button { (@disabled) = mine }", "override style.box { (@disabled) { gap = '2px' } }"], { color: "red", gap: "2px" }],
    ["in a style between them", ["define style.middle as button { (@disabled) = mine }", "define style.box as middle { }"], RED],
  ])("a table given to a block of a style written `as` a built-in one, %s, keeps the built-in block out of both sheets", async (_name, lines, block) => {
    const style = await gameWith(MINE, ...lines);
    for (const read of [style.looked, style.drawn]) expect(read()["@disabled"]).toEqual(block);
    expect(style.drawnBuiltin("box")).toHaveProperty("text_weight", "400");
    expect(style.drawnBuiltin("box")).not.toHaveProperty(["@disabled"]);
    expect(style.drawnBuiltin("button")["@disabled"]).toMatchObject({ pointer_events: "none" });
  });

  test.each([
    ["as text", "''"],
    ["from the story", "cleared"],
  ])("a built-in style's property emptied %s is in neither sheet, in either spelling", async (_name, value) => {
    for (const key of ["text_weight", "['text-weight']"]) {
      const style = await gameWith("store cleared = ''", `define style.box as button { ${key} = ${value} }`, `override style.card { ['background-color'] = ${value} }`);
      expect(style.drawnBuiltin("box")).not.toHaveProperty("text_weight");
      expect(style.drawnBuiltin("card")).not.toHaveProperty("background_color");
    }
  });

  test("a built-in style's emptied property is gone from its dark theme too", async () => {
    const plain = await gameWith(GAP);
    expect(plain.drawnBuiltin("textstream")["@theme(dark)"]).toHaveProperty("background_color");
    const style = await gameWith("override style.textstream { ['background-color'] = '' }", "define style.box as textstream { background_color = '', (@theme(dark)) { text_color = 'red' } }");
    for (const name of ["textstream", "box"]) {
      expect(style.drawnBuiltin(name)).not.toHaveProperty("background_color");
      expect(style.drawnBuiltin(name)["@theme(dark)"]).toEqual({ text_color: "slate90", color_scheme: "dark" });
    }
  });

  test.each<[string, string[], unknown]>([
    ["a `define`", ["define style.middle as base { opacity = math.pi }"], 0.25],
    ["an `override`", ["define style.middle as base { }", "override style.middle { opacity = math.pi }"], 0.25],
    ["a `replace`", ["define style.middle as base { }", "replace style.middle { opacity = math.pi }"], 0.25],
  ])("a value read from the story's own `math` in %s keeps the constant above it away", async (_name, lines, opacity) => {
    const style = await gameWith("store math = { pi = 0.25 }", "define style.base { opacity = 1 }", ...lines, "define style.box as middle { }");
    expect(style.readIn("box", "opacity")).toBe(opacity);
    for (const read of [style.looked, style.drawn]) expect(String(read()["opacity"])).toBe(String(opacity));
  });

  test("a table read from the story's own `math` is given like any other table", async () => {
    const own = "store math = { pi = { color = 'red' } }";
    const style = await gameWith(own, HELD, "define style.box as base { (@hovered) = math.pi }", "define style.span as button { (@disabled) = math.pi }");
    for (const read of [style.looked, style.drawn]) {
      expect(read()["@hovered"]).toEqual(RED);
      expect(read("span")["@disabled"]).toEqual(RED);
    }
    expect(style.drawnBuiltin("span")).not.toHaveProperty(["@disabled"]);
    const written = await gameWith(own, HELD, "define style.box as base { (@hovered) = math.pi }", "override style.box { (@hovered) { gap = '2px' } }");
    for (const read of [written.looked, written.drawn]) expect(read()["@hovered"]).toEqual({ color: "red", gap: "2px" });
  });

  test.each<[string, string, unknown[]]>([
    ["from a `store`", "tint", ["red", "mono"]],
    ["from the story's own `math`", "math.pi", [0.25, "mono"]],
  ])("a list that holds a value %s is taken whole and keeps the constant above it away", async (_name, item, list) => {
    const lines = [TINT, "store math = { pi = 0.25 }", "define style.base { text_font = 'serif', (@hovered) { text_font = 'serif' } }"];
    const fields = `text_font = { ${item}, 'mono' }, (@hovered) { text_font = { ${item}, 'mono' } }`;
    const inherited = await gameWith(...lines, `define style.middle as base { ${fields} }`, "define style.box as middle { }");
    const amended = await gameWith(...lines, "define style.box as base { }", `override style.box { ${fields} }`);
    const below = await gameWith(...lines, `define style.middle as base { ${fields} }`, "define style.box as middle { text_font = 'fantasy' }");
    for (const read of [inherited.looked, inherited.drawn, amended.looked, amended.drawn]) {
      expect(read()["text_font"]).toEqual(list);
      expect(read()["@hovered"]).toEqual({ text_font: list });
    }
    for (const read of [below.looked, below.drawn]) expect(read()).toMatchObject({ text_font: "fantasy", "@hovered": { text_font: list } });
  });

  test.each<[string, string[], Struct]>([
    ["an `override`", ["override style.button { (@disabled) = mine }"], RED],
    ["and written into later", ["override style.button { (@disabled) = mine }", "override style.button { (@disabled) { gap = '2px' } }"], { color: "red", gap: "2px" }],
  ])("a table given to a built-in style's own block by %s keeps the built-in block out of its sheet and out of a style written `as` it", async (_name, lines, block) => {
    const style = await gameWith(MINE, ...lines, "define style.box as button { }");
    for (const name of ["button", "box"]) {
      for (const read of [style.looked, style.drawn]) expect(read(name)["@disabled"]).toEqual(block);
      expect(style.drawnBuiltin(name)).toHaveProperty("text_weight", "400");
      expect(style.drawnBuiltin(name)).not.toHaveProperty(["@disabled"]);
    }
  });

  test("a table given to a part of a built-in layout keeps the part's built-in style out of the sheet", async () => {
    const style = await gameWith(MINE, "override style.dialogue { (>> speakerinfo) = mine }");
    for (const read of [style.looked, style.drawn]) expect(read("dialogue")[">> speakerinfo"]).toEqual(RED);
    expect(style.drawnBuiltin("dialogue")).not.toHaveProperty([">> speakerinfo"]);
  });

  test("a table given to a block inside a block keeps only that inner block away", async () => {
    const style = await gameWith(
      MINE,
      "define style.base { (@hovered) { opacity = 1, (@focused) { color = 'blue', opacity = 1 } } }",
      "define style.box as base { (@hovered) { (@focused) = mine } }",
      "override style.box { (@hovered) { (@focused) { gap = '2px' } } }",
    );
    for (const read of [style.looked, style.drawn]) expect(read()["@hovered"]).toEqual({ opacity: "1", "@focused": { color: "red", gap: "2px" } });
  });

  test("the story reads them there too", async () => {
    const style = await gameWith(...PARENT, "define style.box as base { gap = '2px' }");
    expect(style.readIn("box", "color")).toBe("red");
    expect(style.readIn("box", "@hovered", "color")).toBe("red");
  });

  test("a built-in parent whose value an `override` reads from the story", async () => {
    const style = await gameWith(TINT, "override style.button { text_color = tint }", "define style.box as button { gap = '2px' }");
    const plain = await gameWith();
    expect(style.looked()).toMatchObject({ text_color: "red", gap: "2px", text_weight: "400" });
    expect(fieldsOf(style.drawn())).toEqual({ text_color: "red", gap: "2px" });
    expect(fieldsOf(style.drawnBuiltin("box"))).toEqual(fieldsOf(plain.drawnBuiltin("button")));
  });

  test.each([
    ["constants", "color = 'red'"],
    ["a value from the story", "color = tint"],
  ])("a part of a layout written `as` a built-in style, with %s, is in neither sheet", async (_name, field) => {
    const style = await gameWith(TINT, "layout phone {", "  bubble { text }", "}", `define style.bubble as card { ${field} }`, "define style.box as card { gap = '1px' }");
    expect(style.drawn()).toMatchObject({ gap: "1px" });
    expect(style.drawnBuiltin("box")).toBeDefined();
    expect(style.drawn("bubble")).toBeUndefined();
    expect(style.drawnBuiltin("bubble")).toBeUndefined();
  });

  test("a parent whose values are all constants", async () => {
    const style = await gameWith("define style.base { gap = '1px' }", "define style.box as base { color = 'red' }");
    for (const read of [style.looked, style.drawn]) expect(fieldsOf(read())).toEqual({ gap: "1px", color: "red" });
  });
});

describe("the style follows the story while the game runs", () => {
  const TABLE = [MINE, KIND, "define style.box { hover = mine }"];

  test("after a write to the variable's table, to the kind and to the style, and after a load", async () => {
    const scene = [
      "scene start",
      "  One.",
      "  & mine.border = '3px'",
      "  Two.",
      "  & style.hover.opacity = 0.25",
      "  Three.",
      "  & style.box.hover = { color = 'green' }",
      "  Four.",
      "end",
      "",
    ];
    const source = sourceOf([...TABLE, "define style.span { hover { color = mine.color } }"], scene);
    const start = async () => {
      const style = await gameOf(source, false);
      const same = (table: Struct, ofKind: number) => {
        for (const field of ["color", "opacity", "border"]) expect(comparable(style.readIn("box", "hover", field))).toBe(comparable(table[field]));
        expect(style.readIn("span", "hover", "opacity")).toBe(ofKind);
        for (const read of [style.published, style.toDraw]) {
          expect(read()["hover"]).toEqual(table);
          expect(read("span")["hover"]).toEqual({ color: "red", opacity: ofKind });
        }
      };
      return { vm: style.game.vm, same };
    };
    const { vm, same } = await start();
    vm.run();
    same({ color: "red" }, 1);
    vm.run();
    same({ color: "red", border: "3px" }, 1);
    const saved = vm.toSave("");
    vm.run();
    same({ color: "red", border: "3px" }, 0.25);
    vm.run();
    same({ color: "green" }, 0.25);
    if (!saved.ok) throw new Error("The story could not be saved.");
    const loaded = await start();
    expect(loaded.vm.loadSave(saved.save).ok).toBe(true);
    loaded.same({ color: "red", border: "3px" }, 1);
    loaded.vm.run();
    loaded.same({ color: "red", border: "3px" }, 0.25);
  });

  test("after an edit without a restart", async () => {
    const style = await gameWith(...TABLE);
    const edit = (from: string, to: string) => {
      const { program, errors } = compileUI(sourceOf(TABLE).replace(from, () => to));
      expect(errors).toEqual([]);
      style.game.updateProgram(program as never);
    };
    edit("  Two.", "  Three.");
    for (const read of [style.published, style.looked, style.sent]) expect(read()["hover"]).toEqual(RED);
    edit("{ hover = mine }", "{ hover { color = 'red', border = mine.color } }");
    for (const read of [style.looked, style.sent]) expect(read()["hover"]).toEqual({ color: "red", border: "red", opacity: 1 });
    edit("  Two.", "  Three.");
    for (const read of [style.published, style.looked, style.sent]) expect(read()["hover"]).toEqual(RED);
  });
});
