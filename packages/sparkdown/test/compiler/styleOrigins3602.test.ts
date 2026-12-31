import { describe, expect, test } from "vitest";
import type { SparkProgram, StyleOrigins } from "../../src/compiler/types/programTypes";
import { errorsOf, MAIN_URI, programCompiler } from "../program/programHarness";

const scene = (line: string) => `
scene start
  ${line}
  fin
end
`;

const compile = (main: string, other?: string): SparkProgram =>
  programCompiler(
    { [MAIN_URI]: main + scene("Hello."), ...(other === undefined ? {} : { "inmemory:///other.sd": other }) },
    { seedBuiltinsIntoStory: true },
  ).compile().program;

function originsOf(program: SparkProgram): StyleOrigins {
  expect(errorsOf(program)).toEqual([]);
  return program.styleOrigins!;
}

const redefinitions = (program: SparkProgram) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map(({ code }) => String(code))
    .filter((code) => /redefin/.test(code));

const fields = ({ $type: _type, $name: _name, ...rest }: Record<string, any>) => rest;

const plain = originsOf(compile("")).builtin;

describe("the built-in and authored styles of a program (#3602)", () => {
  test("a script with no styles has only built-in ones, the same as its merged styles", () => {
    const program = compile("");
    const { builtin, authored } = originsOf(program);
    expect(authored).toEqual({});
    expect(builtin).toEqual(program.styles);
  });

  test.each(["define", "override"])("`%s` leaves the built-in style whole and keeps the author's fields apart", (keyword) => {
    const program = compile(`${keyword} style.button {\n  background_color = "red"\n  (@hovered) {\n    opacity = 1\n  }\n}\n`);
    expect(redefinitions(program)).toEqual(keyword === "define" ? ["redefined-builtin"] : []);
    const { builtin, authored } = originsOf(program);
    expect(Object.keys(authored)).toEqual(["button"]);
    expect(fields(authored["button"])).toEqual({ background_color: "red", "@hovered": { opacity: "1" } });
    expect(builtin).toEqual(plain);
  });

  test("`replace` leaves the name out of the built-in styles and every other name in", () => {
    const { builtin, authored } = originsOf(compile(`replace style.button {\n  background_color = "red"\n}\n`));
    const { button: _button, ...others } = plain;
    expect(builtin).toEqual(others);
    expect(fields(authored["button"])).toEqual({ background_color: "red" });
  });

  test("a value an author empties is gone from the built-in style, at any depth", () => {
    const { builtin } = originsOf(compile(`override style.dialogue {\n  (>> speakerinfo) {\n    gap = ""\n    (@screen_size(sm)) {\n      font_size = ""\n    }\n  }\n}\n`));
    const { gap: _gap, ...rest } = plain["dialogue"][">> speakerinfo"];
    expect(builtin["dialogue"]).toEqual({ ...plain["dialogue"], ">> speakerinfo": { ...rest, "@screen_size(sm)": {} } });
  });

  test("styles from two files and an override of a new style are joined in the order they are merged", () => {
    const program = compile(
      `define style.pill {\n  color = "red"\n}\noverride style.button {\n  color = "red"\n}\noverride style.pill {\n  opacity = 1\n}\n`,
      `override style.button {\n  opacity = 1\n}\n`,
    );
    const { authored } = originsOf(program);
    expect(Object.keys(authored)).toEqual(Object.keys(program.styles!).filter((name) => ["button", "pill"].includes(name)));
    expect(fields(authored["pill"])).toEqual({ color: "red", opacity: "1" });
    expect(authored["button"]).toMatchObject({ color: "red", opacity: "1" });
  });

  test("one compiler taken through edits gives the same as a new one after each", () => {
    const red = `override style.button {\n  background_color = "red"\n}\n`;
    const emptied = `override style.dialogue {\n  (>> speakerinfo) {\n    gap = ""\n  }\n}\n`;
    const texts = [
      red,
      `${red}define character.zed {\n  name = "Zed"\n}\n`,
      red.replace("red", "blue"),
      `override style.button {\n  (@hovered) {\n    opacity = 1\n  }\n}\n`,
      `replace style.button {\n  color = "red"\n}\n`,
      emptied,
      emptied + red,
      red,
      "",
    ];
    let written = scene("Hello.");
    const story = programCompiler({ [MAIN_URI]: written }, { seedBuiltinsIntoStory: true });
    story.compile();
    texts.forEach((text, i) => {
      const lines = written.split("\n");
      const end = { line: lines.length - 1, character: lines.at(-1)!.length };
      written = text + scene("Hello.");
      story.compiler.updateDocument({
        textDocument: { uri: MAIN_URI, version: i + 2 },
        contentChanges: [{ range: { start: { line: 0, character: 0 }, end }, text: written }],
      });
      expect(originsOf(story.compile().program), text).toEqual(originsOf(compile(text)));
    });
  });
});
