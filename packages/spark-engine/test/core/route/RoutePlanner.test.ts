import { describe, expect, test } from "vitest";
import type { RoutePlan } from "@impower/sparkdown/src/route";
import { RuntimeState } from "../../../src/game/core/classes/RuntimeState";
import { ErrorType } from "../../../src/game/core/enums/ErrorType";
import { RoutePlanner, type PlannerHost } from "../../../src/game/core/route/RoutePlanner";
import type { Instructions } from "../../../src/game/core/types/Instructions";

const TARGET = 40;

const routeOf = (...addresses: number[]): RoutePlan => ({
  from: "main",
  to: TARGET,
  steps: addresses.map((address, i) => ({ seq: `s${i}`, address, decision: i })),
  decisions: [],
  conditions: [],
  choices: [],
});

const plannerOf = (runs: readonly number[], linesGathered = 0) => {
  const root = {};
  const tracked: string[] = [];
  const stored: number[] = [];
  const played: string[] = [];
  const runtime = new RuntimeState();
  const vm = {
    counts: () => ({ draws: 0, ambientReads: 0 }),
    decisionCursors: () => ({ taken: 1 }),
    setDecisions: () => {},
    trackWrites: (mode: string) => void tracked.push(mode),
    takeWriteSummary: () => ({ visits: [1], globals: [], tables: [2], captures: 0, random: false }),
    canSaveAt: () => true,
  };
  const checkpoints = {
    get length() {
      return stored.length;
    },
    kept: [],
    checkpointAt: (index: number) => ({ snapshot: stored.at(index) }),
    snapshotOf: (index: number) => stored[index],
    truncate: (count: number) => void (stored.length = Math.min(stored.length, count)),
    dropKept: () => {},
    keep: (count: number) => void (stored.length = Math.min(stored.length, count)),
  };
  const runner = {
    callDepthLimit: 100,
    endedAs: null,
    tunnelEndedAt: null,
    runtimeState: runtime,
    beginReplay: () => {},
    endInError: () => {},
    forgetExecuted: () => {},
    forgetTunnelEnd: () => {},
    jumpToFlow: () => {},
    lastExecutedDocumentLocation: () => null,
    tunnelsFrom: () => {},
  };
  const host: PlannerHost = {
    interpreter: { hasQueuedBeats: true, requeue: () => {} },
    checkpoints: checkpoints as never,
    system: {} as never,
    beats: {
      startingDisplayMode: "textbox",
      joinScreenLine: () => undefined,
      linesGathered: () => linesGathered,
      readsAhead: () => false,
      showSimulatedScreenLine: () => void played.push("screen line"),
      playNext: () => void played.push("next"),
    },
    startPlans: () => ({}) as never,
    startPlanKey: () => "",
    resetModules: () => {},
    replayStarted: () => {},
    replayEnded: () => {},
    simulationFailed: () => {},
    restoreCheckpoint: (index) => index < stored.length,
    restoreScreen: () => {},
    checkpoint: () => {
      stored.push(stored.length + 1);
      planner.noteCheckpoint();
    },
    play: () => {
      for (const address of runs) {
        planner.arriveAtTarget("ready", false);
        runner.runtimeState.recordExecution(address);
        planner.passed(address);
        if (address === TARGET) {
          for (let i = 0; i < 9 && planner.simulating; i += 1) {
            planner.arriveAtTarget("ready", false);
          }
          return;
        }
        planner.noteShown({ text: { line: [{ text: String(address) }] } } as unknown as Instructions);
        host.checkpoint();
      }
    },
  };
  const view = { root, program: { changes: { id: 1 } }, documentLocationOf: () => null };
  const planner = new RoutePlanner(vm as never, view as never, runner as never, host);
  return { planner, tracked, stored, played, host };
};

const metaOf = (planner: RoutePlanner): [number, any][] => [...(planner as any)._routeCheckpoints];

describe("a route's replay", () => {
  test("succeeds at its target, with each checkpoint knowing the step, the beat and the decisions behind it", () => {
    const { planner } = plannerOf([10, 20, 30, TARGET]);
    const route = routeOf(10, 20, 30, TARGET);
    planner.replayPatchedRoute(route);
    expect(planner.simulation).toBe("success");
    expect(planner.replaying).toBe(false);
    expect(route.steps.map((step) => step.checkpoint)).toEqual([undefined, 0, 1, 2]);
    expect(metaOf(planner).map(([index, meta]) => [index, meta.cursor, meta.shown?.text.line[0].text, meta.taken])).toEqual([
      [0, 1, "10", 1],
      [1, 2, "20", 1],
      [2, 3, "30", 1],
      [3, 4, "30", 1],
    ]);
  });

  test("first shows the lines that were waiting before the target ran", () => {
    const { planner, played, tracked } = plannerOf([10, TARGET], 2);
    planner.replayPatchedRoute(routeOf(10, TARGET));
    expect(played).toEqual(["next", "next", "screen line"]);
    expect(planner.simulation).toBe("success");
    expect(tracked).toEqual(["off", "on", "off"]);
  });

  test("reads on for the target's line while the lines before it still gather", () => {
    const { planner, played, host } = plannerOf([10, TARGET], 1);
    const answers = [true, true, false];
    host.beats.readsAhead = () => answers.shift()!;
    planner.replayPatchedRoute(routeOf(10, TARGET));
    expect(answers).toEqual([]);
    expect(played).toEqual(["next", "screen line"]);
  });

  test("does not end inside the target's line", () => {
    const { planner, host } = plannerOf([10, TARGET]);
    const inside: unknown[] = [];
    host.play = () => {
      planner.arriveAtTarget("ready", false);
      planner["_runner"].runtimeState.recordExecution(TARGET);
      inside.push(planner.arriveAtTarget("paused", false), planner.simulating);
      inside.push(planner.arriveAtTarget("ready", false), planner.simulating);
    };
    planner.replayPatchedRoute(routeOf(10, TARGET));
    expect(inside).toEqual([null, true, "reached", false]);
  });

  test("fails as diverged when the story stops short of the target", () => {
    const { planner } = plannerOf([10, 20]);
    planner.replayPatchedRoute(routeOf(10, 20, 30, TARGET));
    expect(planner.simulation).toBe("fail");
    expect(planner.simulationFailure).toBe("diverged");
    expect(planner.routeOfProgram()).toBeUndefined();
  });

  test("watches the writes of the target's own beat only", () => {
    const { planner, tracked } = plannerOf([10, 20, 30, TARGET]);
    planner.replayPatchedRoute(routeOf(10, 20, 30, TARGET));
    expect(tracked).toEqual(["off", "on", "off"]);
    expect(planner.routeTargetWrote).toBe(true);
    expect(planner.routeTargetVisits).toBe("1");
  });

  test("reports no writes when the program changed under the watch", () => {
    const { planner, host } = plannerOf([10, TARGET]);
    const play = host.play;
    host.play = () => {
      planner.passed(10);
      planner.loseTargetWatch();
      play();
    };
    planner.replayPatchedRoute(routeOf(10, TARGET));
    expect(planner.simulation).toBe("success");
    expect(planner.routeTargetWrote).toBeUndefined();
  });

  test("answers with a step's checkpoint only for the step asked about", () => {
    const { planner } = plannerOf([10, 20, 30, TARGET]);
    planner.replayPatchedRoute(routeOf(10, 20, 30, TARGET));
    expect(planner.stepCheckpoint("s2", { address: 30 })).toBe(1);
    expect(planner.stepCheckpoint("s2", { address: 31 })).toBeNull();
    expect(planner.stepCheckpoint("s2", { index: 1 })).toBeNull();
    expect(planner.stepCheckpoint("s2", { maxCheckpoint: 0 })).toBeNull();
    expect(planner.stepCheckpoint("s0")).toBeNull();
  });
});

describe("what the planner knows of a checkpoint", () => {
  test("is forgotten from a cut on", () => {
    const { planner } = plannerOf([10, 20, 30, TARGET]);
    planner.replayPatchedRoute(routeOf(10, 20, 30, TARGET));
    planner.forgetCheckpointsFrom(2);
    expect(metaOf(planner).map(([index]) => index)).toEqual([0, 1]);
  });

  test("is replaced by nothing when play takes a checkpoint in its place", () => {
    const { planner, stored } = plannerOf([10, 20, 30, TARGET]);
    planner.replayPatchedRoute(routeOf(10, 20, 30, TARGET));
    stored.length = 2;
    planner.noteCheckpoint();
    expect(metaOf(planner).map(([index]) => index)).toEqual([0]);
  });
});

describe("an error met in a replay", () => {
  test("belongs to the route until another starts", () => {
    const { planner, host } = plannerOf([10, TARGET]);
    const play = host.play;
    host.play = () => {
      planner.noteError("boom", ErrorType.Error, {} as never);
      play();
    };
    planner.replayPatchedRoute(routeOf(10, TARGET));
    expect(planner.routeErrors.map((error) => error.message)).toEqual(["boom"]);
    host.play = play;
    planner.replayPatchedRoute({ ...routeOf(10, TARGET), from: "other" });
    expect(planner.routeErrors).toEqual([]);
  });
});
