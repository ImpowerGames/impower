import { describe, expect, test, vi } from "vitest";
import { DiagnosticSeverity, type SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import { messageText } from "../reportText";
import { compileTyped } from "./compiledTypes";
import { inScene, livingSession, STRICT, withoutUnused, written } from "./typeReports";
import { compilerOf, lines, MAIN, OTHER } from "./undeclaredPropertyReports";

vi.setConfig({ testTimeout: 60000 });

const MODES = [
  ["the default mode", ""],
  ["strict", STRICT],
] as const;

const HELD = lines("store held = 5", 'store held_text = "x"', 'const FIXED = "x"', "function give(): any", "  return 5", "end");

const found = async (text: string): Promise<SparkDiagnostic[]> => {
  const { program } = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
  return withoutUnused(program.diagnostics?.[MAIN]);
};

const toldIn = async (text: string) =>
  (await found(text)).map((diagnostic) => ({ at: written(text, diagnostic), code: diagnostic.code, severity: diagnostic.severity, message: messageText(diagnostic.message) }));

const placesIn = async (text: string) => (await toldIn(text)).map(({ at, code, severity }) => (severity === DiagnosticSeverity.Error ? `error ${code}: ${at}` : `warning: ${at}`));

const made = (table: string, kind: string, mode = "") => mode + HELD + inScene(`& local _made = new ${kind}(${table})`, "Made.");

const POSES = ["  keyframes {", '    (from) { eyes { state = "open" } }', '    (to) { eyes { state = "closed" } }', "  }"];

const SPEECH = '  timing { trigger = "speech" }';

const defined = (kind: string, value: string, mode: string) => {
  const property = value.split(" ")[0]!;
  const others = kind === "morph" ? ['  blend = "cut"', ...(property === "keyframes" ? [] : POSES), ...(property === "timing" ? [] : [SPEECH])].filter((line) => !line.startsWith(`  ${property} `)) : [];
  return mode + lines(`define ${kind}.mine {`, ...others, `  ${value}`, "}") + inScene("Made.");
};

const poses = (second: string) => `{ { offset = 0, eyes = { state = "open" } }, { offset = 1, ${second} } }`;

const paint = (more: string) => `paints = { { targets = { "lid" }, state = "eyes.closed", ${more} } }`;

const SAME: readonly [kind: string, value: string, at: string][] = [
  ["morph", 'default = "true"', '"true"'],
  ["morph", "default = 1", "1"],
  ["morph", 'depth = "x"', '"x"'],
  ["morph", 'depth = ("x")', '"x"'],
  ["morph", "depth = 5", "5"],
  ["morph", 'layers = { lid = { depth = "x" } }', '"x"'],
  ["morph", 'spread = "x"', '"x"'],
  ["morph", 'method = "nope"', '"nope"'],
  ["morph", 'blend = "nope"', '"nope"'],
  ["morph", 'fallback = "nope"', '"nope"'],
  ["morph", 'layers = { lid = { spread = "x" } }', '"x"'],
  ["morph", 'layers = { lid = { partner = "" } }', "partner"],
  ["morph", "layers = 5", "5"],
  ["morph", "layers = { lid = 5 }", "lid = 5"],
  ["morph", "timing = 5", "5"],
  ["morph", 'timing = { trigger = "nope" }', '"nope"'],
  ["morph", 'timing = { duration = "x" }', '"x"'],
  ["morph", "timing = { duration = -1 }", "-1"],
  ["morph", 'timing = { easing = "nope" }', '"nope"'],
  ["morph", "timing = { iterations = -1 }", "-1"],
  ["morph", "timing = { frame_rate = 0 }", "0"],
  ["morph", 'replay = { chance = "x" }', '"x"'],
  ["morph", 'replay = { { chance = "x" } }', '"x"'],
  ["morph", 'when = "x"', '"x"'],
  ["morph", 'unless = { "x" }', '"x"'],
  ["morph", "rest = 5", "5"],
  ["morph", "rest = { eyes = 5 }", "eyes = 5"],
  ["morph", paint('fill = "nope"'), '"nope"'],
  ["morph", paint("opacity = 5"), "5"],
  ["morph", 'clips = { { between = { "a", "b" }, targets = { "c" }, spread = "x" } }', '"x"'],
  ["morph", `keyframes = ${poses('eyes = { state = "closed", translate = 5 }')}`, "5"],
  ["morph", `keyframes = ${poses('eyes = { state = "nose.closed" }')}`, '"nose.closed"'],
  ["style", 'opacity = "x"', '"x"'],
  ["style", "width = true", "true"],
  ["style", 'overflow = "nope"', '"nope"'],
  ["style", "overflow = 5", "5"],
  ["style", "text_size = true", "true"],
  ["style", "opacity = {}", "{}"],
  ["style", "opacity = color.black", "color.black"],
];

const RIGHT: readonly [kind: string, table: string][] = [
  ["morph", "{ default = false }"],
  ["morph", "{ default = true }"],
  ["morph", '{ default = true, timing = { trigger = "speech" } }'],
  ["morph", '{ depth = "rest" }'],
  ["morph", '{ depth = "eyes.closed" }'],
  ["morph", '{ depth = "eyes.closed", keyframes = {} }'],
  ["morph", `{ depth = "eyes.closed", keyframes = ${poses('eyes = { state = "closed" }')} }`],
  ["morph", `{ depth = "eyes.other", keyframes = ${poses("eyes = { state = held_text }")} }`],
  ["morph", '{ depth = "eyes.other", keyframes = { [held] = { eyes = { state = "open" } } } }'],
  ["morph", "{ default = held, depth = held_text, spread = give() }"],
  ["morph", "{ depth = FIXED, when = FIXED, layers = { lid = { depth = FIXED } } }"],
  ["morph", '{ depth = held_text .. "y", spread = if held == 5 then "1px" else "2px" }'],
  ["morph", "{ default = nil, depth = nil, spread = nil, timing = { easing = nil } }"],
  ["morph", '{ [held_text] = "x" }'],
  ["morph", "{ layers = {}, clips = {}, paints = {}, rest = {}, timing = {}, keyframes = {} }"],
  ["morph", "{ layers = { lid = {} }, rest = { eyes = {} }, keyframes = { { eyes = {} }, {} } }"],
  ["morph", '{ replay = { from = "0%" }, timing = { iteration_delay_min = 1 } }'],
  ["morph", "{}"],
  ["style", "{ opacity = 0.5, width = 5, overflow = true, text_color = color.black }"],
  ["style", '{ opacity = "0.5", width = "10px", display = "nope" }'],
  ["style", "{ opacity = held_text, width = held, overflow = give(), visible = FIXED }"],
  ["style", "{ opacity = nil, width = nil }"],
  ["style", "{ opacity = 1 + 1, overflow = not held, width = `{held}px` }"],
  ["style", "{ [held_text] = true }"],
  ["style", '{ ["& >> *"] = { opacity = 1 } }'],
  ["style", "{ mine = true, bogus_name = 1 }"],
  ["style", "{ 5, { opacity = 1 } }"],
  ["style", "{}"],
];

describe.each(MODES)("the values in the table given to new, in %s (I-4888)", (_, mode) => {
  test.each(SAME)("%s: %s is refused as in a define", async (kind, value, at) => {
    const inTable = await toldIn(made(`{ ${value} }`, kind, mode));
    expect(inTable).toMatchObject([{ at, severity: DiagnosticSeverity.Error }]);
    const inDefine = (await toldIn(defined(kind, value, mode))).map(({ code, severity, message }) => ({ code, severity, message }));
    const { code, severity, message } = inTable[0]!;
    expect(inDefine).toContainEqual({ code, severity, message });
  });

  test.each(RIGHT)("%s: %s is right or not known", async (kind, table) => {
    expect(await toldIn(made(table, kind, mode))).toEqual([]);
  });
});

test.each([
  ["a mistake in the shape of a list", "{ paints = 5, clips = 5 }", ["error morph: paints", "error morph: clips"]],
  ["a list where text belongs", '{ depth = { "x" } }', ['error morph: depth = { "x" }']],
  ["a name the kind does not have", "{ bogus_name = 1 }", ["warning: bogus_name"]],
  ["a name of another block", '{ trigger = "nope" }', ["warning: trigger"]],
  ["a value only the type is wrong of", '{ timing = { duration = "0.5" } }', ['warning: "0.5"']],
  ["two mistakes", '{ default = "true", timing = { sync = 5 } }', ['error morph: "true"', "error morph: 5"]],
  ["a default beside another trigger", '{ default = true, timing = { trigger = "appear" } }', ["error morph: default"]],
  [
    "poses written with their positions",
    '{ keyframes = { from = { eyes = { state = "open" } }, to = { eyes = { state = "closed" } } }, depth = "eyes.nope", rest = { mouth = { state = "shut" } } }',
    ['error morph: "eyes.nope"', "error morph: mouth"],
  ],
])("one mistake has one message: %s", async (_, table, expected) => {
  expect((await placesIn(made(table, "morph"))).sort()).toEqual([...expected].sort());
});

test("a value in a style's block is let through, as in a define", async () => {
  expect(await toldIn(lines("define style.mine {", "  (& >> *) {", '    opacity = "x"', "  }", "}") + inScene("Made."))).toEqual([]);
  expect(await toldIn(made('{ ["& >> *"] = { opacity = "x" }, inner = { deeper = { opacity = "x" } } }', "style"))).toEqual([]);
});

test.each([
  ["a scene", inScene('& local _made = new morph({ depth = "x" })', "Made.")],
  ["without parentheses", inScene('& local _made = new morph { depth = "x" }', "Made.")],
  ["a definition of the kind", lines("define morph.mine {", '  blend = "cut"', ...POSES, "}") + inScene('& local _made = new morph.mine { depth = "x" }', "Made.")],
  ["a local that holds the kind", inScene("& local kind = morph", '& local _made = new kind { depth = "x" }', "Made.")],
  ["a function", lines("function _make()", '  return new morph { depth = "x" }', "end") + inScene("Made.")],
  ["a store's starting value", lines('store _made = new morph { depth = "x" }') + inScene("Made.")],
  ["a story line", inScene('Made {(new morph { depth = "x" }).depth}.')],
  ["a definition's function", lines("define hero {", "  forge = function()", '    return new morph { depth = "x" }', "  end", "}") + inScene("Made.")],
  ["a table over several lines", inScene("& local _made = new morph {", '    blend = "cut",', '    depth = "x",', "  }", "Made.")],
])("in %s", async (_, text) => {
  expect(await placesIn(text)).toEqual(['error morph: "x"']);
});

test("a local that nothing assigns counts as its value", async () => {
  expect(await placesIn(inScene('& local s = "x\\"y"', "& local _made = new morph { depth = s }", "& local _other = new style { opacity = s }", "Made."))).toEqual(["error morph: s", "error property-type: s"]);
  expect(await placesIn(inScene('& local s = "x"', '& s = "rest"', "& local _made = new morph { depth = s }", "Made."))).toEqual([]);
});

test("a constant is let through in a scene and in a function", async () => {
  const uses = ["new morph { depth = FIXED, layers = { lid = { spread = FIXED } } }", "new style { opacity = FIXED }"];
  for (const use of uses) {
    expect(await placesIn(HELD + inScene(`& local _made = ${use}`, "Made."))).toEqual([]);
    expect(await placesIn(HELD + lines("function _make()", `  return ${use}`, "end") + inScene("Made."))).toEqual([]);
  }
});

test("a theme's table has the reports of a theme's define", async () => {
  const inDefine = (kinds: string, value: string) => toldIn(kinds + lines("define theme.mine {", `  ${value}`, "}") + inScene("Made."));
  const own = lines("override theme {", "  declare spacing = 5", "}");
  for (const value of ['font_size = "big"', "background_color = 123"]) {
    expect(await inDefine("", value)).toEqual([]);
    expect(await toldIn(made(`{ ${value} }`, "theme"))).toEqual([]);
  }
  const refused = await inDefine(own, 'spacing = "x"');
  expect(refused).toMatchObject([{ at: '"x"', severity: DiagnosticSeverity.Error }]);
  expect(await toldIn(own + made('{ spacing = "x" }', "theme"))).toEqual(refused);
});

test("nothing for a table with a name, a kind of the author's own, and a file without type checks", async () => {
  expect(await placesIn(inScene('& local given = { depth = "x" }', "& local _made = new morph(given)", "& local _other = new style(given)", "Made."))).toEqual([]);
  expect(await placesIn(lines("define item {", '  depth = "x"', "  opacity = 1", "}") + inScene('& local _made = new item { depth = "y", opacity = 2 }', "Made."))).toEqual([]);
  expect(await placesIn(lines("---", "typecheck: nocheck", "---") + inScene('& local _made = new morph { depth = "x" }', "Made."))).toEqual([]);
});

test("an edit renews the report, and a file that did not change is not checked again", async () => {
  const session = livingSession({
    [MAIN]: inScene('& local _made = new morph { depth = "x" }', '& local _other = new style { opacity = "x" }', "Made."),
    [OTHER]: lines("function _other(n: number)", "  return n + 1", "end"),
  });
  expect((await session.step()).found).toHaveLength(2);
  session.edit(MAIN, 'depth = "x"', 'depth = "rest"');
  expect(await session.step()).toMatchObject({ found: [expect.stringContaining('"x"')], checked: 1 });
  session.edit(MAIN, 'opacity = "x"', "opacity = 1");
  expect((await session.step()).found).toEqual([]);
  session.edit(MAIN, "opacity = 1", "width = true");
  expect((await session.step()).found).toHaveLength(1);
  session.edit(MAIN, 'depth = "rest"', 'depth = "y"');
  expect((await session.step()).found).toHaveLength(2);
  session.edit(OTHER, "n + 1", "n + 2");
  expect(await session.step()).toMatchObject({ found: [expect.any(String), expect.any(String)], checked: 1 });
});
