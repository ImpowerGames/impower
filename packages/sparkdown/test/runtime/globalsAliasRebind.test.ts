import { describe, expect, it } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { BinaryProgramReader } from "../../src/program/BinaryProgramReader";
import { Op } from "../../src/program/ProgramInstructions";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import {
  coldSurface,
  CONFIG,
  divergence,
  posAt,
  quiet,
  surface,
} from "../program/incrementalOracleHarness";
import type { RecordingContext } from "../corpus/recordedTests";
import {
  compileScript,
  MAIN_URI,
  programCompiler,
  recordedScript,
  rootChunks,
  storyBeats,
} from "../program/programHarness";
import type { PlayedStory } from "../program/storyRun";

const outcome = ({ program }: { program: SparkProgram }, play: () => PlayedStory) => {
  const diagnostics = Object.values(program.diagnostics ?? {})
    .flat()
    .filter((d) => d.severity === 1 || d.severity === 2)
    .map((d) => d.message);
  expect(program.chunks).toBeDefined();
  const beats = storyBeats(play());
  return {
    text: beats.beats.map((b) => b.text).join(""),
    errors: [...diagnostics, ...beats.errors],
  };
};

const inScene = (text: string): string => {
  const lines = text.trimEnd().split("\n");
  const story = lines.findIndex((line) => !line.startsWith("function "));
  return [
    ...lines.slice(0, story),
    "scene start",
    ...lines.slice(story).map((line) => `  ${line}`),
    "end",
    "",
  ].join("\n");
};

const callsThroughVariable = (root: ProgramRoot): boolean => {
  const reader = new BinaryProgramReader(root);
  return rootChunks(root).some((chunk) =>
    [...reader.instructions(chunk)].some((i) => i.op === Op.CallVar),
  );
};

const run = (text: string, context: RecordingContext) => {
  const source = inScene(text);
  return outcome(compileScript(source), () => recordedScript(source, context));
};

const F = "function f() return 7 end\n";
const G = "function() return 2 end";
const READ = "f is {f()}.\n";

const cases: [string, string, string][] = [
  ["a field write through a local", `${F}& local G = _G\n& G.f = ${G}\n${READ}`, "f is 2.\n"],
  ["a string-key index write through a local", `${F}& local G = _G\n& G['f'] = ${G}\n${READ}`, "f is 2.\n"],
  ["an index write with a local key through a local", `${F}& local G = _G\n& local k = 'f'\n& G[k] = ${G}\n${READ}`, "f is 2.\n"],
  ["a rawset through a local", `${F}& local G = _G\n& rawset(G, 'f', ${G})\n${READ}`, "f is 2.\n"],
  ["a multiple assignment through a local", `${F}& local G = _G\n& G.f, x = ${G}, 1\n${READ}`, "f is 2.\n"],
  ["a write through a local of a local", `${F}& local G = _G\n& local H = G\n& H.f = ${G}\n${READ}`, "f is 2.\n"],
  ["a write through the second name of a local", `${F}& local a, G = 1, _G\n& G.f = ${G}\n${READ}`, "f is 2.\n"],
  ["a write through a global", `${F}& G = _G\n& G.f = ${G}\n${READ}`, "f is 2.\n"],
  ["a write through a parameter", `${F}function swap(t) t.f = ${G} end\n& swap(_G)\n${READ}`, "f is 2.\n"],
  ["a write through a local inside a function", `${F}function swap() local G = _G; G.f = ${G} end\n& swap()\n${READ}`, "f is 2.\n"],
  ["a write through a returned table", `${F}function env() return _G end\n& env().f = ${G}\n${READ}`, "f is 2.\n"],
  ["a write through a table's field", `${F}& local t = { env = _G }\n& t.env.f = ${G}\n${READ}`, "f is 2.\n"],
  ["a write through a stored field", `${F}& local t = {}\n& t.env = _G\n& t.env.f = ${G}\n${READ}`, "f is 2.\n"],
  ["a write through a builtin's result", `${F}& local G = assert(_G)\n& G.f = ${G}\n${READ}`, "f is 2.\n"],
  ["a write through what rawset returns", `${F}& local G = rawset(_G, 'x', 1)\n& G.f = ${G}\n${READ}`, "f is 2.\n"],
  ["a write through getfenv's result", `${F}& local G = getfenv()\n& G.f = ${G}\n${READ}`, "f is 2.\n"],
  ["a write through a method's argument", `${F}& local t = {}\n& function t:swap(g) g.f = ${G} end\n& t:swap(_G)\n${READ}`, "f is 2.\n"],
  ["a write through a vararg", `${F}function swap(...) local G = ...; G.f = ${G} end\n& swap(_G)\n${READ}`, "f is 2.\n"],
  ["a write through a conditional's value", `${F}& local G = true and _G or {}\n& G.f = ${G}\n${READ}`, "f is 2.\n"],
  ["a write through a closure's result", `${F}& local env = function() return _G end\n& env().f = ${G}\n${READ}`, "f is 2.\n"],
  ["a call before the write", `${F}& local G = _G\nbefore {f()}.\n& G.f = ${G}\nafter {f()}.\n`, "before 7.\nafter 2.\n"],
  ["a write of another name", `${F}& local G = _G\n& G.g = ${G}\n${READ}`, "f is 7.\n"],
];

const edited = (script: string, before: string, after: string) => {
  const text = inScene(script);
  const c = programCompiler({ [MAIN_URI]: text }, CONFIG);
  quiet(() => c.compile());
  const at = text.indexOf(before);
  expect(at).toBeGreaterThanOrEqual(0);
  c.compiler.updateDocument({
    textDocument: { uri: MAIN_URI, version: 2 },
    contentChanges: [
      {
        range: { start: posAt(text, at), end: posAt(text, at + before.length) },
        text: after,
      },
    ],
  });
  const { program } = quiet(() => c.compile());
  const cold = text.slice(0, at) + after + text.slice(at + before.length);
  return {
    divergence: divergence(surface(program), coldSurface(cold)),
    throughVariable: callsThroughVariable(program.chunks!),
  };
};

describe("rebinding a top-level function through an alias of _G (I-1485)", () => {
  it.for(cases)("%s", ([_name, text, expected], context) => {
    expect(run(text, context)).toEqual({ text: expected, errors: [] });
  });

  it.for<[string, string]>([
    ["a write through the result of getfenv held in a local", `${F}& local env = getfenv\n& env().f = ${G}\n${READ}`],
    ["a write through the result of a parenthesized getfenv", `${F}& local G = (getfenv)()\n& G.f = ${G}\n${READ}`],
    ["a write through what pcall of getfenv returns", `${F}& local ok, G = pcall(getfenv)\n& G.f = ${G}\n${READ}`],
  ])("%s", ([_name, text], context) => {
    expect(run(text, context).text).toBe("f is 2.\n");
  });

  it.for<[string, string]>([
    ["a field read", `${F}& n = 1\n& local m = _G['n']\n${READ}`],
    ["an index read", `${F}& local k = 'n'\n& local m = _G[k]\n${READ}`],
    ["a rawget", `${F}& local m = rawget(_G, 'n')\n${READ}`],
    ["a literal-key multiple assignment of another name", `${F}& _G.g, x = 1, 2\n${READ}`],
    ["a literal-key compound assignment of another name", `${F}& n = 1\n& _G.n += 1\n${READ}`],
    ["a store through a local of another table", `${F}& local G = {}\n& G.f = ${G}\n${READ}`],
  ])("%s keeps the direct call", ([_name, text], context) => {
    const source = inScene(text);
    const { program } = compileScript(source);
    expect(outcome({ program }, () => recordedScript(source, context))).toEqual({
      text: "f is 7.\n",
      errors: [],
    });
    expect(callsThroughVariable(program.chunks!)).toBe(false);
  });

  const aliased = `${F}& local G = _G\n& G.f = ${G}\n${READ}`;
  const unaliased = `${F}& local G = {}\n& G.f = ${G}\n${READ}`;
  const acrossFunctions = (table: string) =>
    `${F}function swap() local G = ${table}; G.f = ${G} end\nfunction ask() return f() end\n& swap()\nf is {ask()}.\n`;
  it.each([
    ["makes the local an alias", unaliased, "G = {}", "G = _G", true],
    ["makes the local another table", aliased, "G = _G", "G = {}", false],
    ["adds the only alias, in another function than the call,", acrossFunctions("{}"), "G = {}", "G = _G", true],
    ["removes the only alias, in another function than the call,", acrossFunctions("_G"), "G = _G", "G = {}", false],
  ])(
    "an edit that %s compiles as a cold compile does",
    (_name, text, before, after, throughVariable) => {
      expect(edited(text, before, after)).toEqual({ divergence: undefined, throughVariable });
    },
  );
});
