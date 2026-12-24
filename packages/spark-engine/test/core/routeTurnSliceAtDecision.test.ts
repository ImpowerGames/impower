import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { RUN_TURN_STEPS } from "@impower/sparkdown/src/route";
import { Game } from "../../src/game/core/classes/Game";
import { requireChunks } from "../harness/compileProgram";
import { gameUnderTest } from "../harness/gameUnderTest";

const URI = "inmemory:///main.sd";

const compileSrc = (src: string) => {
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
  return requireChunks(compiler.compile({ textDocument: { uri: URI } }).program);
};

const newGame = (program: unknown) =>
  gameUnderTest({
    program: program as any,
    now: () => 0,
    setTimeout: ((fn: Function, _ms?: number, ...a: any[]) => {
      fn(...a);
      return 0;
    }) as any,
  } as any);

const twoDecisions = (lines: number, nots: number): string => {
  const body = ["store a = true", "store b = true", "store x = 0", "scene start", "  if a then", "    & x = 1", "  end"];
  for (let i = 0; i < lines; i += 1) {
    body.push("  & x = x + 1");
  }
  body.push(`  if ${"not ".repeat(nots)}b then`, "    Target true.", "  else", "    Target false.", "  end", "end", "");
  return body.join("\n");
};

const stepsBetweenDecisions = (lines: number, nots: number): number => {
  const vm = newGame(compileSrc(twoDecisions(lines, nots))).vm;
  const first = vm.run({ stopAtBeats: false, decisions: "pause" });
  if (first.stop.kind !== "decision") throw new Error(`stopped at ${first.stop.kind}`);
  vm.extendDecisions([{ kind: "condition", site: first.stop.site, value: true }]);
  const second = vm.run({ stopAtBeats: false, decisions: "pause" });
  if (second.stop.kind !== "decision") throw new Error(`stopped at ${second.stop.kind}`);
  return second.steps;
};

describe("a search whose turn ends where a decision waits", () => {
  test("records the step before the decision once, and its replay follows the route to its end", () => {
    const ten = stepsBetweenDecisions(10, 0);
    const perLine = stepsBetweenDecisions(11, 0) - ten;
    const lines = Math.floor((RUN_TURN_STEPS - (ten - 10 * perLine)) / perLine);
    const nots = RUN_TURN_STEPS - stepsBetweenDecisions(lines, 0);
    expect(stepsBetweenDecisions(lines, nots)).toBe(RUN_TURN_STEPS);

    const src = twoDecisions(lines, nots);
    const program = compileSrc(src);
    const game = newGame(program);
    game.setStartFrom({ file: URI, line: src.split("\n").findIndex((l) => l.includes("Target")) });
    const route = Game.planRoute(game.vm, program.chunks!, "start", game.startAddress!);
    expect(route).not.toBeNull();
    const repeated = route!.steps.flatMap((step, i) =>
      i > 0 && step.address === route!.steps[i - 1]!.address ? [i] : [],
    );
    expect(repeated).toEqual([]);

    game.patchAndSimulateRoute(route!);
    expect(game.simulation).toBe("success");
    expect((game as any)._planner._plannedRouteStepCursor).toBe(route!.steps.length);
  }, 240_000);
});
