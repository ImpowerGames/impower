import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const URI = "file:///main.sd";

function compile(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: `${text}\nscene start\nend\n`,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as any);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  const lines = text.split("\n");
  const errors = (program.diagnostics?.[URI] ?? [])
    .filter((d) => d.severity === 1)
    .map((d) => ({
      line: d.range.start.line,
      text: lines[d.range.start.line]!.slice(d.range.start.character, d.range.end.line === d.range.start.line ? d.range.end.character : undefined),
    }));
  return { program, errors };
}

const column = (program: ReturnType<typeof compile>["program"]) =>
  (program.sparkle as any)?.layouts?.["hud"]?.children?.[0];

describe("an authored name holds no hyphen (I-3308)", () => {
  test("`text-color = \"white\"` in a define body is not read as a property", () => {
    const { program, errors } = compile('define style.plaque {\n  text-color = "white"\n}\n');
    const plaque = (program.context as any)?.style?.["plaque"] ?? {};
    expect(Object.keys(plaque).filter((key) => /text|color/.test(key))).toEqual([]);
    expect(errors.map((error) => error.line)).toContain(1);
  });

  for (const prop of ["#child-gap=16", "#--gap=4"]) {
    test(`\`${prop}\` on a layout element is not read as a prop`, () => {
      const { program, errors } = compile(`layout hud {\n  column ${prop} {\n    text "Score"\n  }\n}\n`);
      const props = column(program)?.props ?? {};
      expect(Object.keys(props).filter((key) => /gap/.test(key))).toEqual([]);
      expect(errors.map((error) => error.line)).toContain(1);
    });
  }

  test("the underscore spellings are read as props", () => {
    const { program, errors } = compile('layout hud {\n  column #child_gap=16 #__gap=4 {\n    text "Score"\n  }\n}\n');
    expect(errors).toEqual([]);
    expect(Object.keys(column(program)?.props ?? {}).filter((key) => /gap/.test(key)).sort()).toEqual(["__gap", "child_gap"].sort());
  });
});
