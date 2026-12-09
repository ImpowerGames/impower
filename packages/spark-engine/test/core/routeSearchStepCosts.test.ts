import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { planRoute } from "@impower/sparkdown/src/compiler/utils/planRoute";
import { Game } from "../../src/game/core/classes/Game";
import { requireChunks } from "../harness/compileProgram";
import {
  TOP_LEVEL_START,
  type ProgramAddress,
} from "@impower/sparkdown/src/compiler/types/ProgramAddress";

const URI = "inmemory:///main.sd";

function compileSrc(src: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: src,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as never);
  const result = compiler.compile({ textDocument: { uri: URI } });
  return requireChunks(result.program);
}

const newGame = (program: unknown) =>
  new Game({
    program: program as any,
    now: () => 0,
    setTimeout: ((fn: Function, _ms?: number, ...a: any[]) => {
      fn(...a);
      return 0;
    }) as any,
  } as any);

function longScene(beats: number): string {
  const lines = ["-> start", "", "scene start"];
  for (let i = 0; i < beats; i += 1) {
    lines.push(`  Beat number ${i} of the long scene.`);
  }
  lines.push("end", "");
  return lines.join("\n");
}

function targetPathForLine(program: unknown, line: number): ProgramAddress {
  const game = newGame(program);
  game.setStartFrom({ file: URI, line });
  return game.startAddress!;
}

const BEATS = 50;
const SCENE = longScene(BEATS);

describe("a route search pays neither per-step cost", () => {
  test("the execution hook is suppressed with null, and restored afterwards", () => {
    const program = compileSrc(SCENE);
    const toPath = targetPathForLine(program, BEATS + 2);
    expect(toPath).not.toBe(TOP_LEVEL_START);

    const game = newGame(program);
    const story = game.story as any;

    const ownersHook = (arg1: string | undefined) => void arg1;
    story.onExecute = ownersHook;

    const assigned: unknown[] = [];
    let current: unknown = story.onExecute;
    Object.defineProperty(story, "onExecute", {
      configurable: true,
      get: () => current,
      set: (value: unknown) => {
        assigned.push(value);
        current = value;
      },
    });

    const route = planRoute(story, "start", toPath, { stayWithinKnot: true });
    expect(route).toBeTruthy();

    const duringSearch = assigned.slice(0, -1);
    expect(duringSearch.length).toBeGreaterThan(0);
    expect(duringSearch.every((value) => value === null)).toBe(true);

    expect(story.onExecute).toBe(ownersHook);
  }, 120_000);

  const clockReadsForScene = (beats: number) => {
    const program = compileSrc(longScene(beats));
    const toPath = targetPathForLine(program, beats + 2);
    expect(toPath).not.toBe(TOP_LEVEL_START);
    const game = newGame(program);

    const host = (game.story as any).context.host;
    const original = { ...host };
    let reads = 0;
    for (const name of ["unixTime", "clock", "localOffset"] as const) {
      host[name] = (...args: unknown[]) => {
        reads += 1;
        return original[name](...args);
      };
    }
    const originalGetTime = Date.prototype.getTime;
    Date.prototype.getTime = function (this: Date) {
      reads += 1;
      return originalGetTime.call(this);
    };
    try {
      const route = planRoute(game.story, "start", toPath, {
        stayWithinKnot: true,
      });
      expect(route).toBeTruthy();
      expect(route!.steps.length).toBeGreaterThan(beats);
      return { reads, steps: route!.steps.length };
    } finally {
      Date.prototype.getTime = originalGetTime;
      Object.assign(host, original);
    }
  };

  test("advancing the story during a search reads no clock", () => {
    const short = clockReadsForScene(BEATS);
    const long = clockReadsForScene(BEATS * 4);

    expect(long.steps).toBeGreaterThan(short.steps * 3);

    expect(short.reads).toBeLessThan(short.steps);
    expect(long.reads).toBeLessThan(long.steps);

    expect(short.reads).toBe(0);
    expect(long.reads).toBe(0);
  }, 240_000);

  test("an asynchronous continue advances a step, an ordinary one a whole line", () => {
    const program = compileSrc(SCENE);
    const story = newGame(program).story as any;

    story.ContinueAsync();
    expect(story.asyncContinueComplete).toBe(false);
    story.CancelAsyncContinue();
    expect(story.asyncContinueComplete).toBe(true);

    const text = story.Continue();
    expect(typeof text).toBe("string");
    expect(story.asyncContinueComplete).toBe(true);
  }, 120_000);
});
