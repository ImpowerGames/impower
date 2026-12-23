import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { planRoute } from "@impower/sparkdown/src/route";
import { requireChunks } from "../harness/compileProgram";
import {
  TOP_LEVEL_START,
  type ProgramAddress,
} from "@impower/sparkdown/src/compiler/types";
import { gameUnderTest } from "../harness/gameUnderTest";
import { type ProgramVmBackend } from "@impower/sparkdown/src/program/ProgramVmBackend";
import { type Host } from "@impower/sparkdown/src/vm";
import { vmBackendUnderTest } from "@impower/sparkdown/test/vmUnderTest";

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

const newGame = (program: unknown, options: object = {}) =>
  gameUnderTest({
    ...options,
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

describe("a route search pays no per-step cost", () => {
  const clockReadsForScene = (beats: number) => {
    const program = compileSrc(longScene(beats));
    const toPath = targetPathForLine(program, beats + 2);
    expect(toPath).not.toBe(TOP_LEVEL_START);
    let reads = 0;
    const counted = (host: Host): Host => {
      const reading =
        <Arguments extends unknown[]>(read: (...args: Arguments) => number) =>
        (...args: Arguments) => {
          reads += 1;
          return read(...args);
        };
      return {
        ...host,
        unixTime: reading(host.unixTime),
        clock: reading(host.clock),
        localOffset: reading(host.localOffset),
      };
    };
    const game = newGame(program, {
      vmBackend: {
        ...vmBackendUnderTest,
        create: (root, host, options) => vmBackendUnderTest.create(root, counted(host), options),
      } satisfies ProgramVmBackend,
    });
    reads = 0;
    const originalGetTime = Date.prototype.getTime;
    Date.prototype.getTime = function (this: Date) {
      reads += 1;
      return originalGetTime.call(this);
    };
    try {
      const route = planRoute(game.vm, program.chunks!, "start", toPath, {
        stayWithinKnot: true,
      });
      expect(route).toBeTruthy();
      expect(route!.steps.length).toBeGreaterThan(beats);
      return { reads, steps: route!.steps.length };
    } finally {
      Date.prototype.getTime = originalGetTime;
    }
  };

  test("advancing the story during a search reads no clock", () => {
    const short = clockReadsForScene(BEATS);
    const long = clockReadsForScene(BEATS * 4);

    expect(long.steps).toBeGreaterThan(short.steps * 3);

    expect(short.reads).toBeLessThan(short.steps);
    expect(long.reads).toBeLessThan(long.steps);

    expect(short.reads).toBe(1);
    expect(long.reads).toBe(1);
  }, 240_000);

  test("a run of one step advances a step, a run without a limit a whole line", () => {
    const { vm } = newGame(compileSrc(SCENE));

    const step = vm.run({ steps: 1 });
    expect(step.steps).toBe(1);
    expect(step.standing.status).toBe("paused");
    vm.reset();
    expect(vm.standing().status).toBe("ready");

    const line = vm.run();
    expect(line.stop.kind).toBe("beat");
    expect(line.steps).toBeGreaterThan(1);
    expect(line.standing.status).toBe("ready");
  }, 120_000);
});
