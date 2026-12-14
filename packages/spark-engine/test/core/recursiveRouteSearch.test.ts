import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import {
  extendSeq,
  faithfulBudget,
  lastSearchStats,
  planRoute,
} from "@impower/sparkdown/src/compiler/utils/planRoute";
import { planRouteFallback } from "@impower/sparkdown/src/compiler/utils/planRouteFallback";
import { Game } from "../../src/game/core/classes/Game";
import { requireChunks } from "../harness/compileProgram";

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

const RECURSE = `function recurse(n)
  if n == 0 then
    return 0
  end
  return 1 + recurse(n - 1)
end
`;

const simulateTo = (src: string, line: number) => {
  const program = compileSrc(src);
  const game: any = newGame(program);
  game.setStartFrom({ file: URI, line });
  game.simulate();
  return { game, program };
};

const routeTo = (src: string, line: number) => {
  const program = compileSrc(src);
  const game: any = newGame(program);
  game.setStartFrom({ file: URI, line });
  const route = game.searchRoute("start", game.startAddress);
  return { route, root: program.chunks! };
};

describe("route search through a self-recursive function (#3439)", () => {
  test("a line no route reaches fails as exhausted without forcing the base case", () => {
    const { game } = simulateTo(
      `scene start
  Hello.
  & local n = recurse(1)
  fin
  Unreachable.
end

${RECURSE}`,
      4,
    );
    expect(game.simulation).toBe("fail");
    expect(game._simulationFailure).toBe("exhausted");
    expect(lastSearchStats.endReason).toBe("exhausted");
    expect(lastSearchStats.stepsUsed).toBeLessThan(1_000);
  }, 120_000);

  test("a line reached through a deep call chain is found with no departure", () => {
    const { route } = routeTo(
      `scene start
  Hello.
  & local n = recurse(800)
  if n == 800 then
    Reached after a deep chain.
  end
end

${RECURSE}`,
      4,
    );
    expect(route).not.toBeNull();
    expect(route.decisions.filter((d: any) => d.departs)).toEqual([]);
  }, 120_000);

  test("a forced scene condition still reaches a line behind a deep call", () => {
    const { route, root } = routeTo(
      `store debug = false

scene start
  if debug then
    & local n = recurse(800)
    Deep {n}.
  end
end

${RECURSE}`,
      5,
    );
    expect(route).not.toBeNull();
    const departed = route.decisions.filter((d: any) => d.departs);
    expect(departed).toHaveLength(1);
    expect(root.locationOf(departed[0].site)?.startLine).toBe(3);
  }, 120_000);
});

describe("a condition inside a function takes its natural value in the route search", () => {
  test("no search node is spent forcing a condition inside a called function", () => {
    const { route } = routeTo(
      `store hits = 0

scene start
  & pick(1)
  fin
  Unreachable.
end

function pick(n)
  if n == 2 then
    hits = hits + 10
  else
    hits = hits + 1
  end
end
`,
      5,
    );
    expect(route).toBeNull();
    expect(lastSearchStats.endReason).toBe("exhausted");
    expect(lastSearchStats.nodesExpanded).toBe(1);
  }, 120_000);

  test("a line reachable only by forcing a condition inside a function is unroutable", () => {
    const { game } = simulateTo(
      `store has_key = false

scene start
  & check()
  Through the door.
end

function check()
  if has_key then
    return
  end
  error("locked")
end
`,
      4,
    );
    expect(game.simulation).toBe("fail");
  }, 120_000);
});

describe("the route search stops a lineage at play's call-depth limit", () => {
  test("a function that recurses without end ends the search without spending its budget", () => {
    const steps = faithfulBudget.steps;
    const { game } = simulateTo(
      `scene start
  Hello.
  & local n = forever(1)
  After.
end

function forever(n)
  return 1 + forever(n + 1)
end
`,
      3,
    );
    expect(game.simulation).toBe("fail");
    expect(lastSearchStats.endReason).toBe("exhausted");
    expect(lastSearchStats.stepsUsed).toBeLessThan(steps);
  }, 120_000);

  test("the faithful search ends a lineage at the limit after one run", () => {
    const program = compileSrc(`scene start
  Hello.
  & local n = forever(1)
  After.
end

function forever(n)
  return 1 + forever(n + 1)
end
`);
    const game: any = newGame(program);
    game.setStartFrom({ file: URI, line: 3 });
    const to = game.startAddress!;
    const vm = game.vm;
    const run = vm.run.bind(vm);
    let runs = 0;
    vm.run = (options: unknown) => {
      runs += 1;
      return run(options);
    };
    const route = planRoute(vm, program.chunks!, "start", to, { stayWithinKnot: true });
    expect(route === null).toBe(true);
    expect(runs).toBeLessThan(100);
  }, 120_000);

  test("a natural call chain deeper than a lowered limit leaves the line after it unroutable", () => {
    const program = compileSrc(`scene start
  Hello.
  & local n = recurse(100)
  After {n}.
end

${RECURSE}`);
    const game: any = newGame(program);
    game._callDepthLimit = 50;
    game.setStartFrom({ file: URI, line: 3 });
    expect(game.searchRoute("start", game.startAddress) === null).toBe(true);
    game._callDepthLimit = 500;
    expect(game.searchRoute("start", game.startAddress) === null).toBe(false);
  }, 120_000);
});

describe("a function written as a literal takes its natural value too", () => {
  test.each([
    [
      "a local function in the scene",
      `scene start
  Hello.
  & local function recurse(n)
    if n == 0 then
      return 0
    end
    return 1 + recurse(n - 1)
  end
  & local n = recurse(1)
  fin
  Unreachable.
end
`,
      10,
    ],
    [
      "an anonymous function assigned in the scene",
      `scene start
  Hello.
  & local recurse
  & recurse = function(n)
    if n == 0 then
      return 0
    end
    return 1 + recurse(n - 1)
  end
  & local n = recurse(1)
  fin
  Unreachable.
end
`,
      11,
    ],
    [
      "a function literal stored at the top level",
      `store recurse = function(n)
  if n == 0 then
    return 0
  end
  return 1 + recurse(n - 1)
end

scene start
  Hello.
  & local n = recurse(1)
  fin
  Unreachable.
end
`,
      11,
    ],
  ])("%s", (_name, src, line) => {
    const { route } = routeTo(src, line);
    expect(route).toBeNull();
    expect(lastSearchStats.endReason).toBe("exhausted");
    expect(lastSearchStats.nodesExpanded).toBe(1);
  }, 120_000);
});

describe("a route that follows a function condition keeps its step identity", () => {
  test("both planners give every step the seq of the addresses before it", () => {
    const program = compileSrc(`scene start
  First.
  & local n = pick(1)
  Second.
end

function pick(n)
  if n == 2 then
    return 20
  end
  return 10
end
`);
    const game: any = newGame(program);
    game.setStartFrom({ file: URI, line: 3 });
    const to = game.startAddress!;
    const canonical = (steps: readonly { address: number }[]) => {
      let seq = "";
      return steps.map((step) => (seq = extendSeq(seq, step.address)));
    };
    for (const route of [
      planRoute(game.vm, program.chunks!, "start", to),
      planRouteFallback(game.vm, program.chunks!, "start", to),
    ]) {
      expect(route === null).toBe(false);
      expect(route!.steps.map((step) => step.seq)).toEqual(canonical(route!.steps));
    }
  }, 120_000);
});
