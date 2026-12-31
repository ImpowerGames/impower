import { describe, expect, test } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { errorsOf, MAIN_URI, programCompiler } from "../program/programHarness";

const SCENE = "\nscene start\n  Hello.\nend\n";

const compile = (text: string): SparkProgram => {
  const { program } = programCompiler({ [MAIN_URI]: text + SCENE }, { seedBuiltinsIntoStory: true }).compile();
  expect(errorsOf(program)).toEqual([]);
  return program;
};

const fields = (style: Record<string, any> | undefined) => Object.fromEntries(Object.entries(style ?? {}).filter(([key]) => !key.startsWith("$")));

const BASE = `define style.box {
  gap = "1px"
  background_color = "blue"
  (> text) {
    color = "blue"
    opacity = 1
  }
}
`;

describe("a style written `as` another starts from its fields (I-4702)", () => {
  test("in the compiled styles and in the authored ones, with its own values above", () => {
    const program = compile(`${BASE}define style.preformatted as box {
  text_color = "red"
  (> text) {
    color = "green"
  }
}
`);
    const expected = { gap: "1px", background_color: "blue", text_color: "red", "> text": { color: "green", opacity: "1" } };
    expect(fields(program.context!["style"]!["preformatted"])).toEqual(expected);
    expect(fields(program.styleOrigins!.authored["preformatted"])).toEqual(expected);
    expect(program.context!["style"]!["preformatted"].$extends).toBe("box");
    expect(fields(program.styleOrigins!.authored["box"])).toEqual({ gap: "1px", background_color: "blue", "> text": { color: "blue", opacity: "1" } });
  });

  test("a property spelled in another way takes the place of the parent's", () => {
    const { authored } = compile(`${BASE}define style.preformatted as box {\n  ['background-color'] = "red"\n}\n`).styleOrigins!;
    expect(fields(authored["preformatted"])).toEqual({ gap: "1px", "background-color": "red", "> text": { color: "blue", opacity: "1" } });
  });

  test("through several styles, written in any order", () => {
    const { authored } = compile(`define style.preformatted as span {\n  opacity = 3\n}\ndefine style.span as box {\n  gap = "2px"\n}\n${BASE}`).styleOrigins!;
    expect(fields(authored["preformatted"])).toMatchObject({ gap: "2px", background_color: "blue", opacity: "3" });
  });

  test("an `override` of the parent reaches it, and a `replace` leaves only what the replacement writes", () => {
    const child = 'define style.preformatted as box {\n  text_color = "red"\n}\n';
    const amended = (block: string) => fields(compile(`${BASE}${child}${block}`).styleOrigins!.authored["preformatted"]);
    expect(amended('override style.box {\n  gap = "9px"\n}\n')).toMatchObject({ gap: "9px", background_color: "blue", text_color: "red" });
    expect(amended("replace style.box {\n  opacity = 1\n}\n")).toEqual({ opacity: "1", text_color: "red" });
    expect(amended("replace style.preformatted {\n  opacity = 1\n}\n")).toMatchObject({ gap: "1px", opacity: "1" });
  });

  test("a built-in parent gives its look as a built-in one, below everything an author sets", () => {
    const { builtin: plain } = compile("").styleOrigins!;
    const { context, styleOrigins } = compile('define style.box as button {\n  text_color = "red"\n}\noverride style.button {\n  gap = "7px"\n}\n');
    expect(fields(styleOrigins!.builtin["box"])).toEqual(fields(plain["button"]));
    expect(styleOrigins!.builtin["button"]).toEqual(plain["button"]);
    expect(fields(styleOrigins!.authored["box"])).toEqual({ gap: "7px", text_color: "red" });
    expect(fields(context!["style"]!["box"])).toEqual({ ...fields(plain["button"]), gap: "7px", text_color: "red" });
  });

  test("a value that the style empties is not taken from the parent", () => {
    const { builtin, authored } = compile('define style.box as button {\n  text_weight = ""\n}\n').styleOrigins!;
    expect(builtin["button"]).toHaveProperty("text_weight");
    expect(builtin["box"]).not.toHaveProperty("text_weight");
    expect(authored["box"]["text_weight"]).toBe("");
  });

  test("a picture that the story gives a parent's block does not mark a style that gives the block a table", () => {
    const parent = 'store picture = "card"\nstore mine = { opacity = 1 }\ndefine style.look {\n  (@hovered) {\n    image = picture\n  }\n}\n';
    const later = 'override style.box {\n  (@hovered) {\n    gap = "1px"\n  }\n}\n';
    expect(compile(`${parent}define style.box as look {\n}\n${later}`).styleImages).toEqual({ box: {} });
    expect(compile(`${parent}define style.box as look {\n  (@hovered) = mine\n}\n${later}`).styleImages).toBeUndefined();
  });

  test("a list of pictures that holds one from the story marks a style written `as` it the same way", () => {
    const list = 'store picture = "card"\ndefine style.look {\n  image = { picture, "card" }\n}\n';
    const own = compile(list.replace("style.look", "style.box")).styleImages;
    expect(own).toHaveProperty("box");
    expect(compile(`${list}define style.box as look {\n}\n`).styleImages).toEqual(own);
    expect(compile(`${list}define style.middle as look {\n}\ndefine style.box as middle {\n}\n`).styleImages).toEqual(own);
    const none = 'image = "none"\n}\n';
    expect(compile(`${list}define style.box as look {\n  ${none}`).styleImages).toEqual(compile(`define style.box {\n  ${none}`).styleImages);
  });

  test("two styles written `as` each other keep their own fields", () => {
    const { program } = programCompiler(
      { [MAIN_URI]: `define style.box as span {\n  gap = "1px"\n}\ndefine style.span as box {\n  opacity = 1\n}\n${SCENE}` },
      { seedBuiltinsIntoStory: true },
    ).compile();
    expect(fields(program.styleOrigins!.authored["box"])).toMatchObject({ gap: "1px" });
    expect(fields(program.styleOrigins!.authored["span"])).toMatchObject({ opacity: "1" });
  });
});
