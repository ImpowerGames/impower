import { describe, expect, test } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { errorsOf, MAIN_URI, programCompiler, recordedScript, storyRun, type RecordingContext } from "../program/programHarness";
import { compileTyped } from "../typecheck/compiledTypes";
import { coded, reportText } from "../reportText";

const OTHER_URI = "inmemory:///other.sd";

const THING = 'define thing {\n  name = "T"\n}';
const KIND = 'define character.thing {\n  name = "T"\n}';
const USE = "return thing.name";

const unknown = (line: number, name: string) => `${line}: Unknown global '${name}'; consider assigning to it first`;
const unresolved = (line: number, name: string) => `${line}: ${coded("unresolved-variable", { name })}`;
const lineOf = (text: string, needle: string) => text.slice(0, text.lastIndexOf(needle)).split("\n").length - 1;

const warningsIn = (program: SparkProgram): string[] => {
  expect(errorsOf(program)).toEqual([]);
  return (program.diagnostics?.[MAIN_URI] ?? [])
    .filter(({ origin }) => origin === "types" || origin === "resolve")
    .map(({ code, data, range: { start }, message }) => `${start.line}: ${reportText({ code, message, data })}`);
};

const warnings = async (text: string, others: Record<string, string> = {}): Promise<string[]> => {
  const { compiler } = programCompiler({ [MAIN_URI]: text, ...others });
  return warningsIn((await compileTyped(compiler, MAIN_URI)).program);
};

const play = (text: string, context: RecordingContext) => {
  const { beats, errors } = storyRun(recordedScript(text, context));
  return { texts: beats.map((beat) => beat.text.trim()), errors };
};

const closure = (body: string) => `local g = function()\n${body}\nend`;
const scene = (body: string) => `scene start\n${body}\nend\n`;

const USED_IN_CLOSURE: [string, string][] = [
  ["a function value", scene(`${closure(`${THING}\n${USE}`)}\nGot {g()}.`)],
  ["a local function", scene(`local function g()\n${THING}\n${USE}\nend\nGot {g()}.`)],
  ["a function value in an `if`", scene(`if true then\n${closure(`${THING}\n${USE}`)}\nGot {g()}.\nend`)],
  ["a function value in a `for`", scene(`for i = 1, 1 do\n${closure(`${THING}\n${USE}`)}\nGot {g()}.\nend`)],
  ["a function value in a branch", scene(`-> inner\nbranch inner\n${closure(`${THING}\n${USE}`)}\nGot {g()}.\nend`)],
  ["a function value in a choice", scene(`choose\n  + [A]\n    ${closure(`${THING}\n${USE}`)}\n    Got {g()}.\nend`)],
  ["a function value in a function value", scene(`${closure(`local h = function()\n${THING}\n${USE}\nend\nreturn h()`)}\nGot {g()}.`)],
  ["a function in a table", scene(`local t = { g = function()\n${THING}\n${USE}\nend }\nGot {t.g()}.`)],
  ["a store's function", `store g = function()\n${THING}\n${USE}\nend\n${scene("Got {g()}.")}`],
  ["a constant's function", `const g = function()\n${THING}\n${USE}\nend\n${scene("Got {g()}.")}`],
  ["a top-level function", `function g()\n${THING}\n${USE}\nend\n${scene("Got {g()}.")}`],
  ["a function value, read above the define", scene(`${closure(`local name = thing.name\n${THING}\nreturn name`)}\nGot {g()}.`)],
];

test.for(USED_IN_CLOSURE)("a define in %s is known by name and found there", async ([, text], context) => {
  expect(await warnings(text)).toEqual([]);
  expect(play(text, context)).toEqual({ texts: ["Got T."], errors: [] });
});

const READ = "Got {thing.name}.";
const DECLARES = closure(`${THING}\nreturn 1`);

const USED_OUTSIDE: [string, string][] = [
  ["its scene before the closure runs", scene(`${DECLARES}\n${READ}`)],
  ["its scene after the closure ran", scene(`${DECLARES}\n& g()\n${READ}`)],
  ["another scene, where the closure never ran", `${scene(`${DECLARES}\n-> two`)}scene two\n${READ}\nend\n`],
  ["another scene after the closure ran", `${scene(`${DECLARES}\n& g()\n-> two`)}scene two\n${READ}\nend\n`],
];

test.for(USED_OUTSIDE)("a define in a closure is known and found in %s", async ([, text], context) => {
  const luau = text.replace(READ, `& local name = thing.name\nGot {name}.`);
  expect(await warnings(luau)).toEqual([]);
  expect(play(luau, context)).toEqual({ texts: ["Got T."], errors: [] });
});

test("a define in a closure is known in another file", async () => {
  const text = scene("& local name = thing.name\nGot {name}.");
  expect(await warnings(text, { [OTHER_URI]: `scene other\n${DECLARES}\nend\n` })).toEqual([]);
});

test("a define in a handler's function is known in a scene", async (context) => {
  const text = `store out = 0\nlayout hud {\n  button "x" @click={\n    ${closure(`${THING}\n${USE}`)}\n    out = g()\n  }\n}\n${scene("& local name = thing.name\nGot {name}.")}`;
  expect(await warnings(text)).toEqual([]);
  expect(play(text, context)).toEqual({ texts: ["Got T."], errors: [] });
});

test("a define in a closure names a type there", async () => {
  expect(await warnings(scene(`${closure(`${THING}\nlocal v: thing = thing\nreturn v`)}\n& g()`))).toEqual([]);
});

describe("a name that a define in a closure does not declare stays unknown", () => {
  test("another name beside the define", async (context) => {
    const text = scene(`${closure(`${THING}\nreturn thingy`)}\n& local v = g()\nGot {v == nil}.`);
    expect(await warnings(text)).toEqual([unknown(lineOf(text, "return thingy"), "thingy")]);
    expect(play(text, context)).toEqual({ texts: ["Got true."], errors: [] });
  });

  test("a property of the define", async (context) => {
    const text = scene(`${closure(`${THING}\nreturn name`)}\n& local v = g()\nGot {v == nil}.`);
    expect(await warnings(text)).toEqual([unknown(lineOf(text, "return name"), "name")]);
    expect(play(text, context)).toEqual({ texts: ["Got true."], errors: [] });
  });

  test("the bare name of a define with a kind, in the closure", async (context) => {
    const text = scene(`${closure(`${KIND}\nreturn thing`)}\n& local v = g()\nGot {v == nil}.`);
    expect(await warnings(text)).toEqual([unknown(lineOf(text, "return thing"), "thing")]);
    expect(play(text, context)).toEqual({ texts: ["Got true."], errors: [] });
  });

  test("the bare name of a define with a kind, in its scene", async (context) => {
    const text = scene(`${closure(`${KIND}\nreturn 1`)}\n& g()\n& local v = thing\nGot {v == nil}.`);
    expect(await warnings(text)).toEqual([unresolved(lineOf(text, "& local v"), "thing")]);
    expect(play(text, context)).toEqual({ texts: ["Got true."], errors: [] });
  });
});

test("a define with a kind in a closure is found by its full name", async (context) => {
  const text = scene(`${closure(`${KIND}\nreturn character.thing.name`)}\nGot {g()}.`);
  expect(await warnings(text)).toEqual([]);
  expect(play(text, context)).toEqual({ texts: ["Got T."], errors: [] });
});

test("an edit that removes or adds the define changes whether its name is known", async () => {
  const text = `${scene(closure(`${THING}\n${USE}`))}scene two\n& local v = thing\nend\n`;
  const { compiler } = programCompiler({ [MAIN_URI]: text });
  const checked = async () => warningsIn((await compileTyped(compiler, MAIN_URI)).program);
  const edit = (version: number, endLine: number, inserted: string) =>
    compiler.updateDocument({
      textDocument: { uri: MAIN_URI, version },
      contentChanges: [{ range: { start: { line: 2, character: 0 }, end: { line: endLine, character: 0 } }, text: inserted }],
    });
  expect(await checked()).toEqual([]);
  edit(2, 5, "");
  const removed = text.replace(`${THING}\n`, "");
  expect(await checked()).toEqual(await warnings(removed));
  expect(await checked()).toContain(unknown(lineOf(removed, USE), "thing"));
  edit(3, 2, `${THING}\n`);
  expect(await checked()).toEqual([]);
});
