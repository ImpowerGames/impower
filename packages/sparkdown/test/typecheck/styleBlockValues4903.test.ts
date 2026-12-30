import { describe, expect, test, vi } from "vitest";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import { reportText } from "../reportText";
import { compileTyped } from "./compiledTypes";
import { inScene, livingSession, SCENE, STRICT, withoutUnused, written } from "./typeReports";
import { compilerOf, lines, MAIN, OTHER } from "./undeclaredPropertyReports";

vi.setConfig({ testTimeout: 60000 });

const reported = async (text: string, files: Record<string, string> = {}) => {
  const { program } = await compileTyped(compilerOf({ [MAIN]: text, ...files }), MAIN);
  return withoutUnused(program.diagnostics?.[MAIN]).map((diagnostic) => ({ at: written(text, diagnostic), code: diagnostic.code, severity: diagnostic.severity, text: reportText(diagnostic) }));
};

const placesIn = async (text: string, files: Record<string, string> = {}) =>
  (await reported(text, files)).map(({ at, code, severity }) => `${severity === DiagnosticSeverity.Error ? "error" : "other"} ${code}: ${at}`);

const refused = (...values: string[]) => values.map((value) => `error property-type: ${value}`);

const style = (...body: string[]) => lines("define style.mine {", ...body.map((line) => `  ${line}`), "}") + SCENE;

const block = (...body: string[]) => style("(& >> *) {", ...body.map((line) => `  ${line}`), "}");

const MODES = [
  ["the default mode", ""],
  ["strict", STRICT],
] as const;

const WRONG: readonly [value: string, at: string][] = [
  ['opacity = "x"', '"x"'],
  ["opacity = 'x'", "'x'"],
  ['opacity = ("x")', '"x"'],
  ["opacity = {}", "{}"],
  ["opacity = color.black", "color.black"],
  ["opacity = true", "true"],
  ["width = true", "true"],
  ["text_size = true", "true"],
  ["overflow = {}", "{}"],
  ["overflow = 5", "5"],
  ["overflow_y = -5", "-5"],
  ["text_align = 5", "5"],
  ["scale = {}", "{}"],
  ["overflow_x = color.black", "color.black"],
  ['visible = "nope"', '"nope"'],
  ['["opacity"] = "x"', '"x"'],
  ["opacity = held_text", "held_text"],
];

const HELD = lines("store held = 5", 'store held_text = "x"', "store shown = true");

const RIGHT = [
  "opacity = 0.5",
  "opacity = -1",
  'opacity = "0.5"',
  'opacity = "50%"',
  'opacity = "inherit"',
  'opacity = "var(--faded)"',
  'z = "calc(1 + 2)"',
  "opacity = held",
  "visible = shown",
  'visible = "unset"',
  "order = math.huge",
  'width = "10px"',
  "width = 10",
  "text_color = color.black",
  'text_color = "red"',
  "scale = 2",
  "text_weight = 400",
  'text_weight = "400"',
  "shadow = shadow.sm",
  'scale = "-1 1"',
  "mine = true",
  ...["overflow", "overflow_x", "overflow_y"].flatMap((name) => ["true", "false", '"visible"', '"hidden"', '"clip"', '"scroll"', '"auto"'].map((value) => `${name} = ${value}`)),
];

describe.each(MODES)("the values in the blocks of a style, in %s (I-4903)", (_, mode) => {
  test.each(WRONG)("%s has the report it has at the top level", async (value, at) => {
    const inBlock = await reported(mode + HELD + block(value));
    expect(inBlock).toMatchObject([{ at, code: "property-type", severity: DiagnosticSeverity.Error }]);
    expect(inBlock).toEqual(await reported(mode + HELD + style(value)));
  });

  test("a right value has no report, in a block, at the top level and in what new is given", async () => {
    expect(await placesIn(mode + HELD + block(...RIGHT))).toEqual([]);
    for (const value of RIGHT) {
      const [key, given] = value.split(" = ");
      const text = mode + HELD + style(value) + lines("function _made()", `  return new style { ["& >> *"] = { ${key} = ${given} } }`, "end");
      expect(await placesIn(text), value).toEqual([]);
    }
  });
});

test.each([
  ["a block in a block", style("(& >> .row) {", "  (@hovered) {", '    opacity = "x"', "  }", "}"), 1],
  ["several selectors", style("(@hovered, @focused) {", '  opacity = "x"', "}"), 1],
  ["a relative selector", style("(& >> :where(#on) + .b) {", '  opacity = "x"', "}"), 1],
  ["a block with a plain key", style("hovered {", '  opacity = "x"', "}"), 1],
  ["a block with a quoted key", style('["& >> *"] {', '  opacity = "x"', "}"), 1],
  ["a table", style('hovered = { opacity = "x" }'), 1],
  ["a table with a quoted key", style('["& >> *"] = { opacity = "x" }'), 1],
  ["a table with a selector in parentheses", style("(& >> *) = {", '  opacity = "x"', "}"), 1],
  ["a table in a table", style('a = { b = { ["opacity"] = "x" } }'), 1],
  ["a property written twice", block('opacity = "x"', 'opacity = "x"'), 2],
  ["a selector written twice", style("(& >> *) {", '  opacity = "x"', "}", "(& >> *) {", '  opacity = "x"', "}"), 2],
  ["both levels", style('opacity = "x"', "(& >> *) {", '  opacity = "x"', "}"), 2],
  ["an override", lines("override style.main {", "  (& >> *) {", '    opacity = "x"', "  }", "}") + SCENE, 1],
  ["a replace", lines("replace style.main {", "  (& >> *) {", '    opacity = "x"', "  }", "}") + SCENE, 1],
])("%s is refused at the value", async (_, text, count) => {
  expect(await placesIn(text)).toEqual(refused(...Array.from({ length: count }, () => '"x"')));
});

test("a wrong value beside a right one of the same property is told alone", async () => {
  expect(await placesIn(style("opacity = 1", "(& >> .a) {", '  opacity = "x"', "}", "(& >> .b) {", "  opacity = 0", '  order = "y"', "}"))).toEqual(refused('"x"', '"y"'));
});

test("a table given to new is refused at every level", async () => {
  const text = inScene('& local _made = new style { ["& >> *"] = { opacity = "x", deeper = { visible = "y" } }, width = true }', "Made.");
  expect((await placesIn(text)).sort()).toEqual(refused('"x"', '"y"', "true").sort());
});

test("a value that a definition refuses for another reason has that report alone", async () => {
  expect((await placesIn(block("opacity = 1 + 1", "z = nil"))).filter((place) => place.includes("property-type"))).toEqual([]);
});

test("a default of the whole kind does not decide what a style takes", async () => {
  const defaults = lines("override style {", '  text_color = "red"', '  outline_color = "red"', "}");
  const body = ["text_color = color.black", "outline_color = color.black"];
  expect(await placesIn(defaults + style(...body, "(& >> *) {", ...body, "}"))).toEqual([]);
});

test("a block of a theme holds names of its own", async () => {
  const own = lines("override theme {", "  declare spacing = 5", "}");
  expect(await placesIn(own + lines("define theme.mine {", "  wide {", '    spacing = "x"', "  }", "}") + SCENE)).toEqual([]);
});

test("a store of another file is read for its value", async () => {
  expect(await placesIn(block("opacity = far"), { [OTHER]: lines('store far = "x"') })).toEqual(refused("far"));
});

test("an edit in a block renews its reports", async () => {
  const session = livingSession({ [MAIN]: HELD + style("(& >> .a) {", '  opacity = "x"', "}", "(& >> .b) {", "  (@hovered) {", "    order = held", "  }", "}", 'c = { z = "y" }') });
  expect((await session.step()).found).toHaveLength(2);
  session.edit(MAIN, 'opacity = "x"', "opacity = 1");
  expect((await session.step()).found).toHaveLength(1);
  session.edit(MAIN, "held = 5", 'held = "word"');
  expect((await session.step()).found).toHaveLength(2);
  session.edit(MAIN, "(@hovered) {", "(@focused) {");
  expect((await session.step()).found).toHaveLength(2);
  session.edit(MAIN, "order = held", "width = held");
  expect((await session.step()).found).toHaveLength(1);
  session.edit(MAIN, 'z = "y"', "z = 1");
  expect((await session.step()).found).toEqual([]);
  session.edit(MAIN, "style.mine", "theme.mine");
  expect((await session.step()).found).toEqual([]);
  session.edit(MAIN, "z = 1", 'z = "y"');
  expect((await session.step()).found).toEqual([]);
  session.edit(MAIN, "theme.mine", "style.mine");
  expect((await session.step()).found).toHaveLength(1);
});
