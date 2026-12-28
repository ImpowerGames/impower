import { describe, expect, test } from "vitest";
import { testCompiler } from "../engineUnderTest";
import { compileTyped } from "../typecheck/compiledTypes";
import { coded, reportText } from "../reportText";

const MAIN = "file:///project/main.sd";

const inFunction = (...body: string[]) =>
  ["function f()", ...body.map((line) => `  ${line}`), "end", "scene start", "  & f()", "end", ""].join("\n");

const scene = (...body: string[]) => ["scene start", ...body.map((line) => `  ${line}`), "end", ""].join("\n");

const reported = async (text: string): Promise<string[]> => {
  const compiler = testCompiler();
  compiler.configure({
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", version: 1, languageId: "sparkdown", text }],
  } as any);
  const lines = text.split("\n");
  return ((await compileTyped(compiler, MAIN)).program.diagnostics?.[MAIN] ?? [])
    .map(({ code, data, range: { start, end }, severity, message }) => {
      const on = start.line === end.line ? lines[start.line]!.slice(start.character, end.character) : "...";
      return {
        start,
        text: `${start.line}:${start.character}-${end.line}:${end.character} ${on} | ${severity} | ${
          reportText({ code, message, data })
        }`,
      };
    })
    .sort((a, b) => a.start.line - b.start.line || a.start.character - b.start.character || (a.text < b.text ? -1 : 1))
    .map(({ text: line }) => line);
};

const CONTINUES =
  "continues the line before it, which does not end in a value it can continue. Join it to the value it continues.";
const INCOMPLETE = "Incomplete statement: expected assignment or a function call";
const global = (name: string) => `Unknown global '${name}'; consider assigning to it first`;
const variable = (name: string) => coded("unresolved-variable", { name });
const expected = (got: string) => `Expected identifier when parsing expression, got '${got}'`;

const ROWS: [string, string, string[]][] = [
  [
    "`// note` on the first line of a function",
    inFunction("// note", "print(1)"),
    [`1:2-1:9 // note | 1 | \`// note\` ${CONTINUES}`, `1:5-1:9 note | 2 | ${global("note")}`],
  ],
  [
    "`// note` after a call",
    inFunction('print("hi") // note'),
    [
      `1:14-1:16 // | 1 | ${expected("//")}`,
      `1:17-1:21 note | 1 | ${INCOMPLETE}`,
      `1:17-1:21 note | 2 | ${global("note")}`,
    ],
  ],
  [
    "`// tweak later` after a value",
    inFunction("local x = 1 // tweak later", "print(x)"),
    [
      `1:17-1:22 tweak | 2 | ${variable("tweak")}`,
      `1:23-1:28 later | 1 | ${INCOMPLETE}`,
      `1:23-1:28 later | 2 | ${global("later")}`,
    ],
  ],
  [
    "`// TODO: fix` after a value",
    inFunction("local x = 1 // TODO: fix", "print(x)"),
    [
      `1:17-1:21 TODO | 2 | ${global("TODO")}`,
      "1:17-1:26 TODO: fix | 1 | Expected function call arguments after '('",
    ],
  ],
  [
    "`// x = 2` on the line after a value",
    inFunction("local x = 1", "// x = 2", "print(x)"),
    [`2:5-2:6 x | 2 | ${global("x")}`, `2:7-2:8 = | 1 | ${expected("=")}`],
  ],
  [
    "`// b = 2,` inside a table",
    inFunction("local t = {", "  a = 1,", "  // b = 2,", "  c = 3,", "}", "print(t)"),
    [
      `3:4-3:12 // b = 2 | 1 | \`// b = 2\` ${CONTINUES}`,
      `3:7-3:8 b | 2 | ${global("b")}`,
      `4:4-4:5 c | 2 | ${global("c")}`,
      `4:6-4:7 = | 1 | ${expected("=")}`,
      `5:2-5:3 } | 1 | ${expected("}")}`,
    ],
  ],
  [
    "`// tweak` after a value",
    inFunction("local x = 1 // tweak", "print(x)"),
    [`1:17-1:22 tweak | 2 | ${variable("tweak")}`],
  ],
  [
    "`// note` on the line after a value",
    inFunction("local x = 1", "// note", "print(x)"),
    [`2:5-2:9 note | 2 | ${variable("note")}`],
  ],
  [
    "`// note` after an `&` statement",
    `store x = 1\n${scene("& x = 1 // note", "{x}")}`,
    [`2:13-2:17 note | 2 | ${variable("note")}`],
  ],
  [
    "`// note` after a `store`",
    `store x = 1 // note\n${scene("{x}")}`,
    [
      "0:10-0:19 1 // note | 1 | This starting value raised an error when it ran: attempt to perform arithmetic (idiv) on number and nil",
      `0:15-0:19 note | 2 | ${variable("note")}`,
    ],
  ],
  [
    "`// note` after a `define` field",
    `define character.hero {\n  name = "Hero" // note\n}\n${scene("Hello.")}`,
    [
      '1:9-1:23 "Hero" // note | 1 | Initial value must be a number, string, boolean, or reference',
      `1:19-1:23 note | 2 | ${variable("note")}`,
    ],
  ],
  [
    "`// note` in an interpolation",
    `store x = 1\n${scene("Half is {x // note}.")}`,
    [`2:16-2:20 note | 2 | ${variable("note")}`],
  ],
  ["`7 // 2`", inFunction("local half = 7 // 2", "print(half)"), []],
  ["`a // b`", inFunction("local a = 1", "local b = 2", "local x = a // b", "print(x)"), []],
  ["`// b` on the line after `a`", inFunction("local a = 1", "local b = 2", "local x = a", "// b", "print(x)"), []],
];

describe("what a `//` in Luau code reports (#3153)", { timeout: 600000 }, () => {
  test.each(ROWS)("%s", async (_, text, diagnostics) => {
    expect(await reported(text)).toEqual(diagnostics);
  });
});
