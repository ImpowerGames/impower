import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { coded, isCoded, reportText } from "../reportText";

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

type Diagnostic = NonNullable<ReturnType<typeof compile>["program"]["diagnostics"]>[string][number];

const messagesOf = (program: ReturnType<typeof compile>["program"], keep: (d: Diagnostic) => boolean = () => true): string[] =>
  (program.diagnostics?.[URI] ?? [])
    .filter(keep)
    .map((d) => (reportText(d)));

const column = (program: ReturnType<typeof compile>["program"]) =>
  (program.sparkle as any)?.layouts?.["hud"]?.children?.[0];

describe("an authored name holds no hyphen (I-3308)", () => {
  test("`text-color = \"white\"` in a define body is not read as a property", () => {
    const { program, errors } = compile('define style.plaque {\n  text-color = "white"\n}\n');
    const plaque = (program.context as any)?.style?.["plaque"] ?? {};
    expect(Object.keys(plaque).filter((key) => /text|color/.test(key))).toEqual([]);
    expect(errors).toEqual([{ line: 1, text: "text-color" }]);
  });

  for (const [label, text, line] of [
    ["in a selector block", 'define style.plaque {\n  (@hovered) {\n    text-color = "white"\n  }\n}\n', 2],
    ["in a one-line selector block", 'define style.plaque {\n  (@hovered) { text-color = "white" }\n}\n', 1],
    ["with an unfinished value", "define style.plaque {\n  text-color = 1 +\n}\n", 1],
    ["in a selector key's table", 'define style.plaque {\n  (@hovered) = {\n    text-color = "white"\n  }\n}\n', 2],
  ] as [string, string, number][]) {
    test(`a hyphen-joined key ${label} is one error on the name`, () => {
      expect(compile(text).errors).toEqual([{ line, text: "text-color" }]);
    });
  }

  for (const [key, name] of [
    ["@not(my-el)", "my-el"],
    ["@is(my-el)", "my-el"],
    ["@has(my-el)", "my-el"],
    ["@nth_child(2 of my-el)", "my-el"],
    ["@speaker-repeated", "speaker-repeated"],
    ["@screen-size(sm)", "screen-size"],
    ["@my-state>=2", "my-state"],
    ["@scope-x", "scope-x"],
    ["@--x=1", "--x"],
    ["> my-el", "my-el"],
    ["my-", "my-"],
    ["-my", "-my"],
    ["--my", "--my"],
    ["-text", "-text"],
    ["--text", "--text"],
    ["> -text", "-text"],
    [".card -text", "-text"],
    ["@not(-text)", "-text"],
    ["@not(--my)", "--my"],
    ["@has(a --c)", "--c"],
    ["@nth_child(2 of -my)", "-my"],
    ["@nth_child(2 of -text)", "-text"],
    ["@nth_child(2 of --my)", "--my"],
    ["@nth_child(2 of a, -b)", "-b"],
    ["@not(a)--my", "--my"],
    ["@screen_size(sm)--my", "--my"],
    ["@nth_child(2)--my", "--my"],
    ["-text1", "-text1"],
    ["-text1@night", "-text1@night"],
    ["-text1@night-mode", "-text1@night-mode"],
    [".mia@night-mode", "mia@night-mode"],
    [".mia-a@night", "mia-a@night"],
    ["@not(a) .mia@night-mode", "mia@night-mode"],
    ["@nth_child(2 of .mia@night-mode)", "mia@night-mode"],
    ["#mia@night-mode=1", "mia@night-mode"],
    ["@mia@night-mode", "mia@night-mode"],
    ["@mia@night-mode(sm)", "mia@night-mode"],
    ['#variant="--a" my-el', "my-el"],
    ["#variant={--a} my-el", "my-el"],
    ["#text-color=white", "text-color"],
    ["#my-prop=1", "my-prop"],
    ['#my-prop="a"', "my-prop"],
  ] as [string, string][]) {
    test(`\`(${key})\` in a style's selector key is one error on the whole name`, () => {
      const { program } = compile(`define style.plaque {\n  (${key}) {\n    opacity = 0.5\n  }\n}\n`);
      const lines = `define style.plaque {\n  (${key}) {`.split("\n");
      const found = (program.diagnostics?.[URI] ?? []).map((d) => ({
        severity: d.severity,
        text: lines[d.range.start.line]?.slice(d.range.start.character, d.range.end.character),
      }));
      expect(found).toEqual([{ severity: 1, text: name }]);
    });
  }

  for (const [header, named] of [
    ["theme old_theme as base {\n}\n", "theme.old_theme as base"],
    ["style {\n  opacity = 0.5\n}\n", "style"],
    ["style.card {\n  opacity = 0.5\n}\n", "style.card"],
  ] as [string, string][]) {
    test(`an old \`${header.split(" {")[0]} { … }\` header at the top level names the define form`, () => {
      const { program } = compile(header);
      const firstLine = messagesOf(program, (d) => d.range.start.line === 0);
      expect(firstLine).toContain(coded("definition-without-define", { header: named }));
      expect(firstLine).not.toContain("top-level-statement");
    });
  }

  test("a hyphen-joined key in a config table is a name error on the key", () => {
    const { errors } = compile('define theme.dark {\n  colors = {\n    accent-primary = "sky60"\n  }\n}\n');
    expect(errors).toEqual([{ line: 2, text: "accent-primary" }]);
  });

  for (const [label, text, line] of [
    ["the body", 'define style.plaque {\n  my-block = { text-color = "white" }\n}\n', 1],
    ["a selector key's table", 'define style.plaque {\n  (@hovered) = {\n    sub-block = { text-color = "white" }\n  }\n}\n', 2],
  ] as [string, string, number][]) {
    test(`a hyphen-joined key holding a table in ${label} is an error, and so is a hyphen-joined key inside it`, () => {
      expect(compile(text).errors).toEqual([
        { line, text: line === 1 ? "my-block" : "sub-block" },
        { line, text: "text-color" },
      ]);
    });
  }

  for (const [label, text, names] of [
    ["a style's body", 'define style.plaque {\n  my-block {\n    text-color = "white"\n  }\n  ok = 2\n}\n', ["my-block", "text-color"]],
    ["a character's body", 'define character.hero {\n  my-block {\n    hp = 1\n  }\n  name = "H"\n}\n', ["my-block"]],
    ["a style's selector block", "define style.plaque {\n  (@hovered) {\n    my-inner {\n      opacity = 1\n    }\n  }\n}\n", ["my-inner"]],
  ] as [string, string, string[]][]) {
    test(`a hyphen-joined block key in ${label} is a name error`, () => {
      const { program, errors } = compile(text);
      expect(errors.map((error) => error.text)).toEqual(names);
      if (label === "a style's body") {
        expect(Object.keys((program.context as any)?.style?.["plaque"] ?? {}).filter((key) => !key.startsWith("$"))).toEqual(["ok"]);
      }
    });
  }

  test("an underscore selector name in `@nth_child`'s list and an `-n` formula are error-free", () => {
    const { program } = compile("define style.plaque {\n  (@nth_child(-n+3 of my)) { opacity = 0.5 }\n  (@nth_child(2 of text)) { opacity = 0.5 }\n  (text) { opacity = 0.5 }\n}\n");
    expect(program.diagnostics?.[URI] ?? []).toEqual([]);
  });

  test("a hyphen-joined label in a morph's or a theme's parenthesised key is not a name error", () => {
    const { program } = compile(
      'define morph.blink {\n  method = "bend"\n  layers {\n    (eyeball-shadow-left) {\n      spread = "-1px"\n    }\n  }\n  keyframes {\n    (from) { (eye-lids) { state = "open" } }\n    (to) { (eye-lids) { state = "closed" } }\n  }\n}\ndefine theme.t {\n  (my-el) {\n    opacity = 0.5\n  }\n}\n',
    );
    expect(messagesOf(program).filter((message) => isCoded(message, "hyphenated-name"))).toEqual([]);
  });

  test("`--` right after a name in a Luau table or a layout begins a comment", () => {
    const table = compile("scene s\n  local a = 1\n  local t = {\n    a--note=1\n  }\nend\n");
    expect(messagesOf(table.program).filter((message) => isCoded(message, "hyphenated-name"))).toEqual([]);
    const layout = compile("layout hud {\n  column--comment\n}\n");
    expect(layout.errors).toEqual([]);
    expect(((layout.program.sparkle as any)?.layouts?.["hud"]?.children ?? []).map((child: any) => child.tag)).toEqual(["column"]);
  });

  test("an unclosed block in a define body names no define `end`", () => {
    const messages = messagesOf(compile("define style.plaque {\n  (@hovered) {\n    opacity = 1\n").program);
    const missing = [coded("unclosed-field-block"), coded("unclosed-define")];
    expect(messages).toContain(missing[0]);
    expect(messages.filter((message) => /^unclosed-|`end`/.test(message) && !missing.includes(message))).toEqual([]);
  });

  test("a selector parameter list a stray quote leaves open is reported", () => {
    const messages = messagesOf(compile('define style.t {\n  (@theme(dark ")) {\n    opacity = 1\n  }\n}\n').program);
    expect(messages).toContain(coded("unclosed-selector-parameters"));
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

  for (const [element, name] of [
    ["box- {}", "box-"],
    ['text- "hi"', "text-"],
    ["column- #width=1 {}", "column-"],
  ] as [string, string][]) {
    test(`an element name ending in a hyphen, \`${element}\`, is one error and names no element`, () => {
      const { program, errors } = compile(`layout hud {\n  ${element}\n}\n`);
      expect(column(program)?.tag).toBeFalsy();
      expect(errors).toEqual([{ line: 1, text: name }]);
    });
  }

  for (const [element, name] of [
    ["mia@night-mode {}", "mia@night-mode"],
    ['text@my-state "hi"', "text@my-state"],
  ] as [string, string][]) {
    test(`an element name with an \`@\` part and a hyphen, \`${element}\`, is one error and names no element`, () => {
      const { program, errors } = compile(`layout hud {\n  ${element}\n}\n`);
      const children = (program.sparkle as any)?.layouts?.["hud"]?.children ?? [];
      expect(children).toHaveLength(1);
      expect(children[0].tag).toBeFalsy();
      expect(errors).toEqual([{ line: 1, text: name }]);
    });
  }

  test("an element name with an `@` part and no hyphen names its element", () => {
    const { program, errors } = compile("layout hud {\n  mia@night {}\n}\n");
    expect(errors).toEqual([]);
    expect(column(program)?.tag).toBe("mia@night");
  });

  test("an element name a digit follows is a custom element, not the builtin it starts with", () => {
    const { program, errors } = compile("layout hud {\n  text1 {}\n  button2 {}\n  h10 {}\n  text {}\n}\n");
    expect(errors).toEqual([]);
    expect(((program.sparkle as any)?.layouts?.["hud"]?.children ?? []).map((child: any) => child.tag)).toEqual(["text1", "button2", "h10", "text"]);
  });

  for (const [classes, name, kept] of [
    [".mia@night-mode", "mia@night-mode", []],
    [".mia@night-mode .ok", "mia@night-mode", ["ok"]],
    [".mia-a@night", "mia-a@night", []],
  ] as [string, string, string[]][]) {
    test(`a class with an \`@\` part and a hyphen, \`${classes}\`, is one error and adds no class or element`, () => {
      const { program, errors } = compile(`layout hud {\n  column ${classes} {}\n}\n`);
      const children = (program.sparkle as any)?.layouts?.["hud"]?.children ?? [];
      expect(children).toHaveLength(1);
      expect(children[0].tag).toBe("column");
      expect(children[0].classes ?? []).toEqual(kept);
      expect(errors).toEqual([{ line: 1, text: name }]);
    });
  }

  test("a define key ending in a hyphen is one error on the name", () => {
    expect(compile("define style.plaque {\n  text- = 1\n}\n").errors).toEqual([{ line: 1, text: "text-" }]);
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

  test("underscore names in a style's selector keys and CSS in its functions are error-free", () => {
    const { errors } = compile(
      'define style.plaque {\n  (@not(my_el)) {\n    opacity = 0.5\n  }\n  (@nth_child(2 of my_el)) {\n    opacity = 0.5\n  }\n  (@nth_child(-n+3)) {\n    opacity = 0.5\n  }\n  (#text_color=white) {\n    opacity = 0.5\n  }\n  (@media (min-width: 400px)) {\n    opacity = 0.5\n  }\n}\n',
    );
    expect(errors).toEqual([]);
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
