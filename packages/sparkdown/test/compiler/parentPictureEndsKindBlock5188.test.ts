import { describe, expect, test } from "vitest";
import "../../language/sparkdown.language-grammar.json";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { compiledStylesOf, declaredStylesOf, mergedStyles, shownStyleOrigins } from "../../src/compiler/context";
import type { File } from "../../src/compiler/types/programTypes";
import { fixedHost } from "../engineUnderTest";
import { reportText } from "../reportText";
import { vmBackendUnderTest } from "../vmUnderTest";

const uri = "file:///project/main.sd";

const lines = (...rows: string[]) => [...rows, ""].join("\n");

const PAPER: File = {
  uri: "file:///project/assets/paper.svg",
  type: "image",
  name: "paper",
  ext: "svg",
  src: "/file:/local/assets/paper.svg",
  data: '<svg xmlns="http://www.w3.org/2000/svg"><g data-name="sheet"/></svg>',
};

const STORED = lines("define image.framed {", '  src = "framed.png"', "}", "store strength = 0.5", 'store shade = "red"', 'store pic = "paper"', "store reference: any = image.framed", 'store sheet = { border = "thin" }');

const scriptOf = (styles: string) => STORED + styles + lines("scene start", "  Hello.", "end");

const fileOf = (text: string, version: number): File => ({ uri, type: "script", name: "main", ext: "sd", version, languageId: "sparkdown", text });

const readingsOf = (program: ReturnType<SparkdownCompiler["compile"]>["program"]) => {
  expect((program.diagnostics?.[uri] ?? []).map(reportText)).toEqual([]);
  const { vm } = vmBackendUnderTest.create(program.chunks!, fixedHost());
  const declared = declaredStylesOf(vm.defines());
  const compiled = compiledStylesOf(program);
  return {
    context: program.context?.["style"]?.["box"],
    merged: mergedStyles(compiled, declared ?? {})["box"],
    origins: shownStyleOrigins(compiled, declared).authored["box"],
  };
};

const read = (styles: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [fileOf(scriptOf(styles), 1), PAPER] });
  return readingsOf(compiler.compile({ textDocument: { uri } }).program);
};

const block = (head: string, row: string) => lines(`${head} {`, "  image {", `    ${row}`, "  }", "}");
const placed = (head: string, picture: string) => lines(`${head} {`, `  image = ${picture}`, "}");

const LITERAL = ['"paper"', "image.paper", '"linear-gradient(red, blue)"'];
const PICTURES = [...LITERAL, "pic", "reference"];
const EVERY = ["opacity = strength", "opacity = 0.5"];
const BORDER = 'border = "thin"';

const everyPicture = EVERY.flatMap((row) => PICTURES.map((picture) => ({ row, picture })));

describe("a parent's picture ends the block of every style for the styles below it (I-5188)", () => {
  test.each(everyPicture)("`$picture` under the style's own block, over `$row`", ({ row, picture }) => {
    const { context, merged, origins } = read(block("override style", row) + placed("define style.frame", picture) + block("define style.box as frame", BORDER));
    expect(merged.image).toEqual({ border: "thin" });
    expect(origins.image).toEqual({ border: "thin" });
    if (LITERAL.includes(picture)) expect(context.image).toEqual({ border: "thin" });
  });

  test.each(everyPicture)("`$picture` under an override's block that reads a variable, over `$row`", ({ row, picture }) => {
    const text = block("override style", row) + placed("define style.frame", picture) + lines("define style.box as frame {", '  padding = "1px"', "}") + block("override style.box", "color = shade");
    const { merged, origins } = read(text);
    expect(merged.image).toEqual({ color: "red" });
    expect(origins.image).toEqual({ color: "red" });
  });

  test.each(everyPicture)("`$picture` two parents up, over `$row`", ({ row, picture }) => {
    for (const [gap, held] of [['gap = "1px"', "1px"], ["gap = strength", 0.5]] as const) {
      const text = block("override style", row) + placed("define style.wall", picture) + block("define style.frame as wall", gap) + block("define style.box as frame", BORDER);
      const { merged, origins } = read(text);
      expect(merged.image, gap).toEqual({ gap: held, border: "thin" });
      expect(origins.image, gap).toEqual({ gap: held, border: "thin" });
    }
  });

  test.each(everyPicture)("`$picture` over a block of its own parent, over `$row`", ({ row, picture }) => {
    for (const gap of ['gap = "1px"', "gap = strength"]) {
      const text = block("override style", row) + block("define style.wall", gap) + placed("define style.frame as wall", picture) + block("define style.box as frame", BORDER);
      const { merged, origins } = read(text);
      expect(merged.image, gap).toEqual({ border: "thin" });
      expect(origins.image, gap).toEqual({ border: "thin" });
    }
  });

  test.each(everyPicture)("`$picture` under a table from a variable, over `$row`", ({ row, picture }) => {
    const { merged, origins } = read(block("override style", row) + placed("define style.frame", picture) + placed("define style.box as frame", "sheet"));
    expect(merged.image).toEqual({ border: "thin" });
    expect(origins.image).toEqual({ border: "thin" });
  });

  test.each(everyPicture)("`$picture` in a block in a block, over `$row`", ({ row, picture }) => {
    const labelled = (head: string, ...rows: string[]) => lines(`${head} {`, "  label {", ...rows.map((each) => `    ${each}`), "  }", "}");
    const text =
      labelled("override style", 'gap = "2px"', `image { ${row} }`) +
      labelled("define style.frame", `image = ${picture}`) +
      labelled("define style.box as frame", `image { ${BORDER} }`);
    const { merged } = read(text);
    expect(merged.label).toEqual({ gap: "2px", image: { border: "thin" } });
  });

  test.each(everyPicture)("`$picture` in a parent that is itself on the screen, over `$row`", ({ row, picture }) => {
    const shown = lines("layout hud {", "  frame { image }", "  box { image }", "}");
    const { merged, origins } = read(shown + block("override style", row) + placed("define style.frame", picture) + block("define style.box as frame", BORDER));
    expect(merged.image).toEqual({ border: "thin" });
    expect(origins.image).toEqual({ border: "thin" });
  });
});

describe("blocks still merge where no parent's picture stands between them (I-5188)", () => {
  test.each(EVERY)("a parent's block over `%s`", (row) => {
    const opacity = row === "opacity = 0.5" ? "0.5" : 0.5;
    const { merged } = read(block("override style", row) + block("define style.frame", 'gap = "1px"') + block("define style.box as frame", BORDER));
    expect(merged.image).toEqual({ opacity, gap: "1px", border: "thin" });
  });

  test.each(EVERY)("a parent without the property, under `%s`", (row) => {
    const opacity = row === "opacity = 0.5" ? "0.5" : 0.5;
    const { merged } = read(block("override style", row) + lines("define style.frame {", '  gap = "1px"', "}") + block("define style.box as frame", BORDER));
    expect(merged.image).toEqual({ opacity, border: "thin" });
  });

  test("an edit that turns the parent's picture into a block brings the block of every style back", () => {
    const compiler = new SparkdownCompiler();
    const withParent = (parent: string) => scriptOf(block("override style", "opacity = 0.5") + parent + block("define style.box as frame", BORDER));
    compiler.configure({ files: [fileOf(withParent(placed("define style.frame", '"paper"')), 1), PAPER] });
    expect(readingsOf(compiler.compile({ textDocument: { uri } }).program).merged.image).toEqual({ border: "thin" });
    compiler.updateFile({ file: fileOf(withParent(block("define style.frame", 'gap = "1px"')), 2) });
    const { context, merged } = readingsOf(compiler.compile({ textDocument: { uri } }).program);
    for (const box of [context, merged]) expect(box.image).toEqual({ opacity: "0.5", gap: "1px", border: "thin" });
  });
});
