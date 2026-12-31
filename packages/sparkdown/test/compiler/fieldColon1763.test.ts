import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { recordedScript } from "../program/programHarness";
import { compileSource } from "./compileSnapshot";
import { coded, reportText } from "../reportText";

const URI = "file:///main.sd";
const FIELD_COLON = coded("colon-in-field");

function compile(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as any);
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

interface Found {
  message: string;
  line: number;
  text: string;
}

function diagnosticsOf(text: string): Found[] {
  const lines = text.split("\n");
  return (compile(`${text}\nscene start\nend\n`).diagnostics?.[URI] ?? []).map((d) => {
    const { start, end } = d.range;
    return {
      message: reportText(d),
      line: start.line,
      text: start.line === end.line ? lines[start.line]!.slice(start.character, end.character) : lines[start.line]!.slice(start.character),
    };
  });
}

const colon = (line: number) => ({ message: FIELD_COLON, line, text: ":" });

describe("a field written with `:`", () => {
  test.each([
    ["the root of a `morph`", "define morph.m {\n  method: \"bend\"\n  keyframes {\n    (from) { eyes { state = \"open\" } }\n    (to) { eyes { state = \"closed\" } }\n  }\n}\n", [1]],
    ["a `morph`'s nested block", "define morph.m {\n  method = \"bend\"\n  timing {\n    duration: 3\n  }\n  keyframes {\n    (from) { eyes { state: \"open\" } }\n    (to) { eyes { state = \"closed\" } }\n  }\n}\n", [3, 6]],
    ["an `animation`", "define animation.after {\n  declare duration: 2\n  timing {\n    delay: 1\n  }\n}\n", [1, 3]],
    ["a `theme`", "define theme.base {\n  primary: \"red\"\n  colors {\n    secondary: \"blue\"\n  }\n}\n", [1, 3]],
    ["a `style`", "define style.panel {\n  width: \"100%\"\n}\n", [1]],
    ["a `define`", "override config {\n  declare speed: 2\n  declare name : \"x\"\n}\n", [1, 2]],
    ["a `define` keyed by reserved words, modifiers and brackets", "override config {\n  declare if : 3\n  declare repeat: 3\n  declare local : 3\n  declare store: \"s\"\n  declare [\"speed\"] : { 1 }\n}\n", [1, 2, 3, 4, 5]],
  ])("in %s is reported on its colon alone", (_, text, lines) => {
    expect(diagnosticsOf(text)).toEqual(lines.map(colon));
  });

  test("a header written `key:` is reported on its colon in the same words", () => {
    expect(diagnosticsOf("define theme.base {\n  colors: {\n    primary = \"red\"\n  }\n}\n")).toEqual([colon(1)]);
  });

  test("the morph from the ticket keeps its keyframes and its `method`", () => {
    const text = "define morph.m {\n  method: \"bend\"\n  keyframes {\n    (from) { eyes { state = \"open\" } }\n    (to) { eyes { state = \"closed\" } }\n  }\n}\n";
    const struct = compileSource(text).find((e) => e.block?.context?.["morph"]?.["m"])?.block?.context?.["morph"]?.["m"] as any;
    expect(struct.method).toBe("bend");
    expect(struct.keyframes).toHaveLength(2);
  });

  test("a `define` keeps the field", (context) => {
    const source = "define box {\n  speed: 2\n}\n\n-> start\nscene start\n  S {box.speed}\n  fin\n\nend\n";
    const story = recordedScript(source, context);
    const errors: string[] = [];
    story.onError = (message: string) => errors.push(message);
    expect(story.ContinueMaximally()).toBe("S 2\n");
    expect(errors).toEqual([]);
  });

  test.for(["local", "store", "if"])("a `define` keeps a field keyed `%s`", (key, context) => {
    const source = `define box {\n  ${key} : 3\n}\n\n-> start\nscene start\n  S {box["${key}"]}\n  fin\n\nend\n`;
    const story = recordedScript(source, context);
    const errors: string[] = [];
    story.onError = (message: string) => errors.push(message);
    expect(story.ContinueMaximally()).toBe("S 3\n");
    expect(errors).toEqual([]);
  });

  test("a `define` value's own errors are Luau's, as after an `=`", () => {
    const written = (op: string) => `define settings {\n  speed ${op} 1 +\n  ok = 1\n}\n`;
    const withEquals = diagnosticsOf(written("="));
    expect(withEquals.length).toBeGreaterThan(0);
    const withColon = diagnosticsOf(written(":"));
    expect(withColon).toEqual(expect.arrayContaining([...withEquals, colon(1)]));
    expect(withColon).toHaveLength(withEquals.length + 1);
  });

  test("in a Luau table is Luau's method access, reported as Luau reports it", () => {
    const found = diagnosticsOf("define settings {\n  inner = { speed: 2 }\n}\n");
    expect(found.filter((d) => d.message === FIELD_COLON)).toEqual([]);
    expect(found).toContainEqual({ message: "Expected identifier when parsing method name, got '2'", line: 1, text: "2" });
  });

  test.each([
    ["a method call in a `define`", "define settings {\n  speed: go()\n}\n"],
    ["a method call with a comment before its arguments in a `define`", "define settings {\n  speed: go --[[ note ]] ()\n}\n"],
    ["a method call with type arguments in a `define`", "define settings {\n  speed: go<<number>>()\n}\n"],
    ["a method call with a long string argument in a `define`", "define settings {\n  speed: go [[text]]\n}\n"],
    ["a method call with a comment before its name in a `define`", "define settings {\n  speed: --[[ note ]] go()\n}\n"],
    ["a method call with its arguments on the next line in a `define`", "define settings {\n  speed: go\n    ()\n}\n"],
    ["a method call with a level-four comment before its arguments in a `define`", "define settings {\n  speed: go --[====[ note ]====] ()\n}\n"],
    ["a method call on a modifier-named receiver in a `define`", "define settings {\n  store: go(1)\n  const: go \"s\"\n  read: go { 1 }\n}\n"],
    ["a name after the colon in a `define`, left to Luau's reading", "define items {\n  first = 2\n}\n\ndefine settings {\n  typo: items[\"first\"]\n  other: bend\n}\n"],
    ["a label with a colon in a `morph`", "define morph.m {\n  method = \"bend\"\n  keyframes {\n    (from) { eyes { state = \"open\" } }\n    (to) { eyes { state = \"closed\" } }\n  }\n  clips {\n    {\n      between { \"eyelash_left:eyes\" }\n      targets { \"pupil_left\" }\n    }\n  }\n}\n"],
    ["a URL value in a `theme`", "define theme.t {\n  link = \"http://example.com\"\n}\n"],
  ])("%s is no field colon", (_, text) => {
    expect(diagnosticsOf(text).filter((d) => d.message === FIELD_COLON)).toEqual([]);
  });
});
