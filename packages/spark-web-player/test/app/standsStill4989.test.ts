import { describe, expect, test } from "vitest";
import { DrawAhead, type DrawAheadHost } from "../../src/app/managers/DrawAhead";
import { endAfter, remainingMs } from "../../src/app/utils/remainingMs";

const motion = (state: { playState: string; playbackRate: number }) => {
  const asked: string[] = [];
  const animation = {
    ...state,
    currentTime: 100,
    effect: { target: null, getComputedTiming: () => ({ endTime: 300 }) },
    get finished() {
      asked.push("finished");
      this.playState = "finished";
      return Promise.resolve();
    },
  };
  const element = { getAnimations: () => [animation] } as unknown as HTMLElement;
  return { animation: animation as unknown as globalThis.Animation, element, asked };
};

class Settling extends DrawAhead {
  settle(): Promise<boolean> {
    return this.settled(this.run);
  }
}

const settle = (element: HTMLElement) => new Settling({ overlay: () => element, busy: () => false } as unknown as DrawAheadHost).settle();

describe.each([
  ["paused", { playState: "paused", playbackRate: 1 }],
  ["held by its rate", { playState: "running", playbackRate: 0 }],
])("a motion that stands still because it is %s (I-4989)", (_, state) => {
  test("has no end in sight", () => {
    const { element, animation } = motion(state);
    expect(remainingMs(element, true)).toBe(Infinity);
    expect(endAfter(animation, 1000, 1016, false)).toBe(0);
    expect(endAfter(animation, 1000, 1016, true)).toBe(1216);
  });

  test("does not keep pictures from being drawn ahead", async () => {
    const { element, asked } = motion(state);
    expect(await settle(element)).toBe(true);
    expect(asked).toEqual([]);
  });
});

test("a motion that runs is waited for (I-4989)", async () => {
  const { element, asked } = motion({ playState: "running", playbackRate: 1 });
  expect(remainingMs(element, true)).toBe(200);
  expect(await settle(element)).toBe(true);
  expect(asked).toEqual(["finished"]);
});
