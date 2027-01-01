import { describe, expect, test } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { compileScript, errorsOf, MAIN_URI, programCompiler } from "../program/programHarness";
import { compareEngines } from "./scopeEquality";

const got = (token: string) => `Expected identifier when parsing expression, got '${token}'`;

const STORY = "scene start\n  Hello.\n  done\nend\n";
const DEFINES = {
  gadget: (body: string) => `define gadget.lamp {\n${body}  y = 2\n}\ndefine gadget {\n  y = 0\n}\n${STORY}`,
  style: (body: string) => `define style.lamp {\n${body}  y = 2\n}\n${STORY}`,
};

const fieldsOf = (program: SparkProgram, kind: string) => {
  const lamp = (program.context as Record<string, Record<string, object>> | undefined)?.[kind]?.["lamp"] ?? {};
  return Object.fromEntries(
    Object.entries(lamp)
      .filter(([key]) => !key.startsWith("$"))
      .map(([key, value]) => [key, String(value)]),
  );
};

const REPEATED: [name: string, body: string, line: number, token: string][] = [
  ["on the same line", "  x = = 5\n", 1, "="],
  ["indented further", "  x =\n    = 5\n", 2, "="],
  ["at the line's own indent", "  x =\n  = 5\n", 2, "="],
  ["in column 0", "  x =\n= 5\n", 2, "="],
  ["after a comment and a blank line", "  x = -- note\n\n  = 5\n", 3, "="],
  ["before a table", "  x =\n  = { 1 }\n", 2, "="],
  ["without a value", "  x =\n  =\n", 2, "="],
  ["after a bracketed key", '  ["x"] =\n  = 5\n', 2, "="],
  ["after a parenthesised key", "  (x) =\n  = 5\n", 2, "="],
  ["a compound operator on the same line", "  x = += 5\n", 1, "+="],
  ["a compound operator in column 0", "  x =\n+= 5\n", 2, "+="],
  ["a compound operator before a line break", "  x =\n  +=\n  5\n", 2, "+="],
  ...["+=", "-=", "*=", "/=", "\\=", "%=", "^=", "..="].map(
    (token): [string, string, number, string] => [`\`${token}\` on the next line`, `  x =\n    ${token} 5\n`, 2, token],
  ),
];

const VALID: [name: string, body: string, fields: Record<string, string>][] = [
  ["a value on the next line", "  x =\n    5\n", { x: "5", y: "2" }],
  ["a value in column 0", "  x =\n5\n", { x: "5", y: "2" }],
  ["a value after a comment", "  x = -- note\n\n    5\n", { x: "5", y: "2" }],
];

describe.each(Object.entries(DEFINES))("a second assignment operator in a %s define (I-3980)", (kind, define) => {
  test.each(REPEATED)("%s is reported and stores nothing", (_name, body, line, token) => {
    const { program } = compileScript(define(body));
    expect(errorsOf(program)).toEqual([[line, got(token)]]);
    expect(fieldsOf(program, kind)).toEqual({ y: "2" });
  });

  test.each(VALID)("%s is stored", (_name, body, fields) => {
    const { program } = compileScript(define(body));
    expect(errorsOf(program)).toEqual([]);
    expect(fieldsOf(program, kind)).toEqual(fields);
  });

  test("an unfinished property keeps the next one", () => {
    const { program } = compileScript(define("  x =\n"));
    expect(errorsOf(program)).toEqual([[1, got("y")]]);
    expect(fieldsOf(program, kind)).toEqual({ y: "2" });
  });

  test("a repeat in a nested block leaves the block's other fields", () => {
    const { program } = compileScript(define("  inner {\n    x =\n    = 5\n    z = 3\n  }\n"));
    expect(errorsOf(program)).toEqual([[3, got("=")]]);
    const lamp = (program.context as Record<string, Record<string, Record<string, object>>>)[kind]!["lamp"]!;
    expect(Object.keys(lamp["inner"]!)).toEqual(["z"]);
  });
});

test("typing the second operator reports it, and deleting it stores the value again", () => {
  const { compiler, compile } = programCompiler({ [MAIN_URI]: DEFINES.gadget("  x =\n  5\n") });
  const reading = () => {
    const { program } = compile();
    return [errorsOf(program), fieldsOf(program, "gadget")];
  };
  const stored = [[], { x: "5", y: "2" }];
  const start = { line: 2, character: 2 };
  expect(reading()).toEqual(stored);
  compiler.updateDocument({
    textDocument: { uri: MAIN_URI, version: 2 },
    contentChanges: [{ range: { start, end: start }, text: "= " }],
  });
  expect(reading()).toEqual([[[2, got("=")]], { y: "2" }]);
  compiler.updateDocument({
    textDocument: { uri: MAIN_URI, version: 3 },
    contentChanges: [{ range: { start, end: { line: 2, character: 4 } }, text: "" }],
  });
  expect(reading()).toEqual(stored);
});

test.each(REPEATED)("both grammar engines read an operator %s alike", async (_name, body) => {
  expect(await compareEngines(DEFINES.gadget(body))).toEqual([]);
});

test.each([
  ["a doubled `=`", "= = 5", "="],
  ["a compound operator after `=`", "= += 5", "+="],
])("a story line's assignment with %s is reported, and both grammar engines read it alike", async (_name, value, token) => {
  const source = `scene start\n  & local x ${value}\n  Hello.\n  done\nend\n`;
  expect(errorsOf(compileScript(source).program)).toEqual([[1, got(token)]]);
  expect(await compareEngines(source)).toEqual([]);
});

test("an operator between a name and a table is reported, and the program is still made", () => {
  const { program } = compileScript(DEFINES.style("  x = other = { a = 1 }\n"));
  expect(errorsOf(program)).toEqual([[1, got("=")]]);
  expect(fieldsOf(program, "style")).toEqual({ y: "2" });
  expect(program.chunks == null).toBe(false);
});

test.each(["  += 5", "+= 5"])("a compound operator on the line after a finished value leaves the value: %j", (line) => {
  const { program } = compileScript(DEFINES.gadget(`  x = 1\n${line}\n`));
  expect(errorsOf(program).map(([at]) => at)).toEqual([2]);
  expect(fieldsOf(program, "gadget")).toEqual({ x: "1", y: "2" });
});
