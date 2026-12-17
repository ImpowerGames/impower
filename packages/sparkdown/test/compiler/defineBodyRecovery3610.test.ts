import { describe, expect, test } from "vitest";
import GRAMMAR_DEFINITION from "../../language/sparkdown.language-grammar.json";
import { compileSource } from "./compileSnapshot";
import { errors, expectIncrementalEqualsCold } from "./defineReadings";
import { parseSource } from "./grammarSnapshot";

const STORY = "scene start\n  Hi.\nend\n";

const errorsOf = (source: string) => errors(`${source}${STORY}`);

const themeKeys = (body: string) => {
  const read = (e: { block?: { context?: any } }) => e.block?.context?.["theme"]?.["t"];
  const entry = compileSource(`define theme.t {\n${body}}\n${STORY}`).find(read);
  return entry ? read(entry) : undefined;
};

const nodeNamesIn = (source: string, text: string): string[] => {
  const from = source.indexOf(text);
  const names: string[] = [];
  parseSource(source).iterate({
    from,
    to: from + text.length,
    enter: (node) => {
      if (node.from >= from && node.to <= from + text.length) names.push(node.name);
    },
  });
  return names;
};

describe("a define KIND.NAME brace body reads as the form it replaces (I-3610)", () => {
  test.each([
    "define X { --[[c]] f() return 1 end }\n",
    "define X { --[[c]] f()\n  return 1\nend }\n",
    "define X {\n  --[[c]] f()\n    return 1\n  end\n}\n",
  ])("a block comment before a method reports nothing: %j", (source) => {
    expect(errorsOf(source)).toEqual([]);
    expectIncrementalEqualsCold(`${source}${STORY}`);
  });

  test.each(["else", "elseif", "until"])("a stray %s line reports Luau's error at the token", (closer) => {
    const source = `define X {\n  a = 1\n  ${closer}\n}\n`;
    expect(errorsOf(source)).toEqual([`2:2-2:${2 + closer.length} Expected <eof>, got '${closer}'`]);
    expectIncrementalEqualsCold(`${source}${STORY}`);
  });

  test("a define without its closing } is still reported on its header", () => {
    expect(errorsOf("define X {\n  a = 1\n").some((e) => e.startsWith("0:") && /missing its closing/.test(e))).toBe(true);
  });

  test.each([
    ["  y =\n    x.\n", ["3:0-3:1 Expected identifier, got '}'"]],
    ["  y =\n    local z = 1\n", ["2:4-2:9 Expected identifier when parsing expression, got 'local'"]],
    ["  y =\n", ["2:0-2:1 Expected identifier when parsing expression, got '}'"]],
  ] as const)("a value on the line after = reports only what its with form reports: %j", (body, expected) => {
    const source = `define X {\n${body}}\n`;
    expect(errorsOf(source)).toEqual([...expected]);
    expectIncrementalEqualsCold(`${source}${STORY}`);
  });

  test("a non-ASCII key is a property, as an ASCII one is", () => {
    const theme = (key: string) => {
      const entries = compileSource(`define theme.t {\n  ${key} = 2\n  tail = 3\n}\n${STORY}`);
      const read = (e: { block?: { context?: any } }) => e.block?.context?.["theme"]?.["t"];
      const entry = entries.find(read);
      return entry ? read(entry) : undefined;
    };
    const { a, ...ascii } = theme("a");
    expect(a).toBe(2);
    expect(theme("名")).toEqual({ ...ascii, 名: 2 });
    expect(errorsOf("define theme.t {\n  名 = 2\n  tail = 3\n}\n")).toEqual([]);
  });

  test.each(["elseé", "elseifé", "untilé", "endé"])("a non-ASCII key that begins with a closer's letters is one key: %s", (key) => {
    expect(themeKeys(`  ${key} = 2\n  tail = 3\n`)).toEqual({ ...themeKeys("  tail = 3\n"), [key]: 2 });
    expect(errorsOf(`define theme.t {\n  ${key} = 2\n  tail = 3\n}\n`)).toEqual([]);
  });

  test("a non-ASCII key opens a nested block, as an ASCII one does", () => {
    expect(themeKeys("  名 {\n    子 = 1\n  }\n  tail = 3\n")).toEqual({ ...themeKeys("  tail = 3\n"), 名: { 子: 1 } });
    expect(errorsOf("define theme.t {\n  名 {\n    子 = 1\n  }\n  tail = 3\n}\n")).toEqual([]);
  });

  test("an ASCII key before a non-ASCII space stays an ordinary name", () => {
    const source = "define theme.t {\n  a = 2\n}\n";
    const names = nodeNamesIn(source, "a = 2");
    expect(names).toContain("LuauVariableName");
    expect(names).not.toContain("LuauDefineKeywordKey");
  });

  test("a parenthesised line of many quoted strings that is no key fails in linear time", () => {
    const begin = new RegExp((GRAMMAR_DEFINITION.repository as Record<string, { begin?: string }>)["LuauPropertyDefinition"]!.begin!, "mu");
    const line = `  (${"'a' ".repeat(18)})`;
    const started = performance.now();
    begin.exec(line);
    expect(performance.now() - started).toBeLessThan(500);
  });

  test("a quoted ) inside a parenthesised rule key ends nothing", () => {
    const source = `define style.card {\n  (@container style(--label: 'width: sm )')) {\n    color = "red"\n  }\n}\n`;
    expect(errorsOf(source)).toEqual([]);
    expectIncrementalEqualsCold(`${source}${STORY}`);
  });
});
