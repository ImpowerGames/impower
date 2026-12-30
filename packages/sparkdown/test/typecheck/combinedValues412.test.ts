import { describe, expect, test } from "vitest";
import { askSparkdown, readFresh } from "./luauCompletions";
import { lines } from "./undeclaredPropertyReports";
import { reports, SCENE, wrong } from "./typeReports";
import { coded } from "../reportText";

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
    const refused = (value: string) => `severity 1 ${value}: ${coded("unreadable-property-value")}`;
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

  const MARKS: [string, string[]][] = [
    ["against the kind's type", []],
    ["under the block's own `...: Type`", ["...: number"]],
  ];
  const POSITIVE = lines("function positive(n: number): boolean", "  return n > 0", "end");

  test.each(MARKS)("text with a value in it, a call on each side, a comment inside and a sum, %s", async (_, mark) => {
    const name = mark.length > 0 ? "agility" : "strength";
    const one = async (first: string, ...rest: string[]) =>
      (await reports(STORES + KIND + POSITIVE + lines("define hero.a {", block(...mark, `${name} = ${first}`, ...rest), "}") + SCENE)).filter((report) => !report.startsWith("severity"));
    expect(await one("positive(1) and 2 or 3")).toEqual([]);
    expect(await one("flag and -- why", "  1 or 2")).toEqual([]);
    expect(await one("(flag and 1 or 2) + 1")).toEqual([]);
    expect(await one("positive(1) and positive(2)")).toEqual([wrong("positive(1) and positive(2)", "number", "boolean")]);
    expect(await one('positive("x") and 2 or 3')).toEqual([wrong('"x"', "number", "string")]);
    const text = await one('flag and `a{word}` or "b"');
    expect(text).toHaveLength(1);
    expect(text[0]).toMatch(/^flag and `a\{word\}` or "b": Expected this to be 'number', but got /);
  });

  test("text with a value in it fits text", async () => {
    const text = 'flag and `a{word}` or "b"';
    expect(await reports(STORES + KIND + lines("define hero.a {", block(`name = ${text}`), "}") + SCENE)).toEqual([]);
    expect(await reports(STORES + KIND + lines("define hero.a {", block("...: string", `title = ${text}`), "}") + SCENE)).toEqual([]);
  });

  test.each(MARKS)("one with a syntax error has only that error, %s", async (_, mark) => {
    const found = await reports(STORES + KIND + lines("define hero.a {", block(...mark, `${mark.length > 0 ? "agility" : "strength"} = flag and 1 or`), "}") + SCENE);
    expect(found).toEqual(["severity 1 }: Expected identifier when parsing expression, got '}'"]);
  });

  test("the editor still finds the names in it", async () => {
    const at = (value: string) => STORES + KIND + lines("define hero.a {", block("...: number", `agility = ${value}`), "}") + SCENE;
    const type = async (value: string) => (await readFresh(at(value))).type;
    expect(await type("op¦t or 2")).toEqual(await type("op¦t"));
    expect(await type("op¦t or 2")).toMatchObject({ status: "ok", type: "number?", range: { start: { character: 14 }, end: { character: 17 } } });
    expect(await type("(flag and op¦t) or 2")).toMatchObject({ status: "ok", type: "number?", range: { start: { character: 24 }, end: { character: 27 } } });
    expect(await type("opt or 2 + wo¦rd")).toMatchObject({ status: "ok", type: "string" });
    expect(await askSparkdown(at("op¦ or 2"))).toEqual(await askSparkdown(at("op¦")));
  });
});
