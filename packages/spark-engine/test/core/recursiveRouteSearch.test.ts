import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import {
  faithfulBudget,
  lastSearchStats,
} from "@impower/sparkdown/src/compiler/utils/planRoute";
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
});
