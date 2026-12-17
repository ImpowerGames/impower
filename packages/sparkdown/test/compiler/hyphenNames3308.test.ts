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

  for (const [prop, name] of [
    ["#child-gap=16", "child-gap"],
    ["#--gap=4", "--gap"],
    ["#child-gap=calc(16px)", "child-gap"],
    ["#--gap=var(__x)", "--gap"],
    ["#child-gap={\n    16\n  }", "child-gap"],
    ["#--gap={\n    4\n  }", "--gap"],
  ] as [string, string][]) {
    test(`\`${prop.split("\n")[0]}\` on a layout element is not read as a prop`, () => {
      const { program, errors } = compile(`layout hud {\n  column ${prop} #width=100 {\n    text "Score"\n  }\n}\n`);
      const props = column(program)?.props ?? {};
      expect(Object.keys(props).filter((key) => /gap/.test(key))).toEqual([]);
      expect(Object.keys(props)).toContain("width");
      expect(errors).toEqual([{ line: 1, text: name }]);
    });
  }

  for (const [event, line] of [
    ["@on-click=go", 'layout hud {\n  button @on-click=go {}\n}\n'],
    ["@on-click=go()", 'layout hud {\n  button @on-click=go() {}\n}\n'],
    ["@on-click={ … }", 'layout hud {\n  button @on-click={\n    go()\n  } {}\n}\n'],
  ] as [string, string][]) {
    test(`\`${event}\` on a layout element is not read as an event`, () => {
      const { program, errors } = compile(line);
      expect(column(program)?.events ?? []).toEqual([]);
      expect(errors).toEqual([{ line: 1, text: "on-click" }]);
    });
  }

  test("a hyphen-joined element name is one error and names no element", () => {
    const { program, errors } = compile('layout hud {\n  my-box #width=1 {\n    text "x"\n  }\n}\n');
    const children = (program.sparkle as any)?.layouts?.["hud"]?.children ?? [];
    expect(children).toHaveLength(1);
    expect(children[0].tag).toBeFalsy();
    expect(errors).toEqual([{ line: 1, text: "my-box" }]);
  });

  test("a hyphen-joined class is one error and adds no class", () => {
    const { program, errors } = compile("layout hud {\n  column .my-class {}\n}\n");
    expect(column(program)?.classes ?? []).toEqual([]);
    expect(errors).toEqual([{ line: 1, text: "my-class" }]);
  });

  test("a hyphen-joined element or class in a style's selector key is an error, and CSS after a colon is not", () => {
    const { errors } = compile(
      'define style.plaque {\n  (my-el) {\n    text_color = "white"\n  }\n  (.my-class) {\n    text_color = "white"\n  }\n  (:last-child) {\n    text_color = "white"\n  }\n  (:nth-child(-n+3)) {\n    text_color = "white"\n  }\n}\n',
    );
    expect(errors).toEqual([
      { line: 1, text: "my-el" },
      { line: 4, text: "my-class" },
    ]);
  });

  test("the underscore spellings are read as props, events, classes and elements", () => {
    const { program, errors } = compile(
      'layout hud {\n  column #child_gap=16 #__gap=4 #width=calc(16px) .my_class @click=go {\n    text "Score"\n  }\n  my_box {}\n}\n',
    );
    expect(errors).toEqual([]);
    expect(Object.keys(column(program)?.props ?? {}).filter((key) => /gap/.test(key)).sort()).toEqual(["__gap", "child_gap"].sort());
    expect(column(program)?.classes).toEqual(["my_class"]);
    expect((column(program)?.events ?? []).map((event: any) => event.event)).toEqual(["click"]);
    expect(((program.sparkle as any)?.layouts?.["hud"]?.children ?? []).map((child: any) => child.tag)).toEqual(["column", "my_box"]);
  });
});
