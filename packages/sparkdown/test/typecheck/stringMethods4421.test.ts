import { describe, expect, test } from "vitest";
import { STDLIB_SIGNATURES } from "../../src/program/stdlib/StdLibSignatures";
import { METHOD_DISPATCH } from "../../src/ts-vm/MethodDispatch";
import { StringValue } from "../../src/ts-vm/Value";
import { luauCompletions } from "./luauCompletions";
import { inScene, reports, SCENE, STRICT, wrong } from "./typeReports";
import { lines } from "./undeclaredPropertyReports";
import { coded } from "../reportText";

const LIMIT = 240_000;
const MODES = ["", STRICT];

const METHODS = ["trim()", "trimstart()", "trimend()", 'startswith("a")', 'endswith("a")', 'contains("a")', "padstart(5)", 'padstart(5, "-")', "padend(5)", 'padend(5, "-")', "at(1)"].map((call) => `s:${call}`);
const FUNCTIONS = ["trim(s)", "trimstart(s)", "trimend(s)", 'startswith(s, "a")', 'endswith(s, "a")', 'contains(s, "a")'].map((call) => `string.${call}`);
const CALLS = [...METHODS, ...FUNCTIONS];

const printed = (call: string) => `print(${call})`;
const inFunction = (header: string, ...body: string[]) => lines(header, ...body.map((line) => `  ${line}`), "end") + SCENE;

describe("the checker's string methods are the runtime's (I-4421)", { timeout: LIMIT }, () => {
  const takesString = (name: string): boolean => {
    try {
      METHOD_DISPATCH[name]!([new StringValue("a")]);
    } catch (error) {
      return !String(error).includes("expected receiver to be a table");
    }
    return true;
  };
  const library = [...STDLIB_SIGNATURES.keys()].filter((name) => name.startsWith("string.")).map((name) => name.slice("string.".length));
  const methods = Object.keys(METHOD_DISPATCH).filter(takesString);
  const offered = async (marked: string) => Object.keys((await luauCompletions(marked)).entries).sort();

  test("a string has each method that the story runs on it, and no other", async () => {
    expect(methods).toContain("padstart");
    expect(methods).not.toContain("keys");
    expect(await offered('local s = "a"\nlocal t = s:¦')).toEqual([...new Set([...methods, ...library])].sort());
  });

  test("the library has each function that the runtime has, and no other", async () => {
    expect(await offered("local t = string.¦")).toEqual(library.sort());
  });
});

describe("a call of a string method that Luau lacks (I-4421)", { timeout: LIMIT }, () => {
  test.each<[string, (calls: string[]) => string]>([
    ["a line of a scene", (calls) => inScene('& local s = " a,a "', ...calls.map((call) => `& ${printed(call)}`))],
    ["a function", (calls) => inFunction("function show()", 'local s = " a,a "', ...calls.map(printed))],
    ["a parameter", (calls) => inFunction("function show(s: string)", ...calls.map(printed))],
    ["one of two words", (calls) => inFunction('function show(s: "a" | "b")', ...calls.map(printed))],
    ["a value that is not nil here", (calls) => inFunction("function show(s: string?)", "if s then", ...calls.map(printed), "end")],
    ["a story line", (calls) => lines('store s = " a,a "') + inScene(...calls.map((call) => `Value {${call}}.`))],
    ["a condition", (calls) => lines('store s = " a,a "') + inScene(...calls.flatMap((call) => [`if ${call} then`, "  A coin.", "end"]))],
    [
      "a definition's function",
      (calls) => lines("define item {", ...calls.map((call, i) => `  use${i} = function(s: string) return ${call} end`), "}") + SCENE,
    ],
  ])("in %s says nothing in either mode", async (_, script) => {
    for (const mode of MODES) expect(await reports(mode + script(CALLS))).toEqual([]);
  });

  test("a property of a definition has them, and takes what they give", async () => {
    const kind = lines("define item {", '  name = ""', "  sharpness = 1", "}", "define item.sword {", '  name = " a "', "}");
    const uses = inScene("& item.sword.name = item.sword.name:trim()", "& local made = new item({ name = item.sword.name:padend(5) })", "{made.name:trimend()} {item.sword.name:at(1)}");
    for (const mode of MODES) expect(await reports(mode + kind + uses)).toEqual([]);
    expect(await reports(STRICT + kind + inScene("& item.sword.sharpness = item.sword.name:trim()"))).toEqual([wrong("item.sword.name:trim()", "number", "string")]);
  });

  test.each<[string, string, string, string]>([
    ["trim()", "number", "string", "string"],
    ["trimstart()", "number", "string", "string"],
    ["trimend()", "number", "string", "string"],
    ["padstart(5)", "number", "string", "string"],
    ["padend(5)", "number", "string", "string"],
    ['startswith("a")', "string", "boolean", "boolean"],
    ['endswith("a")', "string", "boolean", "boolean"],
    ['contains("a")', "string", "boolean", "boolean"],
    ["at(1)", "string", "string?", "string?"],
  ])("s:%s given to a %s is a mistake, since it is a %s", async (call, other, found, own) => {
    const given = (type: string) => reports(STRICT + inFunction("function show(s: string)", `local value: ${type} = s:${call}`, "print(value)"));
    expect(await given(other)).toEqual([expect.stringContaining(wrong(`s:${call}`, other, found))]);
    expect(await given(own)).toEqual([]);
  });
});

describe("a mistake in a call of a string method (I-4421)", { timeout: LIMIT }, () => {
  const said = (mode: string, call: string) => reports(mode + inFunction("function show(s: string)", printed(call)));
  const count = (name: string, takes: string, given: string) => `${name}: Argument count mismatch. Function expects ${takes}, but ${given}`;
  const noPath = (name: string) => `${name}: ${coded("unresolved-path", { path: name })}`;

  test.each<[string, string]>([
    ["s:trimm()", "s:trimm: Type 'string' does not have key 'trimm'"],
    ["s:trim(1)", count("s:trim", "1 argument", "2 are specified")],
    ["s:startswith(1)", wrong("1", "string", "number")],
    ["s:contains()", count("s:contains", "2 arguments", "only 1 is specified")],
    ['s:padstart("a")', wrong('"a"', "number", "string")],
    ["s:padend(5, 1)", wrong("1", "string?", "number")],
    ['s:at("a")', wrong('"a"', "number", "string")],
    ["string.endswith(s, 1)", wrong("1", "string", "number")],
    ['s:rep("a")', wrong('"a"', "number", "string")],
  ])("%s is reported in strict", async (call, message) => {
    expect(await said(STRICT, call)).toEqual([message]);
  });

  test.each(["s:upper()", "s:trim()", "string.trim(s)"])("%s given to a function that takes a number is reported in the default mode", async (call) => {
    expect(await said("", `math.floor(${call})`)).toEqual([`${call}: the function 'math.floor' expects to get a number as its 1st argument, but is being given a string`]);
  });

  test.each(["s:trim(1)", "s:contains()", 's:padstart("a")', 's:at("a")'])("%s is not reported in the default mode", async (call) => {
    expect(await said("", call)).toEqual([]);
  });

  test.each(["string.padstart(s, 5)", "string.padend(s, 5)", "string.at(s, 1)", "string.trimm(s)"])("%s names no function in either mode", async (call) => {
    for (const mode of MODES) expect(await said(mode, call)).toEqual([noPath(call.slice(0, call.indexOf("(")))]);
  });
});
