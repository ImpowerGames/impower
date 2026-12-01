import { describe, expect, test } from "vitest";
import { animationEnded, untilMotionEnds, type RunningAnimation } from "../../src/app/utils/motionEnded";

const running = (
  playState: string,
  timing: { iterations?: number | null; currentIteration?: number | null } = {},
): RunningAnimation & { playState: string; timing: typeof timing } => ({
  playState,
  timing,
  effect: { getComputedTiming: () => timing },
});

describe("when the player says a played beat's motion has ended (#3077)", () => {
  test("an animation has ended once it has finished or been cancelled", () => {
    expect(animationEnded(running("finished", { iterations: 1, currentIteration: null }))).toBe(true);
    expect(animationEnded(running("idle", { iterations: 1, currentIteration: null }))).toBe(true);
    expect(animationEnded(running("running", { iterations: 3, currentIteration: 2 }))).toBe(false);
  });

  test("a paused animation does not hold the answer, but a paused game does", async () => {
    expect(animationEnded(running("paused", { iterations: Infinity, currentIteration: 0 }))).toBe(true);
    let held = true;
    let frames = 0;
    await untilMotionEnds(
      () => held,
      () => [running("paused", { iterations: 1, currentIteration: 0 })],
      async () => {
        frames += 1;
        if (frames === 4) {
          held = false;
        }
      },
    );
    expect(frames).toBe(5);
  });

  test("an animation that repeats forever ends after its first pass", () => {
    expect(animationEnded(running("running", { iterations: Infinity, currentIteration: null }))).toBe(false);
    expect(animationEnded(running("running", { iterations: Infinity, currentIteration: 0 }))).toBe(false);
    expect(animationEnded(running("running", { iterations: Infinity, currentIteration: 1 }))).toBe(true);
  });

  test("the answer waits for every animation and for a beat the player has not shown yet", async () => {
    const fade = running("running", { iterations: 1, currentIteration: 0 });
    const loop = running("running", { iterations: Infinity, currentIteration: 0 });
    let pendingBeat = true;
    let frames = 0;
    let answered = false;
    const done = untilMotionEnds(
      () => pendingBeat,
      () => [fade, loop],
      async () => {
        frames += 1;
        if (frames === 3) {
          pendingBeat = false;
        }
        if (frames === 5) {
          fade.playState = "finished";
        }
        if (frames === 7) {
          loop.timing.currentIteration = 1;
        }
      },
    ).then(() => {
      answered = true;
    });
    await done;
    expect(answered).toBe(true);
    expect(frames).toBe(8);
  });

  test("an animation that starts while the answer waits is waited for too", async () => {
    const list: ReturnType<typeof running>[] = [];
    let frames = 0;
    const late = running("running", { iterations: 1, currentIteration: 0 });
    await untilMotionEnds(
      () => false,
      () => list,
      async () => {
        frames += 1;
        if (frames === 1) {
          list.push(late);
        }
        if (frames === 4) {
          late.playState = "finished";
        }
      },
    );
    expect(frames).toBe(5);
  });
});
