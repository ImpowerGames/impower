import { describe, expect, test } from "vitest";
import { animationEnded, scriptDriven, untilMotionEnds, type RunningAnimation } from "../../src/app/utils/motionEnded";

const running = (
  playState: string,
  timing: { iterations?: number | null; currentIteration?: number | null } = {},
): RunningAnimation & { playState: string; timing: typeof timing } => ({
  playState,
  timing,
  effect: { getComputedTiming: () => timing },
});

const never = () => false;

const counting = (onFrame: (frame: number) => void) => {
  let frames = 0;
  return {
    frames: () => frames,
    next: async () => {
      frames += 1;
      onFrame(frames);
    },
  };
};

describe("when the player says a played beat's motion has ended (#3077)", () => {
  test("an animation has ended once it is no longer running", () => {
    expect(animationEnded(running("finished", { iterations: 1, currentIteration: null }))).toBe(true);
    expect(animationEnded(running("idle", { iterations: 1, currentIteration: null }))).toBe(true);
    expect(animationEnded(running("paused", { iterations: Infinity, currentIteration: 0 }))).toBe(true);
    expect(animationEnded(running("running", { iterations: 3, currentIteration: 2 }))).toBe(false);
  });

  test("only animations the player starts from script count, not CSS transitions or animations", () => {
    expect(scriptDriven(running("running"))).toBe(true);
    expect(scriptDriven({ ...running("running"), transitionProperty: "opacity" })).toBe(false);
    expect(scriptDriven({ ...running("running"), animationName: "bounce" })).toBe(false);
  });

  test("an animation that repeats forever ends after its first pass", () => {
    expect(animationEnded(running("running", { iterations: Infinity, currentIteration: null }))).toBe(false);
    expect(animationEnded(running("running", { iterations: Infinity, currentIteration: 0 }))).toBe(false);
    expect(animationEnded(running("running", { iterations: Infinity, currentIteration: 1 }))).toBe(true);
  });

  test("the answer waits while the player still has something to show or the game is paused", async () => {
    let waiting = true;
    const clock = counting((frame) => {
      if (frame === 4) {
        waiting = false;
      }
    });
    await untilMotionEnds(never, () => waiting, () => [], clock.next);
    expect(clock.frames()).toBe(5);
  });

  test("the answer waits for every running animation, a looping one for one pass", async () => {
    const fade = running("running", { iterations: 1, currentIteration: 0 });
    const loop = running("running", { iterations: Infinity, currentIteration: 0 });
    const clock = counting((frame) => {
      if (frame === 3) {
        fade.playState = "finished";
      }
      if (frame === 5) {
        loop.timing.currentIteration = 1;
      }
    });
    await untilMotionEnds(never, never, () => [fade, loop], clock.next);
    expect(clock.frames()).toBe(6);
  });

  test("an animation that starts while the answer waits is waited for too", async () => {
    const list: ReturnType<typeof running>[] = [];
    const late = running("running", { iterations: 1, currentIteration: 0 });
    const clock = counting((frame) => {
      if (frame === 1) {
        list.push(late);
      }
      if (frame === 4) {
        late.playState = "finished";
      }
    });
    await untilMotionEnds(never, never, () => list, clock.next);
    expect(clock.frames()).toBe(5);
  });

  test("a stopped wait ends without waiting for its motion", async () => {
    let stopped = false;
    const clock = counting((frame) => {
      if (frame === 2) {
        stopped = true;
      }
    });
    await untilMotionEnds(() => stopped, never, () => [running("running", { iterations: 1, currentIteration: 0 })], clock.next);
    expect(clock.frames()).toBe(2);
  });
});
