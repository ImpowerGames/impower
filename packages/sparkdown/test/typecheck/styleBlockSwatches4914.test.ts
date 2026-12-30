import { expect, test, vi } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { compileTyped } from "./compiledTypes";
import { SCENE, withoutUnused, written } from "./typeReports";
import { compilerOf, edit, lines, MAIN, textOf } from "./undeclaredPropertyReports";

vi.setConfig({ testTimeout: 60000 });

const swatches = (program: SparkProgram, text: string) =>
  (program.colorAnnotations?.[MAIN] ?? []).map(({ start, end }) => `${start.line}: ${text.split("\n")[start.line]!.slice(start.character, end.character)}`);

const compiled = async (text: string) => (await compileTyped(compilerOf({ [MAIN]: text }), MAIN)).program;

const swatchesIn = async (text: string) => swatches(await compiled(text), text);

const style = (...body: string[]) => lines("define style.mine {", ...body, "}") + SCENE;

test.each([
  ["the top level", style("text_color = color.black"), ["1: color.black"]],
  ["a block", style("(& >> *) {", "text_color = color.black", "}"), ["2: color.black"]],
  ["a block in a block", style("(& >> .row) {", "(@hovered) {", "text_color = color.black", "}", "}"), ["3: color.black"]],
  ["a block with a plain key", style("hovered {", "text_color = color.black", "}"), ["2: color.black"]],
  ["a table", style("hovered = { text_color = color.black }"), ["1: color.black"]],
  ["lines that end in a comment or a separator", style("text_color = color.black -- ink", "background_color = color.white,", "(& >> *) {", "text_color = color.black --[[ink]]", "background_color = color.white;", "}"), ["1: color.black", "2: color.white", "4: color.black", "5: color.white"]],
  ["a table with a quoted key", style('["& >> *"] = { ["text_color"] = color.black }'), ["1: color.black"]],
  ["both levels", style("text_color = color.black", "(& >> *) {", "text_color = color.white", "}"), ["1: color.black", "3: color.white"]],
  ["an override", lines("override style.main {", "text_color = color.black", "(& >> *) {", "text_color = color.white", "}", "}") + SCENE, ["1: color.black", "3: color.white"]],
  ["a replace", lines("replace style.main {", "(& >> *) {", "text_color = color.black", "}", "}") + SCENE, ["2: color.black"]],
])("a named colour in %s of a style gets one swatch (I-4914)", async (_, text, expected) => {
  expect(await swatchesIn(text)).toEqual(expected);
});

test("a property that takes no colour gets no swatch, and its wrong value is told once", async () => {
  const text = style("opacity = color.black", "(& >> *) {", "opacity = color.black", "mine = color.black", "}");
  const program = await compiled(text);
  expect(swatches(program, text)).toEqual([]);
  expect(withoutUnused(program.diagnostics?.[MAIN]).map((diagnostic) => `${diagnostic.range.start.line}: ${diagnostic.code}: ${written(text, diagnostic)}`)).toEqual([
    "1: property-type: color.black",
    "3: property-type: color.black",
  ]);
});

test("an edit in a block renews its swatches", async () => {
  const compiler = compilerOf({ [MAIN]: style("(& >> .a) {", "text_color = color.black", "}", "(& >> .b) {", "(@hovered) {", "opacity = 1", "}", "}") });
  const step = async () => swatches((await compileTyped(compiler, MAIN)).program, textOf(compiler, MAIN));
  expect(await step()).toEqual(["2: color.black"]);
  edit(compiler, MAIN, "opacity = 1", "text_color = color.white");
  expect(await step()).toEqual(["2: color.black", "6: color.white"]);
  edit(compiler, MAIN, "text_color = color.black", "opacity = 1");
  expect(await step()).toEqual(["6: color.white"]);
});
