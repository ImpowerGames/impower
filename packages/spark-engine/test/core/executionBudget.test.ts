import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { Game } from "../../src/game/core/classes/Game";
import { requireChunks } from "../harness/compileProgram";
import { gameUnderTest } from "../harness/gameUnderTest";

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

function longScene(beats: number): string {
  const lines = ["-> start", "", "scene start"];
  for (let i = 0; i < beats; i += 1) {
    lines.push(`  Beat number ${i} of the very long scene.`);
  }
  lines.push("end", "");
  return lines.join("\n");
}

const newGame = (program: unknown, executionStepLimit?: number) =>
  gameUnderTest({
    program: program as any,
    now: () => performance.now(),
    ...(executionStepLimit ? { executionStepLimit } : {}),
    setTimeout: ((fn: Function, _ms?: number, ...a: any[]) => {
      fn(...a);
      return 0;
    }) as any,
  } as any);

const previewLastBeat = (program: unknown, beats: number, limit?: number) => {
  const game = newGame(program, limit);
  const anyGame = game as any;
  const errors: string[] = [];
  const realError = anyGame.Error.bind(anyGame);
  anyGame.Error = (message: string, ...rest: unknown[]) => {
    errors.push(String(message));
    return realError(message, ...rest);
  };

  game.setStartFrom({ file: URI, line: beats + 1 });
  const toPath = anyGame.startAddress!;
  const route = Game.planRoute(
    game.vm,
    (program as any).chunks,
    anyGame.routeStartOf(toPath),
    toPath,
  );
  if (route) {
    game.patchAndSimulateRoute(route);
  }
  return {
    route,
    errors,
    simulation: anyGame._simulation as string | undefined,
    advancesUsed:
      (anyGame._runner._executionStepLimit as number) -
      (anyGame._runner._executionStepsRemaining as number),
  };
};

describe("a long scene replays to its end", () => {
  test("a 10,000 line scene previews its last beat instead of reporting a loop", () => {
    const beats = 10_000;
    const program = compileSrc(longScene(beats));
    const result = previewLastBeat(program, beats);

    expect(result.route).toBeTruthy();
    expect(result.simulation).toBe("success");
    expect(result.errors).toEqual([]);
    expect(result.advancesUsed).toBeGreaterThan(50_000);
    expect(result.advancesUsed).toBeLessThan(500_000);
  }, 300_000);
});

describe("no clock governs execution", () => {
  test("a replay finishes even when the clock jumps hours forward mid-run", () => {
    const beats = 400;
    const program = compileSrc(longScene(beats));
    let calls = 0;
    const game = gameUnderTest({
      program: program as any,
      now: () => (calls++ < 2 ? 0 : 60 * 60 * 1000),
      setTimeout: ((fn: Function, _ms?: number, ...a: any[]) => {
        fn(...a);
        return 0;
      }) as any,
    } as any);
    const anyGame = game as any;
    const errors: string[] = [];
    const realError = anyGame.Error.bind(anyGame);
    anyGame.Error = (message: string, ...rest: unknown[]) => {
      errors.push(String(message));
      return realError(message, ...rest);
    };

    game.setStartFrom({ file: URI, line: beats + 1 });
    const toPath = anyGame.startAddress!;
    const route = Game.planRoute(
      game.vm,
      (program as any).chunks,
      anyGame.routeStartOf(toPath),
      toPath,
    );
    expect(route).toBeTruthy();
    game.patchAndSimulateRoute(route!);

    expect(anyGame._simulation).toBe("success");
    expect(errors).toEqual([]);
  }, 300_000);
});

describe("the ceiling is calibrated against what the editor compiles", () => {
  const HEADROOM = 2.5;

  test("the default leaves room well beyond a measured replay", () => {
    const beats = 2_000;
    const program = compileSrc(longScene(beats));
    const measured = previewLastBeat(program, beats);
    expect(measured.simulation).toBe("success");
    expect(measured.advancesUsed).toBeGreaterThan(1_000);

    const perLine = measured.advancesUsed / beats;
    const limit = newGame(program) as unknown as {
      _runner: { _executionStepLimit: number };
    };
    expect(limit._runner._executionStepLimit).toBeGreaterThan(
      perLine * 20_000 * HEADROOM,
    );
  }, 300_000);
});

describe("a replay that runs away is still stopped", () => {
  test("a ceiling below what the scene needs stops it and says so", () => {
    const beats = 400;
    const program = compileSrc(longScene(beats));
    const generous = previewLastBeat(program, beats);
    expect(generous.simulation).toBe("success");
    expect(generous.errors).toEqual([]);

    const starved = previewLastBeat(program, beats, 50);
    expect(starved.simulation).not.toBe("success");
    expect(starved.errors.join("\n")).toContain("possible infinite loop");
    expect(starved.errors.join("\n")).toContain("50 steps");
  }, 300_000);

  test("the verdict is decided by the declared ceiling, every time", () => {
    const beats = 400;
    const program = compileSrc(longScene(beats));
    const needed = previewLastBeat(program, beats).advancesUsed;
    expect(needed).toBeGreaterThan(100);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect(previewLastBeat(program, beats, needed).simulation).toBe("success");
      expect(previewLastBeat(program, beats, needed - 1).simulation).not.toBe(
        "success",
      );
    }
  }, 300_000);
});
