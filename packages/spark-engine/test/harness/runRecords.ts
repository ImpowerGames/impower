import type { ProgramVmBackend } from "@impower/sparkdown/src/program/ProgramVmBackend";
import type { RunOptions, RunResult, Vm } from "@impower/sparkdown/src/vm";
import { programSession } from "@impower/sparkdown/test/program/programHarness";
import { vmBackendUnderTest } from "@impower/sparkdown/test/vmUnderTest";
import { compileProgram, requireChunks } from "./compileProgram";
import { gameUnderTest } from "./gameUnderTest";

export const MAIN_URI = "inmemory:///main.sd";

const SEED = 7;

export type Stepping = "batched" | "single";

export interface PlayOptions {
  readonly stepping?: Stepping;
  readonly executionStepLimit?: number;
  readonly prepare?: (game: RecordedGame) => void;
}

export type RecordedGame = ReturnType<typeof gameUnderTest>;

export interface Played {
  readonly game: RecordedGame;
  readonly records: unknown[];
  readonly runs: RunOptions[];
  readonly results: RunResult[];
  readonly note: (label: string) => void;
}

const runsOneInstruction = (game: RecordedGame): void => {
  const runner = (game as any)._runner;
  runner.runBatch = (): boolean | undefined => {
    const host = runner._host;
    const budget = runner._executionStepsRemaining;
    const run: RunResult = runner._vm.run({
      steps: 1,
      callbackSteps: budget,
      callDepth: runner._callDepthLimit,
      tunnelAtBase: runner.tunnelAtBase,
      recordBeatAddresses: true,
      recordExecuted: host.recordsExecuted,
      breakpoints: runner._breakpoints.addresses,
      watches: runner._breakpoints.watches.length > 0 ? "check" : "ignore",
    });
    runner._executionStepsRemaining -= Math.max(0, run.steps - 1);
    const overran = run.steps - 1 > budget;
    runner.noteRun(run, overran);
    runner._executedSince = run.executed;
    if (run.stop.kind === "chose") {
      runner.noteChoiceTaken(run.stop.choices, run.stop.index);
    }
    if (overran) {
      return undefined;
    }
    if (run.stop.kind === "depthLimit") {
      return runner.stopAtDepthLimit();
    }
    runner.queueShown(run.stop, runner.standAt(run.standing.previous));
    if (!host.simulating && run.breaks.length > 0) {
      host.notifyHitBreakpoint();
      return true;
    }
    return false;
  };
};

const watchedBackend = (
  runs: RunOptions[],
  results: RunResult[],
): ProgramVmBackend => ({
  create: (root, host, options) => {
    const created = vmBackendUnderTest.create(root, host, options);
    const vm: Pick<Vm, "reseed" | "reset" | "run"> = created.vm;
    vm.reseed(SEED);
    const reset = vm.reset.bind(vm);
    vm.reset = (seed = SEED) => reset(seed);
    const run = vm.run.bind(vm);
    vm.run = (asked = {}) => {
      if (!asked.recordBeatAddresses) {
        return run(asked);
      }
      runs.push(asked);
      const result = run(asked);
      results.push(result);
      return result;
    };
    return created;
  },
  update: (vm, root) => vmBackendUnderTest.update(vm, root),
});

type Compiled = ReturnType<typeof compileProgram>;

const programs = new Map<string, Compiled>();

const programOf = (source: string | Compiled): Compiled => {
  if (typeof source !== "string") {
    return source;
  }
  const known = programs.get(source);
  if (known) {
    return known;
  }
  const program = requireChunks(
    compileProgram(source, { seedBuiltinsIntoStory: true }),
  );
  programs.set(source, program);
  return program;
};

export const firstDifference = (
  a: unknown,
  b: unknown,
  path = "",
): string | null => {
  if (Object.is(a, b)) {
    return null;
  }
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) {
    return `${path}: ${JSON.stringify(a)?.slice(0, 1200)} against ${JSON.stringify(b)?.slice(0, 1200)}`;
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    const found = firstDifference(
      (a as Record<string, unknown>)[key],
      (b as Record<string, unknown>)[key],
      `${path}/${key}`,
    );
    if (found) {
      return found;
    }
  }
  return null;
};

const plain = (value: unknown): unknown =>
  value === undefined ? undefined : JSON.parse(JSON.stringify(value));

const stateOf = (game: RecordedGame) => ({
  standing: game.vm.standing(),
  stack: game.vm.stack(),
  executing: game.executingAddress,
  scene: game.sceneTracker.current,
  paths: game.runtimeState.pathsExecutedThisFrame.toArray(),
  conditions: game.runtimeState.conditionsEncountered,
  choices: game.runtimeState.choicesEncountered,
  frames: game.getThreads().map(({ id }) => game.getStackTrace(id)),
  steps: game.plannedRoute?.steps.map((step) => step.checkpoint ?? null),
  simulation: game.simulation,
  errors: game.routeErrors,
  ending: game.ending,
  checkpoints: game.checkpoints.length,
  save: game.save(),
});

export const recordGame = (source: string | Compiled, options: PlayOptions = {}): Played => {
  const runs: RunOptions[] = [];
  const results: RunResult[] = [];
  const game = gameUnderTest({
    program: programOf(source),
    now: () => 0,
    executionStepLimit: options.executionStepLimit,
    savesSceneEntries: true,
    vmBackend: watchedBackend(runs, results),
    setTimeout: (handler: Function) => {
      handler();
      return 0;
    },
  } as never);
  if (options.stepping === "single") {
    runsOneInstruction(game);
  }
  const records: unknown[] = [];
  game.connection.outgoing.addListener("*", (message) => {
    const { method, params } = message as { method?: string; params?: unknown };
    records.push(plain({ method, params }));
  });
  const { sceneTracker } = game;
  const observe = sceneTracker.observe.bind(sceneTracker);
  sceneTracker.observe = (scene, stack) => {
    const entered = observe(scene, stack);
    if (entered) {
      records.push(
        plain({
          entered,
          standing: game.vm.standing(),
          executing: game.executingAddress,
          save: game.save(),
        }),
      );
    }
    return entered;
  };
  options.prepare?.(game);
  const note = (label: string) => {
    records.push(plain({ label, state: stateOf(game) }));
  };
  return { game, records, runs, results, note };
};

export const playThrough = (
  played: Played,
  { turns = 12, picks = [] }: { turns?: number; picks?: readonly number[] } = {},
): void => {
  const { game, note } = played;
  game.start();
  note("started");
  let menus = 0;
  for (let turn = 0; turn < turns && !game.ending; turn += 1) {
    if (game.paused) {
      game.unpause();
    }
    if (game.vm.standing().status === "choosing") {
      game.chosePathToContinue(picks[menus] ?? 0);
      menus += 1;
    } else {
      game.continue();
    }
    note(`turn ${turn}`);
  }
};

export const withAnotherScene = (source: string): [before: Compiled, after: Compiled] => {
  const session = programSession(source, (compiler) =>
    compiler.configure({ seedBuiltinsIntoStory: true }),
  );
  const before = requireChunks(session.program);
  session.edit(source, `${source}\nscene another\n  Another.\nend\n`);
  return [before, requireChunks(session.program)];
};

export const playAcrossEdits = (
  { game, note }: Played,
  programs: readonly Compiled[],
  { turns = 12 }: { turns?: number } = {},
): void => {
  game.start();
  note("started");
  for (let turn = 0; turn < turns && !game.ending; turn += 1) {
    const saved = game.save();
    game.updateProgram(programs[(turn + 1) % programs.length]!);
    if (!game.load(saved)) {
      throw new Error(`The save of turn ${turn} did not load.`);
    }
    if (game.vm.standing().status === "choosing") {
      game.chosePathToContinue(0);
    } else {
      game.continue();
    }
    note(`turn ${turn}`);
  }
};

export const lineOf = (source: string, text: string): number => {
  const line = source.split("\n").findIndex((l) => l.trim() === text);
  if (line < 0) {
    throw new Error(`The script has no line "${text}".`);
  }
  return line;
};

export const reachLine = (played: Played, line: number): void => {
  const { game, note } = played;
  game.setStartFrom({ file: MAIN_URI, line });
  game.simulate();
  note(`reached line ${line}`);
};
