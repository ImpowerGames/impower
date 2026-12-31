// @vitest-environment node
import { describe, expect, test } from "vitest";
import { registerPageTick } from "../../../spark-dom/src/utils/tickWithPage";
import { PictureSwaps } from "../../src/app/managers/PictureSwaps";

class Picture {
  isConnected = true;
  parentElement = null;
  ownerDocument = {};
  animations: Step[] = [];
  getAnimations = () => this.animations;
}

type Frames = Record<string, unknown>[];

const TO_NOTHING: Frames = [{ offset: null, opacity: "0" }];

const FROM_NOTHING: Frames = [{ offset: null, opacity: "0" }, { offset: null, opacity: "1" }];

const SHAKE: Frames = [{ offset: null, transform: "none" }, { offset: null, transform: "translate(1px)" }];

const FLASH: Frames = [{ offset: null, opacity: "1" }, { offset: 0.5, opacity: "0" }, { offset: null, opacity: "1" }];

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
  constructor(target: Picture, activeDuration: number, keyframes: Frames = [], timing: { direction?: string; iterations?: number } = {}) {
    this.effect = {
      target,
      getComputedTiming: () => ({ activeDuration, endTime: activeDuration }),
      getTiming: () => timing,
      getKeyframes: () => keyframes,
    };
    target.animations.push(this);
  }
}

const stage = () => {
  const layer = new Picture();
  const pictures = [new Picture(), new Picture()];
  const gate = { gated: true };
  const swaps = new PictureSwaps({ pictures: () => pictures as unknown as Element[], bending: () => [], drawing: () => [], gated: () => gate.gated });
  const note = (shows: Step[], leaves: Step[] = []) =>
    swaps.note({
      layer: layer as unknown as Element,
      pictures: pictures as unknown as Element[],
      steps: [...shows, ...leaves] as unknown as Animation[],
      leaves: leaves as unknown as Animation[],
    });
  return { layer, old: pictures[0]!, next: pictures[1]!, swaps, note, gate };
};

describe("which pictures change in one frame (I-4942)", () => {
  test("a picture swapped at once counts until its last step has ended", async () => {
    const { layer, old, next, swaps, note } = stage();
    const [show, hide] = [new Step(next, 0), new Step(old, 0)];
    note([show], [hide]);
    expect(swaps.changing()).toEqual([layer]);
    hide.end();
    await hide.finished;
    expect(swaps.changing()).toEqual([layer]);
    show.end();
    await show.finished;
    expect(swaps.changing()).toEqual([]);
  });

  test("pictures that dissolve into each other do not count, though each also takes a step at once", () => {
    const { layer, old, next, swaps, note } = stage();
    note([new Step(layer, 0), new Step(next, 0), new Step(next, 300, FROM_NOTHING)], [new Step(old, 0), new Step(old, 300, TO_NOTHING)]);
    expect(swaps.changing()).toEqual([]);
  });

  test.each([
    ["moves", SHAKE],
    ["flashes", FLASH],
    ["only then fades out", TO_NOTHING],
  ])("a picture that %s as it arrives still arrives at once", (_, keyframes) => {
    const { layer, next, swaps, note } = stage();
    note([new Step(next, 0), new Step(next, 300, keyframes)]);
    expect(swaps.changing()).toEqual([layer, next]);
  });

  test("a fade played in reverse is read from the end it starts at", () => {
    const { layer, next, swaps, note } = stage();
    note([new Step(next, 0), new Step(next, 300, TO_NOTHING, { direction: "reverse" })]);
    expect(swaps.changing()).toEqual([]);
    note([new Step(next, 0), new Step(next, 300, FROM_NOTHING, { direction: "reverse" })]);
    expect(swaps.changing()).toEqual([layer, next]);
  });

  test("a layer that fades out before its hide, or in after its show, does not count", () => {
    const { layer, swaps, note } = stage();
    note([], [new Step(layer, 300, TO_NOTHING), new Step(layer, 0)]);
    note([new Step(layer, 0), new Step(layer, 300, FROM_NOTHING)]);
    expect(swaps.changing()).toEqual([]);
  });

  test("a picture swapped inside a layer that fades counts", () => {
    const { layer, old, next, swaps, note } = stage();
    note([new Step(next, 0)], [new Step(old, 0), new Step(layer, 300, TO_NOTHING), new Step(layer, 0)]);
    expect(swaps.changing()).toEqual([layer]);
  });

  test("a layer hidden at once counts while its pictures dissolve, and takes the dissolving pictures along", () => {
    const { layer, old, next, swaps, note } = stage();
    note([new Step(next, 300, FROM_NOTHING)], [new Step(layer, 0), new Step(old, 300, TO_NOTHING)]);
    expect(swaps.changing()).toEqual([layer, old, next]);
  });

  test("a picture removed while a batch is put together counts until the batch starts, and one removed at any other time does not", () => {
    const { layer, swaps, gate } = stage();
    const content = Object.assign(layer, { firstElementChild: {} }) as unknown as Element;
    swaps.removing(content);
    expect(swaps.changing()).toEqual([layer]);
    expect(swaps.starting()).toEqual([layer]);
    expect(swaps.changing()).toEqual([]);
    gate.gated = false;
    swaps.removing(content);
    expect(swaps.changing()).toEqual([]);
  });

  test("a change that is over when it is noted hands the running fades to the page at once", () => {
    const { layer, next, note } = stage();
    const fade = new Step(layer, 300, TO_NOTHING);
    const shown = new Step(next, 0);
    shown.playState = "finished";
    const set: Frames[] = [];
    const defaultView = { CSS: { registerProperty: () => undefined } };
    registerPageTick(defaultView as unknown as Window);
    Object.assign(layer, { ownerDocument: { defaultView, getAnimations: () => layer.animations } });
    Object.assign(fade.effect, { getKeyframes: () => TO_NOTHING.map((frame) => ({ ...frame, computedOffset: 1 })), setKeyframes: (frames: Frames) => set.push(frames) });
    note([shown]);
    expect(set).toHaveLength(1);
    expect(set[0]!.every((frame) => "--page-tick" in frame)).toBe(true);
  });
});
