import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { coded, reportText } from "../reportText";

const MAIN = "inmemory:///main.sd";
const SCENE = "scene start\n  Hi.\nend\n";

const compilerOf = (text: string, seedBuiltinsIntoStory = false): SparkdownCompiler => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory,
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  });
  return compiler;
};

const problems = (compiler: SparkdownCompiler): string[] =>
  (compiler.compile({ textDocument: { uri: MAIN } }).program.diagnostics?.[MAIN] ?? []).map((diagnostic) => {
    const { severity, range: { start, end } } = diagnostic;
    return `${severity} ${start.line}:${start.character}-${end.line}:${end.character} ${reportText(diagnostic)}`;
  });

const define = (head: string, ...lines: string[]): string => `define ${head} {\n${lines.map((line) => `  ${line}\n`).join("")}}\n${SCENE}`;
const unassigned = (severity: number, at: string, key: string, more = ""): string =>
  `${severity} ${at} Nothing is set here, because the \`=\` after \`${key}\` is missing. Write \`${key} = …\`${more}.`;
const refused = (name: string, at: string): string => `1 ${at} ${coded("builtin-type-call", { name })}`;
const OR_LIST = ", or put `,` between two list entries";

describe("a definition line that is missing its `=` calls nothing (I-4104)", () => {
  test.each<[string, string, string[]]>([
    ["a config kind", define("style.mine", 'color "red"'), [unassigned(1, "1:2-1:13", "color")]],
    ["a plain define", define("hero", 'color "red"'), [unassigned(2, "1:2-1:13", "color")]],
    ["a typed define", define("character.hero", 'color "red"'), [unassigned(2, "1:2-1:13", "color")]],
    ["another builtin type", define("style.mine", 'image "x"'), [unassigned(1, "1:2-1:11", "image")]],
    ["single quotes", define("hero", "color 'red'"), [unassigned(2, "1:2-1:13", "color")]],
    ["a long string in a config kind", define("style.mine", "color [[red]]"), [unassigned(1, "1:2-1:15", "color")]],
    ["a long string in a plain define", define("hero", "color [[red]]"), [unassigned(2, "1:2-1:15", "color")]],
    ["a comment after the string", define("hero", 'color "red" -- note'), [unassigned(2, "1:2-1:13", "color")]],
    ["another string after the string", define("style.mine", 'color "red" "blue"'), [unassigned(1, "1:2-1:20", "color")]],
    ["an operator after the string", define("style.mine", 'color "red" .. "x"'), [unassigned(1, "1:2-1:20", "color")]],
    ["a type after the string", define("style.mine", 'color "red" :: string'), [unassigned(1, "1:2-1:23", "color")]],
    ["two on one line", define("hero", 'color "red"; font "x"'), [unassigned(2, "1:2-1:13", "color"), unassigned(2, "1:15-1:23", "font")]],
    ["a nested block", define("style.mine", "states {", '  color "red"', "}"), [unassigned(1, "2:4-2:15", "color", OR_LIST)]],
    ["a keyframe", define("animation.mine", "keyframes {", "  from {", '    color "red"', "  }", "}"), [unassigned(1, "3:6-3:17", "color")]],
    ["a keyframe in a list", define("animation.mine", "keyframes {", '  { color "red" }', "}"), [unassigned(1, "2:6-2:17", "color")]],
    ["an override", `define hero { a = 1 }\noverride hero {\n  color "red"\n}\n${SCENE}`, [unassigned(2, "2:2-2:13", "color")]],
    ["strict types", `---\ntypecheck: strict\n---\n${define("hero", 'color "red"')}`, [unassigned(2, "4:2-4:13", "color")]],
  ])("in %s", (_, text, expected) => {
    expect(problems(compilerOf(text))).toEqual(expected);
    expect(problems(compilerOf(text, true))).toEqual(expected);
  });

  test("in a definition written in a function", () => {
    const text = `function make()\n  define hero {\n    color "red"\n  }\nend\n${SCENE}`;
    expect(problems(compilerOf(text))).toEqual([
      unassigned(2, "2:4-2:15", "color"),
      "2 0:9-0:13 Function 'make' is never used; prefix with '_' to silence",
    ]);
  });

  test.each<[string, string, string]>([
    ["a method", define("hero", "function paint()", '  return color "red"', "end"), refused("color", "2:11-2:16")],
    ["a statement of a method", define("hero", "function paint()", '  color "red"', "end"), refused("color", "2:4-2:9")],
    ["a function", `function paint()\n  color("red")\nend\n${SCENE}`, refused("color", "1:2-1:7")],
    ["a scene", `scene start\n  & color "red"\nend\n`, refused("color", "1:4-1:9")],
    ["a field's value", define("hero", 'x = color("red")'), refused("color", "1:6-1:11")],
    ["a field's value in a config kind", define("style.mine", 'x = color "red"'), refused("color", "1:6-1:11")],
    ["a value that goes on below", define("hero", "x = 1 +", '  color "red"'), refused("color", "2:4-2:9")],
    ["a list entry of a plain define", define("hero", "x = {", '  color "red"', "}"), refused("color", "2:4-2:9")],
    ["what follows a line's string", define("style.mine", 'color "red" + game("x")'), refused("game", "1:16-1:20")],
  ])("and a call keeps its error in %s", (_, text, expected) => {
    expect(problems(compilerOf(text)).filter((problem) => problem.includes("builtin-type-call"))).toEqual([expected]);
  });

  test("and its key is no global that a local shadows", () => {
    const text = `function use()\n  local mood = 1\n  print(mood)\nend\n${define("hero", 'mood "red"')}`;
    expect(problems(compilerOf(text)).filter((problem) => problem.includes("mood"))).toEqual([unassigned(2, "5:2-5:12", "mood")]);
  });

  test.each([
    ["the key does not use a local", 'mood "red"', ["2 1:8-1:12 Variable 'mood' is never used; prefix with '_' to silence"]],
    ["what follows the string does", 'color "red" .. mood', []],
  ])("and in a function %s", (_, line, expected) => {
    const text = `function make()\n  local mood = 1\n  define style.mine {\n    ${line}\n  }\nend\n${SCENE}`;
    expect(problems(compilerOf(text)).filter((problem) => problem.includes("never used") && problem.includes("mood"))).toEqual(expected);
  });

  test.each([
    ["style.mine", 1],
    ["hero", 2],
  ])("and an edit that adds or removes the `=` in `%s` reports what a cold compile does", (head, severity) => {
    const without = define(head, 'color "red"');
    const written = define(head, 'color = "red"');
    const compiler = compilerOf(without);
    expect(problems(compiler)).toEqual([unassigned(severity, "1:2-1:13", "color")]);
    const edit = (version: number, to: number, text: string) => {
      const range = { start: { line: 1, character: 8 }, end: { line: 1, character: to } };
      compiler.updateDocument({ textDocument: { uri: MAIN, version }, contentChanges: [{ range, text }] });
      return problems(compiler);
    };
    expect(edit(2, 8, "= ")).toEqual(problems(compilerOf(written)));
    expect(edit(3, 10, "")).toEqual(problems(compilerOf(without)));
  });
});
