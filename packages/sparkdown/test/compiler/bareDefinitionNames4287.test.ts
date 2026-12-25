import { describe, expect, test } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { MAIN_URI, programCompiler } from "../program/programHarness";
import { compileTyped } from "../typecheck/compiledTypes";

const OTHER_URI = "inmemory:///other.sd";

const typesOf = (program: SparkProgram): string[] =>
  (program.diagnostics?.[MAIN_URI] ?? [])
    .filter(({ origin }) => origin === "types")
    .map(({ range: { start }, message }) => `${start.line}: ${typeof message === "string" ? message : message.value}`);

const typeWarnings = async (text: string, others: Record<string, string> = {}): Promise<string[]> => {
  const { compiler } = programCompiler({ [MAIN_URI]: text, ...others });
  return typesOf((await compileTyped(compiler, MAIN_URI)).program);
};

const lineOf = (text: string, needle: string) => text.slice(0, text.indexOf(needle)).split("\n").length - 1;
const unknown = (text: string, needle: string, name: string) =>
  `${lineOf(text, needle)}: Unknown global '${name}'; consider assigning to it first`;

const THING = 'define character.thing {\n  name = "T"\n}\n';
const scene = (body: string) => `scene start\n  local g = function()\n    ${body}\n  end\n  & local v = g()\n  Got {v == nil}.\nend\n`;
const READ = scene("return thing");

describe.each([
  ["nonstrict", ""],
  ["strict", "---\ntypecheck: strict\n---\n"],
])("a definition of a kind gives its bare name no value in %s", (_mode, header) => {
  test("when it is at the top level", async () => {
    const text = header + THING + READ;
    expect(await typeWarnings(text)).toEqual([unknown(text, "return thing", "thing")]);
  });

  test("when it is in a function", async () => {
    const text = `${header}function h()\n${THING}end\n${READ}`;
    expect(await typeWarnings(text)).toEqual([unknown(text, "return thing", "thing")]);
  });

  test("when it is in another file", async () => {
    const text = header + READ;
    expect(await typeWarnings(text, { [OTHER_URI]: THING })).toEqual([unknown(text, "return thing", "thing")]);
  });
});

test.each([
  ["its path", THING + scene("return character.thing")],
  ["its bare name as a type", THING + scene("local v: thing = character.thing\n    return v")],
  ["its bare name as a type, when it is in a function", `function h()\n${THING}end\n${scene("local v: thing = character.thing\n    return v")}`],
  ["a definition without a kind", `define thing {\n  name = "T"\n}\n${READ}`],
  ["a definition without a kind beside one of a kind", `define thing {\n  name = "A"\n}\n${THING}${READ}`],
  ["a store of the same name", `store thing = 1\n${THING}${READ}`],
  ["a scene of the same name", `${THING}${READ}scene thing\n  Hi.\nend\n`],
  ["a definition without a kind in a function value", scene('define thing {\n      name = "T"\n    }\n    return thing')],
])("%s stays known", async (_name, text) => {
  expect(await typeWarnings(text)).toEqual([]);
});

test("an edit that adds or removes the kind changes whether the bare name is known", async () => {
  const text = THING.replace("character.thing", "thing") + READ;
  const { compiler } = programCompiler({ [MAIN_URI]: text });
  const checked = async () => typesOf((await compileTyped(compiler, MAIN_URI)).program);
  const edit = (version: number, end: number, inserted: string) =>
    compiler.updateDocument({
      textDocument: { uri: MAIN_URI, version },
      contentChanges: [{ range: { start: { line: 0, character: 7 }, end: { line: 0, character: end } }, text: inserted }],
    });
  expect(await checked()).toEqual([]);
  edit(2, 7, "character.");
  expect(await checked()).toEqual([unknown(text, "return thing", "thing")]);
  edit(3, 17, "");
  expect(await checked()).toEqual([]);
});
