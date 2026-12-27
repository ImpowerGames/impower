import { describe, expect, test } from "vitest";
import { inScene, livingSession, reports, SCENE, shown, STRICT, withoutUnused } from "./typeReports";
import { compilerOf, lines, MAIN, OTHER } from "./undeclaredPropertyReports";

const LIMIT = 240_000;
const MODES = ["", STRICT];

const TYPES = lines(
  "type Point = { x: number, w: number? }",
  "type Tone = { hue: number, sat: number? }",
  "type Timing = { duration: number, delay: number? }",
  "type Pace = { duration: number, speed: number? }",
  "type Box<T> = { value: T, extra: T? }",
  "type Pair<A, B = A> = { first: A, second: B? }",
  "type Id = number",
  "type Tree = { size: number, left: Tree? }",
  "type Look = Tone",
);

const problem = (key: string, owner: string, meant?: string) => `${key}: Cannot add property \`${key}\` to ${owner}.${meant ? ` Did you mean \`${meant}\`?` : ""}`;
const inTable = (key: string, owner: string, place: string, meant?: string) => `${problem(key, owner, meant)} To add it on purpose, write it in a block instead of a table: \`${place.replace("…", `declare ${key} = …`)}\`.`;
const inBlock = (key: string, owner: string, meant?: string) => `${problem(key, owner, meant)} To add it on purpose, write \`declare ${key}\`.`;

const defined = (type: string, value: string, given: string) => TYPES + lines("define item {", `  look: ${type} = ${value}`, "}", "define item.sword {", `  look = ${given}`, "}") + SCENE;
const unknown = (text: string) => reports(text).then((found) => found.filter((report) => /: Cannot add property /.test(report)));
const zzz = inTable("zzz", "item `sword`", "look { … }");

describe("a key that the property's written type allows (I-4343)", { timeout: LIMIT }, () => {
  test.each(MODES)("the ticket's map and optional field", async (mode) => {
    const map = lines("type Point = { x: number }", "define atlas {", "  map: { [string]: Point } = {}", "}", "define atlas.town {", "  map = { a = { x = 1 } }", "}");
    expect(await reports(mode + map + SCENE)).toEqual([]);
    expect(await reports(mode + map.replace("map = { a = { x = 1 } }", "map {\n    a = { x = 1 }\n  }") + SCENE)).toEqual([]);
    const lamp = lines("type Tone = { hue: number }", "define lamp {", "  look: { size: number, tone: Tone? } = { size = 1 }", "}", "define lamp.red {", "  look = { size = 2, tone = { hue = 3 } }", "}");
    expect(await reports(mode + lamp + SCENE)).toEqual([]);
    expect(await reports(mode + lamp.replace("tone = {", "glow = {") + SCENE)).toEqual([inTable("glow", "lamp `red`", "look { … }")]);
  });

  test.each<[string, string, string]>([
    ["{ [string]: Point }", "{}", "{ a = { x = 1 } }"],
    ["{ [string]: Point }", "{ z = { x = 0 } }", "{ a = { x = 1 }, z = { x = 1, w = 2 } }"],
    ["{ [string]: number }?", "nil", "{ a = 1 }"],
    ["{ [string]: { [string]: number } }", "{}", "{ a = { b = 1 } }"],
    ["{ size: number, [string]: number }", "{ size = 1 }", "{ size = 1, a = 2 }"],
    ["{ size: number, tone: number? }", "{ size = 1 }", "{ size = 1, tone = 2 }"],
    ["Tone", "{ hue = 1 }", "{ sat = 1 }"],
    ["Look", "{ hue = 1 }", "{ sat = 1 }"],
    ["Tone?", "nil", "{ hue = 1, sat = 1 }"],
    ["Timing | Pace", "{ duration = 1 }", "{ duration = 1, speed = 2 }"],
    ["Timing & Pace", "{ duration = 1 }", "{ duration = 1, delay = 1, speed = 2 }"],
    ['Timing | "none"', "{ duration = 1 }", "{ duration = 1, delay = 1 }"],
    ["Box<number>", "{ value = 1 }", "{ value = 1, extra = 2 }"],
    ["Box<Tone>", "{ value = { hue = 1 } }", "{ value = { hue = 1, sat = 2 }, extra = { hue = 1, sat = 2 } }"],
    ["Pair<Tone>", "{ first = { hue = 1 } }", "{ first = { hue = 1 }, second = { hue = 1, sat = 2 } }"],
    ["{ [number]: string }", "{}", '{ [1] = "a", [2] = "b" }'],
    ["{ [Id]: string }", "{}", '{ [1] = "a" }'],
    ["{ Tone }", "{}", "{ { hue = 1, sat = 2 } }"],
    ["{ Tone }", "{ { hue = 1 } }", "{ { hue = 1, sat = 2 } }"],
    ["{ Tone } | { [string]: Tone }", "{ { hue = 1 } }", "{ a = { hue = 1, sat = 2 } }"],
    ["{ inner: { a: number, b: number? } }", "{ inner = { a = 1 } }", "{ inner = { a = 1, b = 2 } }"],
    ["Tree", "{ size = 1 }", "{ size = 1, left = { size = 1, left = { size = 2, left = { size = 3 } } } }"],
    ["{ write x: { a: number, b: number? }, read x: { a: number } }", "{ x = { a = 1 } }", "{ x = { a = 1, b = 2 } }"],
    ["any", "{ size = 1 }", "{ zzz = { a = 1 } }"],
    ["{ free: any }", "{ free = { c = 1 } }", "{ free = { d = 1 } }"],
    ["typeof({ size = 1, tone = 2 })", "{ size = 1, tone = 2 }", "{ size = 1, tone = 3 }"],
  ])("`%s` with the default `%s` takes `%s`", async (type, value, given) => {
    for (const mode of MODES) expect(await unknown(mode + defined(type, value, given))).toEqual([]);
  });

  test.each<[string, string, string, string[]]>([
    ["Tone", "{ hue = 1 }", "{ hue = 1, zzz = 1 }", [zzz]],
    ["Tone", "{ hue = 1 }", "{ hue = 1, satt = 1 }", [inTable("satt", "item `sword`", "look { … }", "sat")]],
    ["Tone?", "nil", "{ hue = 1, zzz = 1 }", [zzz]],
    ["{ size: number, tone: Tone? }", "{ size = 1 }", "{ size = 1, tone = { hue = 1, zzz = 1 } }", [inTable("zzz", "item `sword`", "look { tone { … } }")]],
    ["Timing | Pace", "{ duration = 1 }", "{ duration = 1, zzz = 2 }", [zzz]],
    ["Timing & Pace", "{ duration = 1 }", "{ duration = 1, zzz = 2 }", [zzz]],
    ['Timing | "none"', "{ duration = 1 }", "{ duration = 1, zzz = 1 }", [zzz]],
    ["Box<number>", "{ value = 1 }", "{ value = 1, zzz = 2 }", [zzz]],
    ["{ [number]: string }", "{}", "{ zzz = \"a\" }", [zzz]],
    ["{ Tone }", "{}", "{ { hue = 1, zzz = 2 } }", [inTable("zzz", "item `sword`", "look { { … } }")]],
    ["Tree", "{ size = 1 }", "{ size = 1, left = { size = 1, zzz = 1 } }", [inTable("zzz", "item `sword`", "look { left { … } }")]],
  ])("`%s` with the default `%s` does not take a key of `%s`", async (type, value, given, expected) => {
    for (const mode of MODES) expect(await unknown(mode + defined(type, value, given))).toEqual(expected);
  });

  test("a property without a written type takes only the keys of its default", async () => {
    const lamp = (value: string) => lines("define lamp {", "  look = { size = 1 }", "}", "define lamp.red {", `  look = ${value}`, "}") + SCENE;
    expect(await reports(lamp("{ size = 2, tone = 3 }"))).toEqual([inTable("tone", "lamp `red`", "look { … }")]);
    expect(await reports(lamp("{ size = 2 }"))).toEqual([]);
  });
});

describe("where a written type can stand (I-4343)", { timeout: LIMIT }, () => {
  const kind = TYPES + lines("define item {", "  look: Tone = { hue = 1 }", "  parts {", "    tip: Tone = { hue = 1 }", "  }", "}");

  test("a property inside a block, and a block in place of a table", async () => {
    const parts = (...body: string[]) => reports(kind + lines("define item.sword {", ...body, "}") + SCENE);
    expect(await parts("  parts {", "    tip { sat = 2 }", "  }", "  look {", "    sat = 2", "  }")).toEqual([]);
    expect(await parts("  parts {", "    tip { satt = 2 }", "  }", "  look {", "    zzz = 2", "  }")).toEqual([inBlock("satt", "item `sword`", "sat"), inBlock("zzz", "item `sword`")]);
  });

  test("a parent's declared property, in a child and a grandchild", async () => {
    const chain = kind + lines("define item.sword {", "  declare edge: Tone = { hue = 1 }", "}", "define item.long as sword {", "  edge = { hue = 1, sat = 2 }", "}", "define item.longer as long {", "  edge = { hue = 1, sat = 2, zzz = 3 }", "}");
    expect(await reports(chain + SCENE)).toEqual([inTable("zzz", "item `longer`", "edge { … }")]);
  });

  test("an `override` of a kind, and an `override` and a `replace` of a definition", async () => {
    const amended = (key: string) => {
      const block = (header: string) => lines(`${header} {`, `  look = { hue = 2, ${key} = 3 }`, "}");
      return kind + lines("define item.sword {}", "define item.axe {}") + block("override item") + block("override item.sword") + block("replace item.axe") + SCENE;
    };
    expect(await reports(amended("sat"))).toEqual([]);
    expect(await reports(amended("zzz"))).toEqual(["item", "item `sword`", "item `axe`"].map((owner) => inTable("zzz", owner, "look { … }")));
  });

  test("a property that an `override` declares", async () => {
    const text = (key: string) => kind + lines("override item {", "  declare edge: Tone = { hue = 1 }", "}", "define item.sword {", `  edge = { hue = 1, ${key} = 2 }`, "}") + SCENE;
    expect(await reports(text("sat"))).toEqual([]);
    expect(await reports(text("zzz"))).toEqual([inTable("zzz", "item `sword`", "edge { … }")]);
  });

  test("a property under a typed open mark", async () => {
    const text = (key: string) => TYPES + lines("define item {", "  parts {", "    ...: Tone", "    tip = { hue = 1 }", "  }", "}", "define item.sword {", "  parts {", `    tip = { hue = 1, ${key} = 2 }`, "    other = { hue = 1, sat = 2 }", "  }", "}") + SCENE;
    expect(await reports(text("sat"))).toEqual([]);
    expect(await reports(text("zzz"))).toEqual([inTable("zzz", "item `sword`", "tip { … }")]);
  });

  test("a definition, script code and a story line agree", async () => {
    const uses = (key: string) => inScene(`& print(item.sword.look.${key})`, `& item.sword.look.${key} = 1`, `Seen {item.sword.look.${key}}.`);
    const text = (key: string) => kind + lines("define item.sword {", `  look = { hue = 1, ${key} = 2 }`, "}") + uses(key);
    for (const mode of MODES) {
      expect(await reports(mode + text("sat"))).toEqual([]);
      expect(await reports(mode + text("zzz"))).toHaveLength(4);
    }
  });

  test("the values of a map have the keys of their type, in a definition and in script code", async () => {
    const map = TYPES + lines("define atlas {", "  map: { [string]: Point } = { z = { x = 0 } }", "}", "define atlas.town {", "  map = { z = { x = 1, w = 2 } }", "}");
    for (const mode of MODES) expect(await reports(mode + map + inScene("& print(atlas.town.map.z.w)", "& atlas.town.map.z.w = 3", "Seen {atlas.town.map.z.w}."))).toEqual([]);
  });

  test.each(["{ [string]: { [string]: number } }", "{ [string]: any }"])("a value of `%s` takes any key in script code as well", async (type) => {
    const map = lines("define atlas {", `  map: ${type} = { z = { x = 0 } }`, "}", "define atlas.town {", "  map = { z = { x = 1, y = 2 } }", "}");
    for (const mode of MODES) expect(await reports(mode + map + inScene("& print(atlas.town.map.z.y)", "& atlas.town.map.z.y = 3", "Seen {atlas.town.map.z.y}."))).toEqual([]);
  });

  test("a misspelt key of a map's value is compared with the keys of its type in script code", async () => {
    const map = lines("define atlas {", "  map: { [string]: { x: number, width: number? } } = { z = { x = 0 } }", "}", "define atlas.town {}");
    expect(await reports(map + inScene("& print(atlas.town.map.z.widht)"))).toEqual(["widht: Key `widht` not found in table `town`. Did you mean `width`?"]);
  });

  test("a path in a definition's value: a key that the type allows gets no warning in a list, and one error where a value is needed", async () => {
    const places = TYPES + lines("define lamp {", "  look: { size: number, tone: Tone? } = { size = 1 }", "  map: { [string]: Point } = {}", "}", "define lamp.red {}", "define item {", "  list: { any } = {}", "  other: any = 1", "}");
    const given = (value: string) => reports(places + lines("define item.sword {", `  ${value}`, "}") + SCENE);
    const missing = (path: string) => `${path}: Cannot find item or path named \`${path}\``;
    for (const path of ["lamp.red.look.tone", "lamp.red.map.a"]) expect(await given(`list = { ${path} }`), path).toEqual([]);
    const unfound = (value: string) => given(value).then((found) => found.filter((report) => report.includes("Cannot find")));
    for (const path of ["lamp.red.look.tone", "lamp.red.look.tone.hue", "lamp.red.map.a", "lamp.red.map.a.x"]) {
      expect(await unfound(`list = { ${path} }`), path).toEqual([]);
      expect(await unfound(`other = ${path}`), path).toEqual([`severity 1 ${missing(path)}`]);
    }
    expect(await unfound("list = { lamp.red.look.zzz }")).toEqual([missing("lamp.red.look.zzz")]);
  });

  test("types that name each other many times over are read up to a limit", () => {
    const names = Array.from({ length: 12 }, (_, i) => i);
    const web = lines(...names.map((name) => `type W${name} = { ${names.map((key) => `k${key}: W${key}?`).join(", ")} }`));
    const given = (value: string) => web + lines("define item {", "  look: W0? = nil", "}", "define item.sword {", `  look = ${value}`, "}") + SCENE;
    const compiled = (text: string) => {
      const { program } = compilerOf({ [MAIN]: text }).compile({ textDocument: { uri: MAIN } });
      return withoutUnused(program.diagnostics?.[MAIN]).map((diagnostic) => shown(text, diagnostic));
    };
    expect(compiled(given("{ k1 = { k2 = { k3 = { k4 = {} } } } }"))).toEqual([]);
    expect(compiled(given("{ zzz = {} }"))).toEqual([zzz]);
  });

  test("a built-in kind", async () => {
    const points = (key: string) => lines("define synth.hum {", "  envelope {", `    points = { { time = 0, ${key} = 1 } }`, "  }", "}") + SCENE;
    expect(await reports(points("level"))).toEqual([]);
    expect(await reports(points("levl"))).toEqual([
      inTable("levl", "synth `hum`", "points { { … } }", "level"),
      "severity 1 define synth.hum : envelope.points[1].level expects a finite number.",
    ]);
    const built = lines(
      "define synth.ping {",
      "  vibrato = { on = true, order = 2, rate = 3 }",
      "  arpeggio {",
      '    steps = { { tone = 1, level = 1, phase = 0, shape = "sine" } }',
      "  }",
      "}",
      "define gradient.sky {",
      '  stops = { { color = "red", opacity = 1, position = 0 } }',
      "}",
      "define graphic.drawn {",
      '  shapes = { { frames = { "M 0 0" }, fps = 2 } }',
      "}",
      "define animation.wobble {",
      '  keyframes = { { rotate = "0deg", border_color = "red", offset = 0 }, { rotate = "90deg" } }',
      "}",
    );
    expect(await reports(built + SCENE)).toEqual([]);
    const misspelt = lines("define animation.wobble {", '  keyframes = { { opacty = 1 }, { opacity = 0 } }', "}");
    expect(await reports(misspelt + SCENE)).toEqual([inTable("opacty", "animation `wobble`", "keyframes { { … } }", "opacity")]);
  });
});

describe("an edit of the type (I-4343)", { timeout: LIMIT }, () => {
  const kind = lines("type Shade = { sat: number? }", "type Tone = { hue: number, shade: Shade? }", "define item {", "  look: Tone = { hue = 1 }", "}");
  const sword = lines("define item.sword {", "  look = { hue = 1, shade = { sat = 2 } }", "}") + SCENE;

  test.each<[string, Record<string, string>, string]>([
    ["the same file", { [MAIN]: kind + sword }, MAIN],
    ["another file", { [MAIN]: sword, [OTHER]: kind }, OTHER],
  ])("in %s changes which keys are reported", async (_, files, uri) => {
    const { edit, step } = livingSession(files);
    expect((await step()).found).toEqual([]);
    edit(uri, "{ sat: number? }", "{ dim: number? }");
    expect((await step()).found).toEqual([inTable("sat", "item `sword`", "look { shade { … } }")]);
    edit(uri, "{ dim: number? }", "{ [string]: number }");
    expect((await step()).found).toEqual([]);
    edit(uri, "shade: Shade?", "tint: Shade?");
    expect((await step()).found).toEqual([inTable("shade", "item `sword`", "look { … }")]);
    edit(uri, "tint: Shade?", "shade: Shade?");
    expect((await step()).found).toEqual([]);
  });
});
