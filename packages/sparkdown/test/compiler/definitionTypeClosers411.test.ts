import { describe, expect, test, vi } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { UNKNOWN_PROPERTY_CODE } from "../../src/compiler/types/diagnosticTypes";
import { compileTyped } from "../typecheck/compiledTypes";
import { expectIncrementalEqualsCold } from "./defineReadings";

vi.setConfig({ testTimeout: 60000 });

const MAIN = "inmemory:///main.sd";
const KIND = "define gadget {\n  ring = 0\n  power = 0\n}\n";
const SCENE = "scene start\n  A coin.\nend\n";

const FORMS = [
  ["a named definition", "", "define gadget.mine {"],
  ["a kind", "", "define mine {"],
  ["an `override`", "define gadget.mine {\n  ring = 5\n}\n", "override gadget.mine {"],
] as const;

async function read(before: string, header: string, lines: string[]) {
  const above = KIND + SCENE + before;
  const text = `${above}${header}\n${lines.map((line) => `  ${line}\n`).join("")}}\n`;
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
  const { program } = await compileTyped(compiler, MAIN);
  const context = program.context as Record<string, Record<string, Record<string, unknown>>>;
  const fields = header.includes("gadget") ? context?.["gadget"]?.["mine"] : context?.["mine"]?.["$default"];
  const first = above.split("\n").length - 1;
  const reports = (program.diagnostics?.[MAIN] ?? [])
    .filter(({ code }) => code !== UNKNOWN_PROPERTY_CODE)
    .map(({ range: { start, end }, message }) => `${start.line - first}:${start.character}-${end.character} ${typeof message === "string" ? message : message.value}`);
  return { text, fields, reports };
}

const stray = (at: string, closer: string) => `${at} Expected identifier when parsing expression, got '${closer}'`;
const mismatch = (at: string, expected: string, found: string) => `${at} Expected this to be '${expected}', but got '${found}'`;

describe.each(FORMS)("a stray closer beside a property's type in %s (I-411)", (_form, before, header) => {
  describe.each([")", "]"])("`%s`", (closer) => {
    test.each<[string, string, string[], Record<string, unknown>]>([
      ["after the value", `hp: number = 10${closer}`, [stray("1:17-18", closer)], { hp: 10 }],
      ["after a value of another type", `hp: number = "x"${closer}`, [mismatch("1:15-18", "number", "string"), stray("1:18-19", closer)], { hp: "x" }],
      ["after the type", `hp: number${closer} = 10`, [stray("1:12-13", closer)], {}],
      ["after a type in brackets", `hp: (number)${closer} = 10`, [stray("1:14-15", closer)], {}],
      [
        "inside a table type",
        `hp: { a: number${closer} } = { a = 1 }`,
        [`1:17-18 Expected '}' (to close '{' at column 7), got '${closer}'`],
        { hp: { a: 1 } },
      ],
    ])("%s is reported once, and the lines below keep their values and types", async (_name, line, expected, kept) => {
      const { text, fields, reports } = await read(before, header, [line, 'size: number = "y"', "ring = 1"]);
      expect(reports.sort()).toEqual([...expected, mismatch("2:17-20", "number", "string")].sort());
      expect(fields).toMatchObject({ ...kept, size: "y", ring: 1 });
      expect(fields).not.toHaveProperty("a");
      if (!("hp" in kept)) expect(fields).not.toHaveProperty("hp");
      expectIncrementalEqualsCold(text);
    });
  });

  test.each<[string, string, string]>([
    ["`)` in a table type", "hp: { a: number) } = { a = 1 }", "1:17-18 { 7 )"],
    ["`]` in a table type", "hp: { a: number] } = { a = 1 }", "1:17-18 { 7 ]"],
    ["`>` in a table type", "hp: { a: number> } = { a = 1 }", "1:17-18 { 7 >"],
    ["`]` in parentheses", "hp: (number]) = 10", "1:13-14 ( 7 ]"],
    ["`}` in parentheses", "hp: (number}) = 10", "1:13-14 ( 7 }"],
    ["`>` in parentheses", "hp: (number>) = 10", "1:13-14 ( 7 >"],
    ["`}` in a function's parameters", "hp: (number, string}) -> number = 10", "1:21-22 ( 7 }"],
    ["`}` after a function's first parameter", "hp: (number}, string) -> number = 10", "1:13-14 ( 7 }"],
    ["`]` after a function's first named parameter", "hp: (a: number], b: string) -> number = 10", "1:16-17 ( 7 ]"],
    ["`>` after a function's first parameter", "hp: (number>, string) -> number = 10", "1:13-14 ( 7 >"],
    ["`)` in an index", "hp: { [string)]: number } = {}", "1:15-16 [ 9 )"],
    ["`}` in an index", "hp: { [string}]: number } = {}", "1:15-16 [ 9 }"],
    ["`>` in an index", "hp: { [string>]: number } = {}", "1:15-16 [ 9 >"],
    ["`)` in type arguments", "hp: Box<number)> = 10", "1:16-17 < 10 )"],
    ["`]` in type arguments", "hp: Box<number]> = 10", "1:16-17 < 10 ]"],
    ["`}` in type arguments", "hp: Box<number}> = 10", "1:16-17 < 10 }"],
    ["`)` in a function's generics", "hp: <T)>(T) -> T = 10", "1:8-9 < 7 )"],
    ["two in a row in a table type", "hp: { a: number)) } = { a = 1 }", "1:17-18 { 7 )"],
    ["two in different fields of a table type", 'hp: { a: number), b: string] } = { a = 1, b = "b" }', "1:17-18 { 7 )"],
    ["two in parentheses", "hp: (number]}) = 10", "1:13-14 ( 7 ]"],
    ["two after different parameters", "hp: (number}, string], boolean) -> number = 10", "1:13-14 ( 7 }"],
    ["two in an index", "hp: { [string)}]: number } = {}", "1:15-16 [ 9 )"],
    ["two in different type arguments", "hp: Map<string), number)> = 10", "1:16-17 < 10 )"],
  ])("%s: one report at the first, and the value and the lines below are kept", async (_name, line, expected) => {
    const [at, opener, column, got] = expected.split(" ");
    const closer = { "{": "}", "(": ")", "[": "]", "<": ">" }[opener!];
    const { text, fields, reports } = await read(before, header, [line, 'size: number = "y"', "ring = 1"]);
    expect(reports.filter((report) => !report.includes("Unknown type")).sort()).toEqual([
      `${at} Expected '${closer}' (to close '${opener}' at column ${column}), got '${got}'`,
      mismatch("2:17-20", "number", "string"),
    ]);
    expect(fields).toMatchObject({ size: "y", ring: 1 });
    expect(fields).toHaveProperty("hp");
    expectIncrementalEqualsCold(text);
  });

  test("a line that has no value yet has its own report beside the closer's, and the lines below are kept", async () => {
    const { fields, reports } = await read(before, header, ["hp: { a: number)", 'size: number = "y"', "ring = 1"]);
    expect(reports.sort()).toEqual([
      stray("1:17-18", ")"),
      "1:2-17 Nothing is set here. Write `hp: { a: number = …`.",
      mismatch("2:17-20", "number", "string"),
    ]);
    expect(fields).toMatchObject({ size: "y", ring: 1 });
  });
});

test("a closer that ends the definition on the property's line still ends it (I-411)", async () => {
  const { reports } = await read("define foe { hp: number = 1 }\ndefine imp { sizes: { number } = { 1 } }\n", "define gadget.mine {", ["ring = 1"]);
  expect(reports).toEqual([]);
});

test.each([
  ["a style's property", "define style.mine {", 'color: number) = "red"', "1:15-16"],
  ["a style's property in an `override`", "override style {", 'color: number) = "red"', "1:15-16"],
  ["a block of an animation", "define animation.mine {", "timing: number) = 1", "1:16-17"],
])("a stray closer before the `=` of %s is the one report (I-411)", async (_name, header, line, at) => {
  const { reports } = await read("", header, [line]);
  expect(reports).toEqual([stray(at, ")")]);
});
