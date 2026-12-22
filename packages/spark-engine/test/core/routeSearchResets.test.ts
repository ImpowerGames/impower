import { plainText } from "@impower/sparkdown/src/display/storyParts";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { planRoute, planRouteFallback } from "@impower/sparkdown/src/route";
import { Game } from "../../src/game/core/classes/Game";
import { requireChunks } from "../harness/compileProgram";
import {
  TOP_LEVEL_START,
  type ProgramAddress,
} from "@impower/sparkdown/src/compiler/types";
import { setGlobal } from "@impower/sparkdown/test/vmReads";
import { gameUnderTest } from "../harness/gameUnderTest";
import { storyOf } from "@impower/sparkdown/test/tsVmInternals";

const URI = "inmemory:///main.sd";

const NO_SUCH_ADDRESS: ProgramAddress = 2 ** 40;

const SRC = `store score = 0



scene start
  First line here.
  & score = 10
  Second line here.
  & score = 20
  Third line here.
end
`;
const TARGET_LINE = 9;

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
  });
  const result = compiler.compile({ textDocument: { uri: URI } });
  return requireChunks(result.program, "route-reset fixture");
}

function newGame(program: unknown) {
  return gameUnderTest({
    program: program as any,
    now: () => 0,
    setTimeout: ((fn: Function, _ms?: number, ...a: any[]) => {
      fn(...a);
      return 0;
    }) as any,
  } as any);
}

function countGlobalEvaluations(game: Game): () => number {
  const story = storyOf(game.vm) as any;
  const method = "runDeclarations";
  let count = 0;
  const original = story[method].bind(story);
  story[method] = (...args: unknown[]) => {
    count += 1;
    return original(...args);
  };
  return () => count;
}

function planTo(game: Game, program: any, line: number) {
  game.setStartFrom({ file: URI, line });
  const toPath = game.startAddress!;
  const fromPath = game.routeStartOf(toPath);
  return Game.planRoute(game.vm, program.chunks!, fromPath, toPath, {
    callerResetsStory: true,
  });
}

describe("route search resets (#650)", () => {
  test("a search and its replay evaluate the globals once", () => {
    const program = compileSrc(SRC);
    const game = newGame(program);
    const evaluations = countGlobalEvaluations(game);

    const route = planTo(game, program, TARGET_LINE);
    expect(route).not.toBeNull();
    game.patchAndSimulateRoute(route!);

    expect(game.simulation).toBe("success");
    expect(evaluations()).toBe(1);
  });

  test("a search on a story that has been advanced evaluates the globals", () => {
    const program = compileSrc(SRC);
    const game = newGame(program);
    expect(game.vm.start({ kind: "flow", name: "start" }).ok).toBe(true);
    game.vm.run();

    const evaluations = countGlobalEvaluations(game);
    const route = planTo(game, program, TARGET_LINE);

    expect(route).not.toBeNull();
    expect(evaluations()).toBeGreaterThanOrEqual(1);
  });

  test("a search after a global is written from outside evaluates the globals", () => {
    const program = compileSrc(SRC);
    const game = newGame(program);
    expect(game.vm.setGlobal("score", 999).ok).toBe(true);
    expect(game.vm.global("score")).toEqual({ ok: true, value: 999 });

    const evaluations = countGlobalEvaluations(game);
    const route = planTo(game, program, TARGET_LINE);

    expect(route).not.toBeNull();
    expect(evaluations()).toBeGreaterThanOrEqual(1);
  });

  test("a global written from outside leaves the story not pristine on the program engine (#1692)", () => {
    const program = compileSrc(SRC);
    const game = newGame(program);
    expect(game.vm.standing().untouched).toBe(true);

    setGlobal(game.vm, "score", 999);

    expect(game.vm.standing().untouched).toBe(false);
  });

  test("a found route leaves a story the caller can reset straight away", () => {
    const program = compileSrc(SRC);
    const game = newGame(program);

    const route = planTo(game, program, TARGET_LINE);
    expect(route).not.toBeNull();

    expect(() => game.vm.reset()).not.toThrow();
  });

  test("a search that finds no route leaves the story reset", () => {
    const program = compileSrc(SRC);
    const game = newGame(program);
    expect(game.vm.start({ kind: "flow", name: "start" }).ok).toBe(true);
    game.vm.run();
    expect(game.vm.standing().untouched).toBe(false);

    const route = planRoute(game.vm, program.chunks!, "start", NO_SUCH_ADDRESS, {
      callerResetsStory: true,
    });

    expect(route).toBeNull();
    expect(game.vm.standing()).toMatchObject({ untouched: true, status: "ready" });
  });

  test("a search whose VM fails mid-run leaves the VM usable", () => {
    const program = compileSrc(SRC);
    const game = newGame(program);
    game.setStartFrom({ file: URI, line: TARGET_LINE });
    const target = game.startAddress!;
    const story = storyOf(game.vm) as any;
    const original = story.ContinueAsync.bind(story);
    let planted = 0;
    story.ContinueAsync = (...args: unknown[]) => {
      if (planted === 0) {
        planted += 1;
        throw new Error("planted failure inside the search");
      }
      return original(...args);
    };

    planRoute(game.vm, program.chunks!, "start", target);
    story.ContinueAsync = original;

    expect(planted).toBe(1);
    expect(game.vm.standing().untouched).toBe(true);
    const run = game.vm.run();
    expect(run.stop.kind === "beat" && plainText(run.stop.beat.parts).trim()).toBe("First line here.");
  });

  test("a search that throws leaves the VM reset", () => {
    const program = compileSrc(SRC);
    const game = newGame(program);
    game.setStartFrom({ file: URI, line: TARGET_LINE });
    const target = game.startAddress!;

    expect(() =>
      planRoute(game.vm, program.chunks!, "start", target, {
        callerResetsStory: true,
        start: {
          key: "planted",
          enter: (vm) => {
            expect(vm.start({ kind: "flow", name: "start" }).ok).toBe(true);
            vm.run();
            throw new Error("planted failure inside the search");
          },
        },
      }),
    ).toThrow("planted failure inside the search");

    expect(game.vm.standing()).toMatchObject({ untouched: true, status: "ready" });
    expect(game.vm.start({ kind: "flow", name: "start" }).ok).toBe(true);
    const run = game.vm.run();
    expect(run.stop.kind === "beat" && plainText(run.stop.beat.parts).trim()).toBe("First line here.");
  });
});

const CONDITION = `store a = true

scene start
  if a then
    Took true.
  else
    Took false.
  end
end
`;

const queueFalseVerdict = (vm: Game["vm"]) => {
  expect(vm.start({ kind: "flow", name: "start" }).ok).toBe(true);
  const paused = vm.run({ stopAtBeats: false, decisions: "pause" });
  if (paused.stop.kind !== "decision") throw new Error(`stopped at ${paused.stop.kind}`);
  vm.extendDecisions([{ kind: "condition", site: paused.stop.site, value: false }]);
  vm.reset();
};

const firstLineOf = (vm: Game["vm"]) => {
  expect(vm.start({ kind: "flow", name: "start" }).ok).toBe(true);
  const run = vm.run();
  return run.stop.kind === "beat" ? plainText(run.stop.beat.parts).trim() : run.stop.kind;
};

describe("a verdict queued before a search throws", () => {
  test("outlives a reset of the VM", () => {
    const game = newGame(compileSrc(CONDITION));
    queueFalseVerdict(game.vm);
    expect(firstLineOf(game.vm)).toBe("Took false.");
  });

  test.each([
    ["the faithful search", planRoute],
    ["the fallback search", planRouteFallback],
  ] as const)("is gone after %s throws", (_name, planner) => {
    const program = compileSrc(CONDITION);
    const game = newGame(program);
    game.setStartFrom({ file: URI, line: 4 });
    const target = game.startAddress!;

    expect(() =>
      planner(game.vm, program.chunks!, "start", target, {
        callerResetsStory: true,
        start: {
          key: "planted",
          enter: (vm) => {
            queueFalseVerdict(vm);
            throw new Error("planted failure inside the search");
          },
        },
      }),
    ).toThrow("planted failure inside the search");

    expect(firstLineOf(game.vm)).toBe("Took true.");
  });
});

describe("a search for the top of the program, which no route reaches", () => {
  test("leaves the story reset and drops the verdicts queued before it", () => {
    const program = compileSrc(CONDITION);
    const game = newGame(program);
    queueFalseVerdict(game.vm);
    expect(game.vm.start({ kind: "flow", name: "start" }).ok).toBe(true);
    expect(game.vm.standing().untouched).toBe(false);

    const route = planRoute(game.vm, program.chunks!, "start", TOP_LEVEL_START, {
      callerResetsStory: true,
    });

    expect(route).toBeNull();
    expect(game.vm.standing()).toMatchObject({ untouched: true, status: "ready" });
    expect(firstLineOf(game.vm)).toBe("Took true.");
  });
});

const TWO_SCENES =`store score = 0

scene start
  First line here.
end

scene other
  Other first line.
  & score = 10
  Other second line.
end
`;

const SEEDED = `store score = 0

scene start
  if math.random(1, 2) == 1 then
    Heads.
  else
    Tails.
  end
  & score = 10
  Second line here.
end
`;

const firstLineUnder = (program: unknown, seed: number) => {
  const game = newGame(program);
  game.vm.reset(seed);
  const run = game.vm.run();
  return run.stop.kind === "beat" ? plainText(run.stop.beat.parts).trim() : run.stop.kind;
};

describe("a search from a start plan", () => {
  test("on an untouched story evaluates no globals for a scene after the first", () => {
    const program = compileSrc(TWO_SCENES);
    const game = newGame(program);
    expect(game.vm.standing().untouched).toBe(true);
    const evaluations = countGlobalEvaluations(game);
    game.setStartFrom({ file: URI, line: 9 });
    const toPath = game.startAddress!;

    const route = Game.planRoute(game.vm, program.chunks!, "other", toPath, {
      callerResetsStory: true,
      startPlans: game.startPlans,
    });

    expect(route).not.toBeNull();
    expect(evaluations()).toBe(0);
  });

  test("from the first scene of an untouched story takes the plan's seed without running the declarations, and finds the route a reset story finds", () => {
    const program = compileSrc(SEEDED);
    const searchFrom = (touch: boolean, planSeed: number) => {
      const game = newGame(program);
      if (touch) {
        expect(game.vm.start({ kind: "flow", name: "start" }).ok).toBe(true);
        game.vm.run();
      }
      expect(game.vm.standing().untouched).toBe(!touch);
      game.setStartFrom({ file: URI, line: 9 });
      const toPath = game.startAddress!;
      expect(game.routeStartOf(toPath)).toBe("start");
      const plan = { ...game.startPlan("start"), seed: planSeed };
      const evaluations = countGlobalEvaluations(game);
      const route = Game.planRoute(game.vm, program.chunks!, "start", toPath, {
        callerResetsStory: true,
        startPlans: () => plan,
      });
      expect(route).not.toBeNull();
      const seed = game.vm.saveValues().values.find((value) => value.key === "seed")?.value;
      const { steps, decisions, conditions, choices } = route!;
      return { evaluations: evaluations(), seed, route: { steps, decisions, conditions, choices } };
    };
    const firstLine = firstLineUnder(program, 5);
    const otherSeed = [...Array(50).keys()].map((n) => n + 6).find((seed) => firstLineUnder(program, seed) !== firstLine)!;
    expect(otherSeed).toBeDefined();

    for (const planSeed of [5, otherSeed]) {
      const untouched = searchFrom(false, planSeed);
      const touched = searchFrom(true, planSeed);
      expect(untouched.evaluations).toBe(0);
      expect(touched.evaluations).toBe(1);
      expect(untouched.seed).toBe(planSeed);
      expect(touched.seed).toBe(planSeed);
      expect(untouched.route).toEqual(touched.route);
    }
    expect(searchFrom(false, 5).route).not.toEqual(searchFrom(false, otherSeed).route);
  });

  test("on an advanced story evaluates the globals for a scene after the first", () => {
    const program = compileSrc(TWO_SCENES);
    const game = newGame(program);
    expect(game.vm.start({ kind: "flow", name: "start" }).ok).toBe(true);
    game.vm.run();
    const evaluations = countGlobalEvaluations(game);
    game.setStartFrom({ file: URI, line: 9 });
    const toPath = game.startAddress!;

    const route = Game.planRoute(game.vm, program.chunks!, "other", toPath, {
      callerResetsStory: true,
      startPlans: game.startPlans,
    });

    expect(route).not.toBeNull();
    expect(evaluations()).toBe(1);
  });
});
