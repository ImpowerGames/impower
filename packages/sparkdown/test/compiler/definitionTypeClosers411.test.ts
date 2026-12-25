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
});

test("a closer that ends the definition on the property's line still ends it (I-411)", async () => {
  const { reports } = await read("define foe { hp: number = 1 }\ndefine imp { sizes: { number } = { 1 } }\n", "define gadget.mine {", ["ring = 1"]);
  expect(reports).toEqual([]);
});
