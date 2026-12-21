import { TextmateGrammarParser } from "@impower/textmate-grammar-tree/src/tree/classes/TextmateGrammarParser";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import grammar from "../../language/sparkdown.language-grammar.json";
import { treeScopes, vscodeScopes } from "./engineScopes";

const extensionGrammar = JSON.parse(
  readFileSync(
    new URL("../../../../vscode-sparkdown/language/sparkdown.language-grammar.json", import.meta.url),
    "utf8",
  ),
);

const CONFIG_KINDS = ["style", "animation", "theme", "framing", "morph", "stream", "texteffect"] as const;

const AMOUNT = "constant.numeric.amount.sd";
const UNIT = "constant.numeric.unit.sd";
const NUMBER = "constant.numeric.sd";
const FUNCTION_NAME = "entity.name.function.sd";
const HEX = "string.color.hex.sd";
const RGB = "string.color.rgb.sd";
const STRING = "string.quoted.double.luau";
const SHAPE_SCOPES = [AMOUNT, UNIT, NUMBER, FUNCTION_NAME, "string.unquoted.identifier.sd"];

const bothEngines = async (text: string) => {
  const vscode = await vscodeScopes(extensionGrammar, text);
  const tree = treeScopes(grammar, text);
  expect(tree, text).toEqual(vscode);
  return vscode;
};

const at = (text: string, scopes: string[], needle: string, offset = 0): string[] => {
  const index = text.indexOf(needle);
  if (index < 0) throw new Error(`${needle} is not in ${text}`);
  return scopes[index + offset]!.split(" ");
};

const configSource = (kind: string, name = ".sample") =>
  [
    `define ${kind}${name} {`,
    `  opacity = "0.5"`,
    `  duration = "0.3s"`,
    `  corner = "12px"`,
    `  width = "50%"`,
    `  color = "#fff"`,
    `  shade = "rgb(255 120 0)"`,
    `  background = "var(__accent)"`,
    `  ease = "cubic-bezier(0.4, 0, 0.2, 1)"`,
    `  repeat = "infinite"`,
    `}`,
    ``,
  ].join("\n");

describe("a quoted value in a config kind's body is coloured by its shape (I-3630)", () => {
  for (const [kind, name] of [...CONFIG_KINDS.map((kind) => [kind, ".sample"] as const), ["style", ""] as const]) {
    test(`define ${kind}${name} { } colours numbers, amounts, units, colours and calls inside the quotes`, async () => {
      const text = configSource(kind, name);
      const scopes = await bothEngines(text);
      expect(at(text, scopes, `"0.5"`, 1)).toContain(NUMBER);
      expect(at(text, scopes, `"0.3s"`, 1)).toContain(AMOUNT);
      expect(at(text, scopes, `"0.3s"`, 4)).toContain(UNIT);
      expect(at(text, scopes, `"12px"`, 1)).toContain(AMOUNT);
      expect(at(text, scopes, `"12px"`, 3)).toContain(UNIT);
      expect(at(text, scopes, `"50%"`, 1)).toContain(AMOUNT);
      expect(at(text, scopes, `"50%"`, 3)).toContain(UNIT);
      expect(at(text, scopes, `"#fff"`, 1)).toContain(HEX);
      expect(at(text, scopes, `"rgb(`, 1)).toContain(RGB);
      expect(at(text, scopes, `"var(`, 1)).toContain(FUNCTION_NAME);
      expect(at(text, scopes, `__accent`)).toContain("string.unquoted.identifier.sd");
      expect(at(text, scopes, `"cubic-bezier(`, 1)).toContain(FUNCTION_NAME);
      expect(at(text, scopes, `(0.4`, 1)).toContain(NUMBER);
      for (const quoted of [`"0.5"`, `"0.3s"`, `"#fff"`, `"var(__accent)"`, `"cubic-bezier(0.4, 0, 0.2, 1)"`]) {
        expect(at(text, scopes, quoted), quoted).toContain(STRING);
        expect(at(text, scopes, quoted, quoted.length - 1), quoted).toContain(STRING);
        expect(at(text, scopes, quoted, 1), quoted).toContain(STRING);
      }
    });
  }

  test("a keyword inside the quotes of a config value stays a plain string", async () => {
    const text = configSource("animation");
    const scopes = await bothEngines(text);
    for (let i = 1; i < `"infinite"`.length - 1; i++) {
      const own = at(text, scopes, `"infinite"`, i);
      expect(own).toContain(STRING);
      expect(own.filter((scope) => SHAPE_SCOPES.includes(scope))).toEqual([]);
    }
  });

  test("a number the config lowering reads as one is a number, exponent and sign included", async () => {
    const numbers = [`"1e3"`, `"1.5E-2"`, `"+1"`, `".5"`, `"2."`];
    const text = [
      "define framing.close {",
      ...numbers.map((number, i) => `  value_${i} = ${number}`),
      '  size = "2em"',
      "}",
      "",
    ].join("\n");
    const scopes = await bothEngines(text);
    for (const number of numbers) {
      for (let i = 1; i < number.length - 1; i++) {
        const own = at(text, scopes, number, i);
        expect(own, `${number} at ${i}`).toContain(NUMBER);
        expect(own, `${number} at ${i}`).not.toContain(AMOUNT);
        expect(own, `${number} at ${i}`).not.toContain(UNIT);
      }
    }
    expect(at(text, scopes, `"2em"`, 1)).toContain(AMOUNT);
    expect(at(text, scopes, `"2em"`, 2)).toContain(UNIT);
  });

  test("a name holding digits after `_` or `-` stays plain string text", async () => {
    const names = [`"brand_50"`, `"accent_40"`, `"gray-900"`, `"my_2px"`, `"ease-in-out"`, `"h1"`, `"1_000"`, `"2.px"`];
    const text = [
      "define style.button {",
      ...names.map((name, i) => `  value_${i} = ${name}`),
      '  (&.secondary) { background_color = "brand_50" }',
      '  corner = "12px"',
      "}",
      "",
    ].join("\n");
    const scopes = await bothEngines(text);
    for (const name of names) {
      for (let i = 0; i < name.length; i++) {
        const own = at(text, scopes, name, i);
        expect(own, `${name} at ${i}`).toContain(STRING);
        expect(own.filter((scope) => SHAPE_SCOPES.includes(scope)), `${name} at ${i}`).toEqual([]);
      }
    }
    expect(at(text, scopes, `"12px"`, 1)).toContain(AMOUNT);
  });

  test("the shapes are coloured in nested rule bodies of a config define", async () => {
    const text = [
      "define style.button {",
      "  (@hovered) {",
      '    corner = "12px"',
      "  }",
      "  (> text) {",
      '    background = "var(__accent)"',
      "  }",
      "}",
      "define animation.fade {",
      "  keyframes {",
      '    { opacity = "0" }',
      '    { opacity = "1" }',
      "  }",
      "  timing {",
      '    duration = "0.3s"',
      "  }",
      "}",
      "",
    ].join("\n");
    const scopes = await bothEngines(text);
    expect(at(text, scopes, `"12px"`, 1)).toContain(AMOUNT);
    expect(at(text, scopes, `"var(`, 1)).toContain(FUNCTION_NAME);
    expect(at(text, scopes, `"0" }`, 1)).toContain(NUMBER);
    expect(at(text, scopes, `"0.3s"`, 4)).toContain(UNIT);
  });

  test("the shapes are coloured in a table written after `=` and in a block's list entries", async () => {
    const text = [
      "define animation.table_form {",
      '  timing = { duration = "0.3s", easing = "cubic-bezier(0.4, 0, 0.2, 1)" }',
      '  keyframes = { { opacity = "0" }, { opacity = "1" } }',
      "}",
      "define style.list {",
      '  margins { "4px", "8px" }',
      "}",
      "define character.hero {",
      '  stats = { speed = "0.3s", items = { "12px" } }',
      "}",
      "",
    ].join("\n");
    const scopes = await bothEngines(text);
    expect(at(text, scopes, `"0.3s"`, 4)).toContain(UNIT);
    expect(at(text, scopes, `"cubic-bezier(`, 1)).toContain(FUNCTION_NAME);
    expect(at(text, scopes, `"0" }`, 1)).toContain(NUMBER);
    expect(at(text, scopes, `"1" }`, 1)).toContain(NUMBER);
    expect(at(text, scopes, `"4px"`, 1)).toContain(AMOUNT);
    expect(at(text, scopes, `"8px"`, 2)).toContain(UNIT);
    const hero = text.indexOf("define character.hero");
    for (let i = hero; i < text.length; i++) {
      expect(scopes[i]!.split(" ").filter((scope) => SHAPE_SCOPES.includes(scope)), `${text.slice(hero)} at ${i - hero}`).toEqual([]);
    }
  });

  test("a call left without its `)` leaves the closing quote to its string and the next field coloured", async () => {
    const value = `"cubic-bezier(0.4, 0, 0.2, 1"`;
    const text = ["define animation.unclosed_call {", `  easing = ${value}`, '  duration = "0.3s"', "}", ""].join("\n");
    const scopes = await bothEngines(text);
    expect(at(text, scopes, value, 1)).toContain(FUNCTION_NAME);
    expect(at(text, scopes, value, value.length - 1)).toContain(STRING);
    expect(at(text, scopes, `"0.3s"`, 1)).toContain(AMOUNT);
  });

  test("a string left without its closing quote stays a plain string and the next field is coloured", async () => {
    const text = ["define style.unclosed_string {", '  padding = "12px', '  duration = "0.3s"', "}", ""].join("\n");
    const scopes = await bothEngines(text);
    expect(at(text, scopes, `"12px`, 1)).toContain(STRING);
    expect(at(text, scopes, `"12px`, 1).filter((scope) => SHAPE_SCOPES.includes(scope))).toEqual([]);
    expect(at(text, scopes, `"0.3s"`, 1)).toContain(AMOUNT);
  });

  test("a kind that begins with a config kind's name is not a config kind", async () => {
    for (const kind of ["styles", "style_extra", "stylesheet", "theme2", "animations"]) {
      const text = [`define ${kind}.sample {`, '  duration = "0.3s"', '  ease = "cubic-bezier(0.4, 0, 0.2, 1)"', "}", ""].join("\n");
      const scopes = await bothEngines(text);
      for (let i = 0; i < text.length; i++) {
        expect(scopes[i]!.split(" ").filter((scope) => SHAPE_SCOPES.includes(scope)), `${kind} at ${i}`).toEqual([]);
      }
    }
  });

  test("parentheses nested inside a call's arguments balance, and the call reads to its own `)`", async () => {
    const value = `"calc((100% - 12px) / 2)"`;
    const text = ["define style.box {", `  width = ${value}`, '  corner = "12px"', "}", ""].join("\n");
    const scopes = await bothEngines(text);
    const start = text.indexOf(value);
    expect(at(text, scopes, value, 1)).toContain(FUNCTION_NAME);
    expect(scopes[start + value.indexOf("/")]!.split(" ")).toContain("keyword.other.calc.operator.sd");
    expect(scopes[start + value.length - 2]!.split(" ")).toContain("punctuation.definition.template-expression.end.sd");
    expect(at(text, scopes, `100%`, 3)).toContain(UNIT);
    const tree = new TextmateGrammarParser(structuredClone(grammar) as never).parse(text);
    const cursor = tree.cursor();
    do expect(cursor.name).not.toMatch(/^(?:unrecognized|incomplete)$|ERROR/);
    while (cursor.next());
  });

  test("an escaped quote inside a call's arguments stays inside its string", async () => {
    const value = `"url(\\"data:image/svg+xml,%3Csvg fill='%23fff'/%3E\\") no-repeat"`;
    const text = ["define style.check {", `  background_image = ${value}`, '  corner = "12px"', "}", ""].join("\n");
    const scopes = await bothEngines(text);
    expect(at(text, scopes, `"url(`, 1)).toContain(FUNCTION_NAME);
    for (let i = 0; i < value.length; i++) {
      expect(at(text, scopes, value, i), `${value} at ${i}`).toContain(STRING);
    }
    expect(at(text, scopes, `"12px"`, 1)).toContain(AMOUNT);
  });

  test("a data kind's quoted values stay plain strings", async () => {
    const text = ['define character.hero {', '  name = "0.3s"', '  title = "cubic-bezier(0.4, 0, 0.2, 1)"', "}", ""].join("\n");
    const scopes = await bothEngines(text);
    for (const quoted of [`"0.3s"`, `"cubic-bezier(0.4, 0, 0.2, 1)"`]) {
      for (let i = 0; i < quoted.length; i++) {
        const own = at(text, scopes, quoted, i);
        expect(own).toContain(STRING);
        expect(own.filter((scope) => SHAPE_SCOPES.includes(scope)), `${quoted} at ${i}`).toEqual([]);
      }
    }
  });

  test("a quoted value outside any define stays a plain string", async () => {
    const text = ['store duration = "0.3s"', ""].join("\n");
    const scopes = await bothEngines(text);
    expect(at(text, scopes, `"0.3s"`, 1).filter((scope) => SHAPE_SCOPES.includes(scope))).toEqual([]);
  });
});
