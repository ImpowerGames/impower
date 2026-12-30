// @vitest-environment node
import { describe, expect, test } from "vitest";
import { PictureSwaps } from "../../src/app/managers/PictureSwaps";

class Picture {
  isConnected = true;
  animations: Step[] = [];
  getAnimations = () => this.animations;
}

class Step {
  playState = "running";
  end!: () => void;
  finished = new Promise<void>((resolve) => {
    this.end = () => {
      this.playState = "finished";
      resolve();
    };
  });
  effect;
  constructor(target: Picture, activeDuration: number) {
    this.effect = { target, getComputedTiming: () => ({ activeDuration, endTime: activeDuration }) };
    target.animations.push(this);
  }
}

const stage = () => {
  const layer = new Picture();
  const pictures = [new Picture(), new Picture()];
  const swaps = new PictureSwaps(() => pictures as unknown as Element[]);
  const note = (steps: Step[], hides: Step[] = []) =>
    swaps.note({ layer: layer as unknown as Element, pictures: pictures as unknown as Element[], steps: steps as unknown as Animation[], hides: hides as unknown as Animation[] });
  return { layer, old: pictures[0]!, next: pictures[1]!, swaps, note };
};

describe("which pictures change in one frame (I-4942)", () => {
  test("a picture swapped at once counts until its last step has ended", async () => {
    const { layer, old, next, swaps, note } = stage();
    const steps = [new Step(old, 0), new Step(next, 0)];
    note(steps);
    expect(swaps.swapping()).toEqual([layer]);
    steps[0]!.end();
    await steps[0]!.finished;
    expect(swaps.swapping()).toEqual([layer]);
    steps[1]!.end();
    await steps[1]!.finished;
    expect(swaps.swapping()).toEqual([]);
  });

  test("pictures that dissolve into each other do not count, though each also takes a step at once", () => {
    const { layer, old, next, swaps, note } = stage();
    note([new Step(layer, 0), new Step(old, 0), new Step(old, 300), new Step(next, 0), new Step(next, 300)]);
    expect(swaps.swapping()).toEqual([]);
  });

  test("a layer hidden at once counts while its pictures dissolve, and takes the dissolving pictures along", () => {
    const { layer, old, next, swaps, note } = stage();
    const hide = new Step(layer, 0);
    note([hide, new Step(old, 300), new Step(next, 300)], [hide]);
    expect(swaps.swapping()).toEqual([layer, old, next]);
  });
});
