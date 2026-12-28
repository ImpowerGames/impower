import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { withTypes } from "../typecheck/compiledTypes";
import { FastTierCompiler } from "./luauSyntaxParity";
import { coded, reportText } from "../reportText";

const MAIN = "inmemory:///main.sd";
const SCENE = "scene start\n  Hi.\nend\n";

const configured = <C extends SparkdownCompiler>(compiler: C, text: string, seedBuiltinsIntoStory = false): C => {
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory,
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  });
  return compiler;
};
const compilerOf = (text: string, seedBuiltinsIntoStory = false) => configured(new SparkdownCompiler(), text, seedBuiltinsIntoStory);

const listed = (diagnostics: NonNullable<SparkProgram["diagnostics"]>[string] = []): string[] =>
  diagnostics.map((diagnostic) => {
    const { severity, range: { start, end } } = diagnostic;
    return `${severity} ${start.line}:${start.character}-${end.line}:${end.character} ${reportText(diagnostic)}`;
  });
const compiled = (compiler: SparkdownCompiler): SparkProgram => compiler.compile({ textDocument: { uri: MAIN } }).program;
const problems = (compiler: SparkdownCompiler): string[] => listed(compiled(compiler).diagnostics?.[MAIN]);

const define = (head: string, ...lines: string[]): string => `define ${head} {\n${lines.map((line) => `  ${line}\n`).join("")}}\n${SCENE}`;
const ignored = (at: string, severity = 2): string => `${severity} ${at} Expected a field here: \`key = value\`, \`key { … }\` or \`(key) { … }\`.`;
const refused = (name: string, at: string): string => `1 ${at} ${coded("builtin-type-call", { name })}`;
const unexpected = (at: string, got: string): string => `1 ${at} Expected identifier when parsing expression, got ${got}`;
const incomplete = (at: string): string => `1 ${at} Incomplete statement: expected assignment or a function call`;

describe("a line that a definition ignores is not read as running code (I-4306)", () => {
  test.each<[string, string[]]>([
    ['color "red" "blue"', [ignored("1:2-1:20")]],
    ['color "red" .. "x"', [unexpected("1:14-1:16", "'..'"), unexpected("1:17-1:20", '"x"')]],
    ['color "red" + game("x")', [unexpected("1:14-1:15", "'+'")]],
    ['1 + color("red")', [unexpected("1:2-1:3", "'1'"), unexpected("1:4-1:5", "'+'")]],
    ['(color("red"))', [incomplete("1:2-1:16")]],
    ['not color("red")', [unexpected("1:2-1:5", "'not'")]],
    ['return color("red")', [ignored("1:2-1:21")]],
    ['if color("red") then end', [ignored("1:2-1:26")]],
    ['= color("red")', [ignored("1:2-1:16", 1)]],
    ['a.b = color("red")', ["2 1:2-1:20 Nothing is set here, because a property's name cannot hold a `.`. Write `a { b = … }`."]],
    ["return not a == b", [ignored("1:2-1:19")]],
    ["return { x = 1, x = 2 }", [ignored("1:2-1:25")]],
    ["return function() local z = 1 end", [ignored("1:2-1:35")]],
  ])("in a plain and a typed definition: %s", (line, expected) => {
    for (const head of ["hero", "character.hero"]) {
      expect(problems(compilerOf(define(head, line)))).toEqual(expected);
      expect(problems(compilerOf(define(head, line), true))).toEqual(expected);
    }
  });

  test.each<[string, string, string[]]>([
    ["a statement of a config kind", define("style.mine", 'return color("red")'), [ignored("1:2-1:21", 1)]],
    ["a statement in a block of a config kind", define("style.mine", "states {", '  return color("red")', "}"), [ignored("2:4-2:23", 1)]],
    ["a statement in a block of a plain definition", define("hero", "states {", '  return color("red")', "}"), [ignored("2:4-2:23")]],
    ["what follows a field on its line", define("hero", 'a = 1, color "red" "blue"'), [ignored("1:9-1:27")]],
    ["an override", `define hero { a = 1 }\noverride hero {\n  color "red" "blue"\n}\n${SCENE}`, [ignored("2:2-2:20")]],
  ])("in %s", (_, text, expected) => {
    expect(problems(compilerOf(text))).toEqual(expected);
  });

  test.each<[string, string, string[]]>([
    ["a method", define("hero", "function paint()", '  return color("red")', "end"), [refused("color", "2:11-2:16")]],
    ["a method beside an ignored line", define("hero", 'color "a" "b"', "function paint()", '  color "red"', "end"), [refused("color", "3:4-3:9")]],
    ["a field's value below an ignored line", define("hero", 'color "a" "b"', 'x = color("red")'), [refused("color", "2:6-2:11")]],
    ["a block below a line with a syntax error", define("hero", "1 + 2", 'x { color "red" }'), [refused("color", "2:6-2:11")]],
    ["two list entries on two lines", define("hero", "x {", '  color "red"', '  color "blue"', "}"), [refused("color", "2:4-2:9"), refused("color", "3:4-3:9")]],
    ["a list entry below an `if` value", define("hero", "x {", "  if true then 1 else 2", '  color "red"', "}"), [refused("color", "3:4-3:9")]],
    ["a function", `function paint()\n  color("red")\nend\n${SCENE}`, [refused("color", "1:2-1:7")]],
    ["a scene", `scene start\n  & color "red"\nend\n`, [refused("color", "1:4-1:9")]],
    ["a field's value", define("hero", 'x = color("red")'), [refused("color", "1:6-1:11")]],
    ["a value that goes on below", define("hero", "x = 1 +", '  color "red"'), [refused("color", "2:4-2:9")]],
    ["a list entry in a block", define("hero", "x {", '  color "red"', "}"), [refused("color", "2:4-2:9")]],
  ])("and a call keeps its error in %s", (_, text, expected) => {
    expect(problems(compilerOf(text)).filter((problem) => problem.includes("builtin-type-call"))).toEqual(expected);
  });

  describe.each(["hero", "character.hero", "style.mine"])("nor are the arms of an alternator on it, in `%s`", (head) => {
    const calls = (...lines: string[]) => problems(compilerOf(define(head, ...lines))).filter((problem) => problem.includes("builtin-type-call"));

    test.each([
      ['return queue | color("red") | 2 end'],
      ['queue | color("red") | color "blue" end'],
      ['1 + queue | color("red") | 2 end'],
      ['a.b = queue | color("red") | 2 end'],
      ["queue", '  | color("red")', "  | 2", "end"],
    ])("%s", (...lines) => {
      const at = lines.length + 1;
      expect(calls(...lines)).toEqual([]);
      expect(calls(...lines, "function paint()", '  return queue | color("red") | 2 end', "end")).toEqual([refused("color", `${at + 1}:19-${at + 1}:24`)]);
      expect(calls(...lines, 'x = queue | color("red") | 2 end')).toEqual([refused("color", `${at}:14-${at}:19`)]);
    });
  });

  test.each(["mood(helper())", 'mood "a" .. helper()', "return helper()"])("and a function it names is used: %s", (line) => {
    const text = `function helper()\n  return 1\nend\n${define("hero", line)}`;
    expect(problems(compilerOf(text)).filter((problem) => problem.includes("never used"))).toEqual([]);
  });

  test("and a local it reads is used", () => {
    const text = `function make()\n  local mood = 1\n  define hero {\n    mood "a" "b"\n  }\nend\n${SCENE}`;
    expect(problems(compilerOf(text))).toEqual([ignored("3:4-3:16"), "2 0:9-0:13 Function 'make' is never used; prefix with '_' to silence"]);
  });

  test.each(['x "c" "d"', "1 + 2"])("and a local that it reads below another line, `%s`, is used", (above) => {
    const text = `function make()\n  local mood = 1\n  define hero {\n    ${above}\n    mood "a" "b"\n  }\nend\n${SCENE}`;
    expect(problems(compilerOf(text)).filter((problem) => problem.includes("mood"))).toEqual([]);
  });

  test("and it reads no global that a local shadows", () => {
    const text = `function _use()\n  local mood = 1\n  print(mood)\nend\n${define("hero", 'mood "a" "b"')}`;
    expect(problems(compilerOf(text))).toEqual([ignored("5:2-5:14")]);
  });

  test("and the type checker does not check what it reads", async () => {
    const typed = async (line: string) => {
      const compiler = compilerOf(`define character.ann { name = "Ann" }\n${define("hero", line)}`);
      return listed((await withTypes(compiler, compiled(compiler))).program.diagnostics?.[MAIN]);
    };
    expect(await typed("return character.ann.nope .. 1")).toEqual([ignored("2:2-2:32")]);
    expect(await typed("x = character.ann.nope .. 1")).toContain(`2 2:20-2:24 ${coded("undeclared-key", { property: "nope", table: "ann" })}`);
  });

  test("and the type checker does not check the property of a scene's local that it reads", async () => {
    const lines = ["& local kept = character.ann", "define hero {", "  return kept.nope", "}", "Hi {kept.nope}."];
    const text = `define character.ann { name = "Ann" }\nscene start\n${lines.map((line) => `  ${line}\n`).join("")}end\n`;
    const compiler = compilerOf(text);
    const found = listed((await withTypes(compiler, compiled(compiler))).program.diagnostics?.[MAIN]);
    expect(found.filter((problem) => problem.includes("nope"))).toEqual([`2 6:11-6:15 ${coded("undeclared-key", { property: "nope", table: "ann" })}`]);
  });

  test("and the fast tier reports what the full compile does", () => {
    const text = define("hero", "return not a == b", "x = not a == b");
    const compiler = configured(new FastTierCompiler(), text);
    const full = problems(compiler);
    const tier = compiler.languageServerTier();
    tier.documents.add({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text } });
    const precedence = (list: string[]) => list.filter((problem) => problem.includes("is equivalent to"));
    expect(precedence(full)).toEqual([expect.stringContaining("2 2:6-2:16 ")]);
    expect(precedence(listed(tier.diagnostics(MAIN)!.diagnostics))).toEqual(precedence(full));
  });

  test.each(["hero", "character.hero"])("and an edit that makes it a field and back in `%s` reports what a cold compile does", (head) => {
    const line = define(head, 'color "red" "blue"');
    const field = define(head, 'color = "red" "blue"');
    const compiler = compilerOf(line);
    expect(problems(compiler)).toEqual([ignored("1:2-1:20")]);
    const edit = (version: number, to: number, text: string) => {
      const range = { start: { line: 1, character: 8 }, end: { line: 1, character: to } };
      compiler.updateDocument({ textDocument: { uri: MAIN, version }, contentChanges: [{ range, text }] });
      return problems(compiler);
    };
    expect(edit(2, 8, "= ")).toEqual(problems(compilerOf(field)));
    expect(edit(3, 10, "")).toEqual([ignored("1:2-1:20")]);
  });
});
