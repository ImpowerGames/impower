import { expect } from "vitest";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import type { RecordingContext } from "../corpus/recordedStory";
import { compileScript, errorsOf, recordedScript, storyBeats } from "../program/programHarness";
import { storyRun, type PlayedStory } from "../program/storyRun";
import type { LuauVm } from "./officialLuauVm";

export type Case = [name: string, script: string[], luau: string[]];

export const quiet = <T>(run: () => T): T => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return run();
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
};

export const textOf = (lines: readonly string[]) => [...lines, ""].join("\n");

export const rootOf = (text: string): ProgramRoot =>
  quiet(() => {
    const { program } = compileScript(text);
    expect(errorsOf(program)).toEqual([]);
    return program.chunks!;
  });

export const played = (story: PlayedStory) => {
  const { beats, errors } = quiet(() => storyBeats(story));
  return { texts: beats.map((beat) => beat.text.trim()), errors };
};

export const play = (lines: readonly string[], context: RecordingContext) => {
  rootOf(textOf(lines));
  return played(quiet(() => recordedScript(textOf(lines), context)));
};

export const playPicking = (lines: readonly string[], picks: readonly number[], context: RecordingContext) => {
  rootOf(textOf(lines));
  const { beats, errors } = quiet(() => storyRun(recordedScript(textOf(lines), context), picks));
  return { texts: beats.map((beat) => beat.text.trim()), errors };
};

export const inLuau = (luau: LuauVm, lines: readonly string[]) => {
  const { status, prints, error } = luau(textOf(lines));
  expect({ status, error }).toEqual({ status: "ok", error: null });
  return { texts: prints, errors: [] };
};

export const inBranch = (body: string[], above: string[] = [], below: string[] = []) => [
  "store f = nil",
  "scene start",
  ...above.map((line) => `  ${line}`),
  "  branch B",
  ...body.map((line) => `    ${line}`),
  "    Got {tostring(f())}.",
  "  end",
  ...below.map((line) => `  ${line}`),
  "  -> B",
  "end",
];

export const inLocalFunction = (body: string[], above: string[] = [], below: string[] = []) => [
  "local f",
  ...above,
  "local function B()",
  ...body,
  'print("Got " .. tostring(f()) .. ".")',
  "end",
  ...below,
  "B()",
];

export const BLOCKS: [name: string, open: string[], close: string[]][] = [
  ["an `if`", ["if true then"], ["end"]],
  ["an `elseif`", ["if false then", "elseif true then"], ["end"]],
  ["an `else`", ["if false then", "else"], ["end"]],
  ["a `do` block", ["do"], ["end"]],
  ["a numeric `for`", ["for i = 1, 1 do"], ["end"]],
  ["a generic `for`", ["for _, v in {1} do"], ["end"]],
  ["a `while`", ["while true do"], ["  break", "end"]],
  ["a `repeat`", ["repeat"], ["until true"]],
  ["an `if` in a `do` block", ["do", "if true then"], ["end", "end"]],
];

export const closureIn = (open: string[], close: string[], mark: string) => [
  ...open,
  `  ${mark}f = function() return a end`,
  ...close,
];
