import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import { compileScript, MAIN_URI, programCompiler, scriptFiles } from "./programHarness";
import { coded, reportText } from "../reportText";

const BOOM_URI = "inmemory:///boom.sdm";
const RUNS_BOOM = "store a = 1\nrun boom\nscene start\n  Begin.\nend\n";
const NIL_ADD = "attempt to perform arithmetic (add) on nil and number";

interface Reported {
  uri: string;
  range: string;
  message: string;
}

const errorsIn = (program: SparkProgram): Reported[] =>
  [MAIN_URI, ...Object.keys(program.diagnostics ?? {}).filter((uri) => uri !== MAIN_URI)].flatMap((uri) =>
    (program.diagnostics?.[uri] ?? [])
      .filter((d) => d.severity === 1)
      .map(({ range: { start, end }, code, data, message }) => ({
        uri,
        range: `${start.line}:${start.character}-${end.line}:${end.character}`,
        message: reportText({ code, data, message }),
      })),
  );

const atStatement = (range: string, detail: string): Reported => ({
  uri: MAIN_URI,
  range,
  message: coded("error-in-statement", { raised: detail }),
});

const inRunFile = (range: string, detail: string): Reported => ({
  uri: BOOM_URI,
  range,
  message: coded("error-on-line", { raised: detail }),
});

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("an error raised while the declarations run", () => {
  it.each([
    { variant: "on its line 3", luau: 'local z = 1\nlocal w = 2\nerror("boom")\n', range: "2:0-2:13", detail: "boom" },
    { variant: "on its line 1", luau: "x = nil + 1", range: "0:0-0:11", detail: NIL_ADD },
    {
      variant: "inside a function the file calls",
      luau: 'function f()\r\n  local a = 1\r\n  error("boom")\r\nend\r\nf()\r\n',
      range: "2:2-2:15",
      detail: "boom",
    },
  ])("in a run file $variant is reported on that line and on the run", ({ luau, range, detail }) => {
    const { program } = programCompiler({ [MAIN_URI]: RUNS_BOOM, [BOOM_URI]: luau }).compile();
    expect(program.chunks).toBeDefined();
    expect(errorsIn(program)).toEqual([atStatement("1:0-1:8", detail), inRunFile(range, detail)]);
  });

  it("in a run file with an error of its own on another line is left to that error", () => {
    const { program } = programCompiler({
      [MAIN_URI]: RUNS_BOOM,
      [BOOM_URI]: "local flag = true\nif flag:\n  print(1)\nend\n",
    }).compile();
    const inBoom = errorsIn(program).filter(({ uri }) => uri === BOOM_URI);
    expect(inBoom.map(({ range, message }) => [range, message])).toEqual([
      ["3:0-3:3", "Expected 'then' when parsing if statement, got 'end'"],
    ]);
  });

  it.each([
    { variant: "at the top of the file", luau: 'local z = 1\nerror("boom")\n', range: "3:0-3:13" },
    {
      variant: "inside a function the file calls",
      luau: 'function f()\n  error("boom")\nend\nf()\n',
      range: "3:2-3:15",
    },
  ])("$variant is followed through an edit that does not run the declarations again", ({ luau, range }) => {
    const compiler = new SparkdownCompiler();
    compiler.configure({ files: scriptFiles({ [MAIN_URI]: RUNS_BOOM, [BOOM_URI]: luau }) as never });
    const compile = () => compiler.compile({ textDocument: { uri: MAIN_URI } }).program;
    expect(errorsIn(compile())).toHaveLength(2);
    const runs = compiler.chunkStore!.initializerRuns;
    const start = { line: 0, character: 0 };
    compiler.updateDocument({
      textDocument: { uri: BOOM_URI, version: 2 },
      contentChanges: [{ range: { start, end: start }, text: "\n\n" }],
    });
    expect(errorsIn(compile())).toEqual([atStatement("1:0-1:8", "boom"), inRunFile(range, "boom")]);
    expect(compiler.chunkStore!.initializerRuns).toBe(runs);
  });

  it.each([
    { keyword: "store" },
    { keyword: "const" },
  ])("in the value of a $keyword states the error itself on the value", ({ keyword }) => {
    const { program } = compileScript(`store a = 1\n${keyword} b = nil + 1\nscene start\n  Begin.\nend\n`);
    expect(program.chunks).toBeDefined();
    expect(errorsIn(program)).toEqual([
      { uri: MAIN_URI, range: "1:10-1:17", message: coded("error-in-starting-value", { raised: NIL_ADD }) },
    ]);
  });
});

it("an error raised in a run file while the story plays names the file's own line", () => {
  const { program } = programCompiler({
    [MAIN_URI]: "scene start\n  run boom\n  After.\nend\n",
    [BOOM_URI]: 'local z = 1\nlocal w = 2\nerror("boom")\n',
  }).compile();
  const story = new ProgramStory(program.chunks!);
  const raised: string[] = [];
  story.onError = (message) => {
    raised.push(message);
  };
  story.ContinueMaximally();
  expect(raised).toEqual(["RUNTIME ERROR: 'boom' line 3: boom"]);
});
