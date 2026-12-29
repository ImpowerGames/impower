import { describe, expect, test } from "vitest";
import { inScene, reports, STRICT } from "./typeReports";
import { lines } from "./undeclaredPropertyReports";

const LIMIT = 240_000;

const GROW = lines(
  "define morph.grow {",
  '  method = "match"',
  "  keyframes {",
  '    (from) { screen { state = "off" } }',
  '    (to) { screen { state = "on" } }',
  "  }",
  "  timing { duration = 1 }",
  "}",
);
const END = inScene("Hi.");
const block = (header: string, ...body: string[]) => lines(`${header} {`, ...body.map((line) => `  ${line}`), "}");
const HERO = GROW + block("define hero", "p = morph.grow");
const ann = (...body: string[]) => block("define hero.ann", ...body);

const unknown = (key: string, meant?: string, kind = "morph", written = key) =>
  `${written}: Cannot add property \`${key}\` to ${kind}.${meant ? ` Did you mean \`${meant}\`?` : ""} To add it on purpose, write \`declare ${written}\`.`;
const METOD = unknown("metod", "method");
const redundant = (key: string) => `declare: Property \`${key}\` is already declared by morph; remove \`declare\` to override it.`;

const inBothModes = async (text: string, expected: readonly string[]) => {
  for (const mode of ["", STRICT]) expect(await reports(mode + text), mode).toEqual(expected);
};

const SETTINGS = [
  'blend = "fade"',
  'method = "bend"',
  'fallback = "cut"',
  'depth = "rest"',
  'spread = "1px"',
  "default = true",
  'when = "mask.on"',
  'unless { "mask.off" }',
  'rest { screen { state = "off" } }',
  'replay { from = "0%", to = "50%", chance = "50%", count = 2, delay_min = 0, delay_max = 1 }',
  'timing { trigger = "speech"; sync = "none"; duration = 2; frame_rate = 30; iteration_delay_min = 1; iteration_delay_max = 2 }',
  'keyframes { (from) { screen { state = "off"; opacity = 1 } }; (50%) { timing { state = "half" } }; (to) { screen { state = "on" } } }',
  'layers { brows { blend = "fade"; method = "bend"; spread = "1px"; partner = "lash" } }',
  'clips { { between { "a" }, targets { "b" }, spread = "1px" } }',
  'paints { { targets { "b" }, state = "screen.on", when = "mask.on", fill = "red", stroke = "red", opacity = 0, span = "40%" } }',
];

describe("the settings of a morph in a block over a property that holds one (I-4799)", { timeout: LIMIT }, () => {
  test.each(["p = morph.grow", "p: morph = morph.grow", "p: morph? = nil"])("are known over `%s`", async (held) => {
    await inBothModes(GROW + block("define hero", held) + ann("p {", ...SETTINGS, "}") + END, []);
  });

  test.each([
    ['metod = "match"', [METOD]],
    ['layers { brows { metod = "bend" } }', [METOD]],
    ['rest { screen { stat = "off" } }', [unknown("stat", "state")]],
    ['keyframes { (from) { offst = 0; screen { stat = "off" } } }', [unknown("offst", "offset"), unknown("stat", "state")]],
    ['keyframes { { offst = 0, screen { stat = "off" } } }', [unknown("offst", "offset"), unknown("stat", "state")]],
    ['keyframes { (frm) { screen { state = "off" } } }', [unknown("frm", "(from)", "morph", "(frm)")]],
    ["replay { chnce = 1 }", [unknown("chnce", "chance")]],
    ["replay { { chnce = 1 } }", [unknown("chnce", "chance")]],
    ["duration = 1", [unknown("duration", "timing { duration }")]],
    ["chance = 1", [unknown("chance", "replay { chance }")]],
    ['fill = "red"', [unknown("fill", "paints { { fill } }")]],
    ['partner = "lash"', [unknown("partner", "layers { … { partner } }")]],
    ['timing { method = "match" }', [unknown("method")]],
    ['clips { between { "a" } }', [unknown("between", "{ between }")]],
    [
      'keyframes { (from) { offst = -1; state = "off"; loud = true; mouth = "teeth" } }',
      [unknown("offst", "offset"), unknown("state", "… { state }"), unknown("loud"), unknown("mouth")],
    ],
    ['rest { state = "off"; brows = 1 }', [unknown("state", "… { state }"), unknown("brows")]],
    ['keyframes { { opacty = 1; duration = 1 } }', [unknown("opacty", "… { opacity }"), unknown("duration", "p { timing { duration } }")]],
    ['clips { partner = "lash" }', [unknown("partner", "p { layers { … { partner } } }")]],
    ['paints { fil = "red" }', [unknown("fil", "{ fill }")]],
    ['layers { method = "bend"; partner = "lash"; brows = (-1) }', [unknown("method", "… { method }"), unknown("partner", "… { partner }"), unknown("brows")]],
  ])("a wrong name in `p { %s }` is reported with the right one", async (body, expected) => {
    await inBothModes(HERO + ann(`p { ${body} }`) + END, expected);
  });

  test.each(["p = morph.grow", "p: morph = morph.grow"])("a wrong name over `%s` has one message, not a second one for its value", async (held) => {
    const text = GROW + block("define hero", held);
    await inBothModes(text + ann("p { keyframes { { offst = 0 } } }") + END, [unknown("offst", "offset")]);
    await inBothModes(text + ann("p { layers { brows = (-1) } }") + END, [unknown("brows")]);
    await inBothModes(text + ann("p { layers { brows { method = 3 } } }") + END, [`3: Expected this to be '("bend" | "match" | "trace")?', but got 'number'`]);
  });

  test("a group and a label may hold a variable", async () => {
    const body = "keyframes { (from) { mouth = pose } }; rest { mouth = pose }; layers { mouth = pose }";
    await inBothModes(lines('store pose = { state = "off" }') + HERO + ann(`p { ${body} }`) + END, []);
  });

  test("are known, and a misspelt one is not, in a table and in the table given to `new`", async () => {
    await inBothModes(HERO + ann('p = { method = "match", metod = 1, rest = { screen = { state = "off", stat = 1 } } }') + END, [
      "metod: Cannot add property `metod` to morph. Did you mean `method`? To add it on purpose, write it in a block instead of a table: `p { declare metod = … }`.",
      "stat: Cannot add property `stat` to morph. Did you mean `state`? To add it on purpose, write it in a block instead of a table: `p { rest { screen { declare stat = … } } }`.",
    ]);
    const table = '{ method = "match", metod = 1, replay = { chance = 1, chnce = 1 }, keyframes = { { offst = "1" } }, rest = { state = "off", screen = { state = "off" } } }';
    await inBothModes(HERO + inScene(`& local made = new hero({ p = ${table} })`, "Got {made.p}."), [
      "metod: Cannot add property `metod` to morph. Did you mean `method`?",
      "chnce: Cannot add property `chnce` to morph. Did you mean `chance`?",
      "offst: Cannot add property `offst` to morph. Did you mean `offset`?",
      "state: Cannot add property `state` to morph",
    ]);
  });

  test.each(["override hero.ann", "override hero", "define hero.bob as ann"])("are known, and a misspelt one is not, in `%s`", async (header) => {
    await inBothModes(HERO + ann('p { method = "bend" }') + block(header, 'p { method = "match"; metod = 1 }') + END, [METOD]);
  });

  test("are known, and a misspelt one is not, over a property in a block and in a list of morphs", async () => {
    await inBothModes(GROW + block("define hero", "face { p = morph.grow }") + ann('face { p { method = "match"; metod = 1 } }') + END, [METOD]);
    const listed = await reports(GROW + block("define hero", "p: { morph } = { morph.grow }") + ann('p { { method = "match", metod = 1 } }') + END);
    expect(listed.filter((report) => /^(method|metod):/.test(report))).toEqual([METOD]);
  });

  test("`declare` is not needed for one, and adds a name that a morph has not", async () => {
    await inBothModes(HERO + ann('p { declare method = "match"; declare replay { chance = 1 } }') + END, [redundant("method"), redundant("replay")]);
    await inBothModes(HERO + ann("p { declare pace = 1 }") + block("define hero.bob as ann", "p { pace = 2 }") + END, []);
  });

  test("an open mark in the block lets any name be added there", async () => {
    await inBothModes(HERO + ann("p {", "  ...", "  metod = 1", "  replay { chnce = 1 }", "}") + END, [unknown("chnce", "chance")]);
  });

  test("a type that names a morph and something else has the names of both", async () => {
    const either = (type: string) => GROW + block("define hero", `p: ${type} = morph.grow`);
    await inBothModes(either("morph | { luck: number }") + ann('p { method = "match"; luck = 1; metod = 1 }') + END, [METOD]);
    await inBothModes(either("morph | framing") + ann('p { method = "match"; zoom = 1; zom = 1 }') + END, [unknown("zom", "zoom", "morph | framing")]);
    await inBothModes(either("any") + ann("p { metod = 1; replay { chnce = 1 } }") + END, []);
  });
});

describe("a block over a property that holds a framing or a texteffect (I-4799)", { timeout: LIMIT }, () => {
  const HELD = block("define framing.near", "zoom = 2") + block("define texteffect.nod", "timing { duration = 1 }") + block("define hero", "look = framing.near", "effect = texteffect.nod");

  test("has the settings of the kind, and a wrong one is reported", async () => {
    const effect = (keyframe: string, timing: string) => [`keyframes { { ${keyframe} = 1, easing = "ease" } }`, `timing { ${timing} = 1; fill = "both" }`];
    await inBothModes(HELD + ann('look { x = "1%"; y = "1%"; zoom = 1 }', "effect {", ...effect("opacity", "stagger_delay"), "}") + END, []);
    await inBothModes(HELD + ann("look { zom = 1; blur = 1 }", "effect {", ...effect("opacty", "stager_delay"), "duration = 1", "}") + END, [
      unknown("zom", "zoom", "framing"),
      unknown("blur", undefined, "framing"),
      unknown("opacty", "opacity", "texteffect"),
      unknown("stager_delay", "stagger_delay", "texteffect"),
      unknown("duration", "timing { duration }", "texteffect"),
    ]);
  });

  test("has the settings of the kind, and a wrong one is reported, in a table and in the table given to `new`", async () => {
    const tables = (zoom: string, opacity: string, delay: string) => [
      `look = { ${zoom} = 1 }`,
      `effect = { keyframes = { { ${opacity} = 1 } }, timing = { ${delay} = 1 } }`,
    ];
    const written = (fields: readonly string[]) => HELD + ann(...fields) + END;
    const given = (fields: readonly string[]) => HELD + inScene(`& local made = new hero({ ${fields.join(", ")} })`, "Got {made.look}.");
    const right = tables("zoom", "opacity", "stagger_delay");
    const wrong = tables("zom", "opacty", "stager_delay");
    for (const script of [written, given]) {
      await inBothModes(script(right), []);
      for (const mode of ["", STRICT]) expect((await reports(mode + script(wrong))).map((report) => report.replace(/ To add it on purpose.*/, "")), mode).toEqual([
        "zom: Cannot add property `zom` to framing. Did you mean `zoom`?",
        "opacty: Cannot add property `opacty` to texteffect. Did you mean `opacity`?",
        "stager_delay: Cannot add property `stager_delay` to texteffect. Did you mean `stagger_delay`?",
      ]);
    }
  });

  test("has the positions of the keyframes of a texteffect, and a wrong name inside one is reported", async () => {
    const keyframes = (key: string) => ann(`effect { keyframes { (from) { ${key} = 0 }; (50%) { rotate = 1 }; (to) { ${key} = 1 } } }`);
    await inBothModes(HELD + keyframes("opacity") + END, []);
    await inBothModes(HELD + keyframes("opacty") + END, [unknown("opacty", "opacity", "texteffect"), unknown("opacty", "opacity", "texteffect")]);
  });

  test("a wrong position or a setting beside a right position is reported, in a block, a table and the table given to `new`", async () => {
    const frm = (kind: string, meant?: string) => unknown("frm", meant, kind, "(frm)");
    const held = HELD + block("define animation.fade", "timing { duration = 1 }") + block("define door", "enter = animation.fade");
    const keyframes = "keyframes { (from) { opacity = 0 }; (frm) { opacity = 1 }; (to) { opacity = 1 } }";
    await inBothModes(held + ann(`effect { ${keyframes} }`) + block("define door.front", `enter { ${keyframes} }`) + END, [frm("texteffect", "(from)"), frm("animation")]);
    const setting = "keyframes { (from) { opacity = 0 }; opacity = 1 }";
    await inBothModes(held + ann(`effect { ${setting} }`) + block("define door.front", `enter { ${setting} }`) + END, [
      unknown("opacity", undefined, "texteffect"),
      unknown("opacity", undefined, "animation"),
    ]);
    const table = 'effect = { keyframes = { ["from"] = { opacity = 0 }, frm = { opacity = 1 } } }';
    const meant = "frm: Cannot add property `frm` to texteffect. Did you mean `from`?";
    const inTable = await reports(HELD + ann(table) + END);
    expect(inTable.map((report) => report.replace(/ To add it on purpose.*/, ""))).toEqual([meant]);
    await inBothModes(HELD + inScene(`& local made = new hero({ ${table} })`, "Got {made.effect}."), [meant]);
  });
});
