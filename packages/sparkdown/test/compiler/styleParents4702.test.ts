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

const BASE = `define style.mybase {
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
    const program = compile(`${BASE}define style.mycard as mybase {
  text_color = "red"
  (> text) {
    color = "green"
  }
}
`);
    const expected = { gap: "1px", background_color: "blue", text_color: "red", "> text": { color: "green", opacity: "1" } };
    expect(fields(program.context!["style"]!["mycard"])).toEqual(expected);
    expect(fields(program.styleOrigins!.authored["mycard"])).toEqual(expected);
    expect(program.context!["style"]!["mycard"].$extends).toBe("mybase");
    expect(fields(program.styleOrigins!.authored["mybase"])).toEqual({ gap: "1px", background_color: "blue", "> text": { color: "blue", opacity: "1" } });
  });

  test("a property spelled in another way takes the place of the parent's", () => {
    const { authored } = compile(`${BASE}define style.mycard as mybase {\n  ['background-color'] = "red"\n}\n`).styleOrigins!;
    expect(fields(authored["mycard"])).toEqual({ gap: "1px", "background-color": "red", "> text": { color: "blue", opacity: "1" } });
  });

  test("through several styles, written in any order", () => {
    const { authored } = compile(`define style.third as second {\n  opacity = 3\n}\ndefine style.second as mybase {\n  gap = "2px"\n}\n${BASE}`).styleOrigins!;
    expect(fields(authored["third"])).toMatchObject({ gap: "2px", background_color: "blue", opacity: "3" });
  });

  test("an `override` of the parent reaches it, and a `replace` leaves only what the replacement writes", () => {
    const child = 'define style.mycard as mybase {\n  text_color = "red"\n}\n';
    const amended = (block: string) => fields(compile(`${BASE}${child}${block}`).styleOrigins!.authored["mycard"]);
    expect(amended('override style.mybase {\n  gap = "9px"\n}\n')).toMatchObject({ gap: "9px", background_color: "blue", text_color: "red" });
    expect(amended("replace style.mybase {\n  opacity = 1\n}\n")).toEqual({ opacity: "1", text_color: "red" });
    expect(amended("replace style.mycard {\n  opacity = 1\n}\n")).toMatchObject({ gap: "1px", opacity: "1" });
  });

  test("a built-in parent gives its look as a built-in one, below everything an author sets", () => {
    const { builtin: plain } = compile("").styleOrigins!;
    const { context, styleOrigins } = compile('define style.fancy as button {\n  text_color = "red"\n}\noverride style.button {\n  gap = "7px"\n}\n');
    expect(fields(styleOrigins!.builtin["fancy"])).toEqual(fields(plain["button"]));
    expect(styleOrigins!.builtin["button"]).toEqual(plain["button"]);
    expect(fields(styleOrigins!.authored["fancy"])).toEqual({ gap: "7px", text_color: "red" });
    expect(fields(context!["style"]!["fancy"])).toEqual({ ...fields(plain["button"]), gap: "7px", text_color: "red" });
  });

  test("a value that the style empties is not taken from the parent", () => {
    const { builtin, authored } = compile('define style.fancy as button {\n  text_weight = ""\n}\n').styleOrigins!;
    expect(builtin["button"]).toHaveProperty("text_weight");
    expect(builtin["fancy"]).not.toHaveProperty("text_weight");
    expect(authored["fancy"]["text_weight"]).toBe("");
  });

  test("two styles written `as` each other keep their own fields", () => {
    const { program } = programCompiler(
      { [MAIN_URI]: `define style.one as two {\n  gap = "1px"\n}\ndefine style.two as one {\n  opacity = 1\n}\n${SCENE}` },
      { seedBuiltinsIntoStory: true },
    ).compile();
    expect(fields(program.styleOrigins!.authored["one"])).toMatchObject({ gap: "1px" });
    expect(fields(program.styleOrigins!.authored["two"])).toMatchObject({ opacity: "1" });
  });
});
