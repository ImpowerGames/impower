import { expect, test } from "vitest";
import { compileProgram } from "../harness/compileProgram";
import { gameUnderTest } from "../harness/gameUnderTest";
import { storyOf } from "@impower/sparkdown/test/tsVmInternals";

const SRC = `function spin()
  local n = 0
  while true do
    n = n + 1
  end
  return n
end

scene start
  BOB:
    Before the loop.

  BOB:
    Spinning {spin()}.
end
`;

const program = compileProgram(SRC, { seedBuiltinsIntoStory: true });

const runToCeiling = (limit: number) => {
  const game = gameUnderTest({
    program,
    now: () => 0,
    executionStepLimit: limit,
    setTimeout: (h: Function) => {
      h();
      return 0;
    },
  } as never);
  const errors: string[] = [];
  game.connection.outgoing.addListener("*", (m: any) => {
    if (m.method === "game/runtimeError") errors.push(m.params?.message);
  });
  game.start();
  let reads = 0;
  const wrap = (arr: any[]) =>
    new Proxy(arr, {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) reads++;
        return Reflect.get(target, key, receiver);
      },
    });
  const state = storyOf(game.vm).state as any;
  let stream = wrap(state.outputStream);
  Object.defineProperty(state, "outputStream", {
    configurable: true,
    get: () => stream,
    set: (v: any[]) => {
      stream = wrap(v);
    },
  });
  game.clickedToContinue();
  return { reads, errors };
};

test("a loop inside a string interpolation reaches the step ceiling with linear output-stream reads", () => {
  const small = runToCeiling(10_000);
  const large = runToCeiling(80_000);
  expect(small.errors).toEqual([
    "Execution exceeded 10000 steps: possible infinite loop",
  ]);
  expect(large.errors).toEqual([
    "Execution exceeded 80000 steps: possible infinite loop",
  ]);
  expect(small.reads).toBeGreaterThan(0);
  expect(large.reads, `10k steps read ${small.reads} stream items, 80k read ${large.reads}`).toBeLessThan(small.reads * 12);
}, 300_000);
