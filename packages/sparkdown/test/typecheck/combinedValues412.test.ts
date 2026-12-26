import { describe, expect, test } from "vitest";
import { lines } from "./undeclaredPropertyReports";
import { reports, SCENE, wrong } from "./typeReports";

const LIMIT = 240_000;

const STORES = lines("store opt: number? = nil", "store flag = true", "store word = \"w\"");
const KIND = lines("define hero {", "  stats {", "    strength = 3", "    ready = true", '    name = "n"', "    list = { 1 }", "  }", "}");

const block = (...body: string[]) => lines("  stats {", ...body.map((line) => `    ${line}`), "  }");

const definitions = (values: readonly string[], body: (value: string) => string) => values.map((value, at) => lines(`define hero.a${at} {`, body(value), "}")).join("");

const PLACES: [string, string, (value: string) => string][] = [
  ["a block of the kind's", KIND, (value) => block(`strength = ${value}`)],
  ["a branch of an `if`", KIND, (value) => block(`strength = if flag then (${value}) else 3`)],
  ["a list", KIND, (value) => block(`list = { 2, ${value} }`)],
  ["a new name under the block's own `...: number`", KIND, (value) => block("...: number", `agility = ${value}`)],
  ["a list under the block's own `...: { number }`", KIND, (value) => block("...: { number }", `agility = { 2, ${value} }`)],
  ["a branch under the block's own `...: number`", KIND, (value) => block("...: number", `agility = if flag then ${value} else 3`)],
  ["a property with its own type", KIND, (value) => block(`declare agility: number = ${value}`)],
];

describe("a value made of others is taken as a whole (I-412)", { timeout: LIMIT }, () => {
  const NUMBERS = ["opt or 2", "true and 1 or 2", '"a" and 1 or 2', "flag and 1 or 2", "false or 2", "(if flag then 1 else nil) or 2", "((flag and 1) or (2))", "2 :: number", "-2", "(2)", "#word", "1 + 2", "opt == nil and 1 or 2"];
  const TEXTS = ['flag and "a" or "b"', '(flag and "a") or ("b")', '"a" :: string', 'word .. "b"'];
  const TRUTHS = ["not flag", "1 < 2", "flag == true", "flag and true or false"];

  test.each(PLACES)("a number, however it is made, fits in %s", async (_, kind, body) => {
    expect(await reports(STORES + kind + definitions(NUMBERS, body) + SCENE)).toEqual([]);
  });

  test.each(PLACES)("a wrong one has one warning in %s", async (_, kind, body) => {
    const values = [...TEXTS, ...TRUTHS];
    const withoutFound = (report: string) => report.replace(/, but got .*/, "");
    expect((await reports(STORES + kind + definitions(values, body) + SCENE)).map(withoutFound)).toEqual(values.map((value) => `${value}: Expected this to be 'number'`));
    expect(await reports(STORES + kind + definitions(['("a")'], body) + SCENE)).toEqual([wrong('"a"', "number", "string")]);
    const [found, ...others] = await reports(STORES + kind + definitions(['(if flag then "a" else nil) or "b"'], body) + SCENE);
    expect(found).toMatch(/^\(if flag then "a" else nil\) or "b": Expected this to be 'number', but got /);
    expect(others).toEqual([]);
  });

  test("a property outside a block takes none of these, and says only that", async () => {
    const refused = (value: string) => `severity 1 ${value}: Initial value must be a number, string, boolean, or reference`;
    const values = ["flag and 1 or 2", 'flag and "a" or "b"'];
    expect(await reports(STORES + lines("define hero {", "  strength: number = 3", "}") + definitions(values, (value) => `  strength = ${value}`) + SCENE)).toEqual(values.map(refused));
  });

  test("each value is held to the type of its own property", async () => {
    const fitting = definitions(TRUTHS, (value) => block(`ready = ${value}`)) + lines("define hero.b {", block('name = flag and "a" or "b"'), "}", "define hero.c {", block('name = word .. "b"'), "}");
    expect(await reports(STORES + KIND + fitting + SCENE)).toEqual([]);
  });

  test("a value that may be nil keeps the kind's default, and is wrong where a type is written", async () => {
    const values = ["flag and 1 or nil", "if flag then 1 else nil"];
    expect(await reports(STORES + KIND + definitions(values, (value) => block(`strength = ${value}`)) + SCENE)).toEqual([]);
    expect(await reports(STORES + KIND + definitions(["flag and 1 or nil"], (value) => block("...: number", `agility = ${value}`)) + SCENE)).toEqual([`${wrong("flag and 1 or nil", "number", "number?")}; `]);
  });
});
