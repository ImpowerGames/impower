// @vitest-environment node
import { describe, expect, test } from "vitest";
import AnimationHold from "../../../spark-dom/src/classes/AnimationHold";
import { PictureSwaps } from "../../src/app/managers/PictureSwaps";

const page = () => {
  const counts = { listed: 0, checked: 0 };
  const ownerDocument = {
    defaultView: { getComputedStyle: () => ({ display: "block" }) },
    getAnimations: () => {
      counts.listed += 1;
      return [];
    },
  };
  const element = (parentElement: unknown = null) => ({
    isConnected: true,
    parentElement,
    ownerDocument,
    children: [],
    checkVisibility: () => {
      counts.checked += 1;
      return true;
    },
  });
  return { counts, element };
};

const swapsOf = (drawing: unknown[], gate: { gated: boolean }) =>
  new PictureSwaps({ pictures: () => [], bending: () => [], drawing: () => drawing as Element[], gated: () => gate.gated });

const animationOf = (target: unknown, keyframes: Record<string, unknown>[]) =>
  ({ playState: "running", replaceState: "active", finished: new Promise(() => undefined), effect: { target, getKeyframes: () => keyframes } }) as unknown as Animation & { playState: string };

const watching = () => {
  const hold = new AnimationHold();
  const heard = new Map<string, (event: unknown) => void>();
  hold.watchStarts({
    addEventListener: (type: string, listener: (event: unknown) => void) => heard.set(type, listener),
    removeEventListener: (type: string) => heard.delete(type),
  } as unknown as Element);
  return { hold, starts: (target: unknown, pseudoElement = "") => heard.get("transitionrun")?.({ target, pseudoElement }) };
};

describe("the work of keeping fades in step (I-4992)", () => {
  test("a frame lists the page's animations once, however many elements change", () => {
    const { counts, element } = page();
    const parent = element();
    swapsOf(Array.from({ length: 100 }, () => element(parent)), { gated: false }).frame();
    expect(counts.listed).toBe(1);
  });

  test("a frame in which nothing changes does not list them", () => {
    const { counts } = page();
    swapsOf([], { gated: false }).frame();
    expect(counts.listed).toBe(0);
  });

  test.each([[true], [false]])("elements removed from one parent are looked at once (while a batch is put together: %s)", (gated) => {
    const { counts, element } = page();
    const parent = element();
    const swaps = swapsOf([], { gated });
    for (let i = 0; i < 100; i += 1) {
      swaps.removed(element(parent) as unknown as Element);
    }
    expect(counts).toEqual({ listed: 1, checked: 1 });
  });

  test("elements added to one parent, and what is in them, are looked at once in the next frame", () => {
    const { counts, element } = page();
    const parent = element();
    const swaps = swapsOf([], { gated: false });
    const place = (into: unknown) => {
      const added = element();
      swaps.placing(added as unknown as Element, into as Element);
      added.parentElement = into;
      return added;
    };
    for (let i = 0; i < 100; i += 1) {
      place(place(parent));
    }
    expect(counts).toEqual({ listed: 0, checked: 0 });
    swaps.frame();
    swaps.frame();
    expect(counts).toEqual({ listed: 1, checked: 1 });
  });

  test("an element added while a batch is put together still counts when the batch starts", () => {
    const { element } = page();
    const parent = element();
    const swaps = swapsOf([], { gated: true });
    const added = element();
    swaps.placing(added as unknown as Element, parent as unknown as Element);
    added.parentElement = parent;
    swaps.frame();
    expect(swaps.starting()).toEqual([parent]);
    expect(swaps.starting()).toEqual([]);
  });

  test("a removal before a batch does not hide one inside it", () => {
    const { element } = page();
    const parent = element();
    const gate = { gated: false };
    const swaps = swapsOf([], gate);
    swaps.removed(element(parent) as unknown as Element);
    expect(swaps.changing()).toEqual([]);
    gate.gated = true;
    swaps.removed(element(parent) as unknown as Element);
    expect(swaps.changing()).toEqual([parent]);
  });
});

describe("which animations the page draws (I-4992)", () => {
  test.each([
    ["clipPath", true],
    ["backgroundColor", true],
    ["opacity", false],
    ["transform", false],
  ])("one of %s: %s", (property, drawn) => {
    const target = page().element();
    const hold = new AnimationHold();
    void hold.add(animationOf(target, [{ offset: null, computedOffset: 0, easing: "linear", composite: "auto", [property]: "0" }]));
    expect(hold.drawing()).toEqual(drawn ? [target] : []);
  });

  test.each([
    ["the element itself", "", "width"],
    ["what a style draws before it", "::before", "height"],
  ])("those a style starts on %s, and no other of that element (I-5000)", (_, pseudoElement, property) => {
    const { hold, starts } = watching();
    const animations: ReturnType<typeof animationOf>[] = [];
    const target = Object.assign(page().element(), {
      getAnimations: ({ subtree }: { subtree: boolean }) => animations.filter(({ effect }) => subtree || !(effect as KeyframeEffect).pseudoElement),
    });
    const started = (property: string, pseudoElement: string | null, on: unknown = target) => {
      const animation = animationOf(on, [{ [property]: "0" }]);
      Object.assign(animation.effect!, { pseudoElement });
      animations.push(animation);
      return animation;
    };
    const own = started("width", null);
    const before = started("height", "::before");
    started("clipPath", null, page().element(target));
    starts(target, pseudoElement);
    expect(hold.drawing()).toEqual([target]);
    (property === "width" ? own : before).playState = "finished";
    expect(hold.drawing()).toEqual([]);
  });

  test("one a style starts after the hold is released does not count (I-5000)", () => {
    const { hold, starts } = watching();
    const target: object = Object.assign(page().element(), { getAnimations: () => [animationOf(target, [{ width: "0" }])] });
    starts(target);
    expect(hold.drawing()).toEqual([target]);
    hold.release();
    starts(target);
    expect(hold.drawing()).toEqual([]);
  });

  test("those a style starts are let go as they end, also while no frame asks what is drawn (I-5000)", () => {
    const { hold, starts } = watching();
    let looks = 0;
    for (let i = 0; i < 1000; i += 1) {
      const target: object = Object.assign(page().element(), { getAnimations: () => [animation] });
      const animation: Animation = animationOf(target, [{ width: "0" }]);
      starts(target);
      Object.defineProperty(animation, "playState", { get: () => ((looks += 1), "finished") });
    }
    looks = 0;
    hold.drawing();
    expect(looks).toBeLessThan(300);
  });

  test("one that has ended no longer counts", () => {
    const hold = new AnimationHold();
    const animation = animationOf(page().element(), [{ clipPath: "none" }]);
    void hold.add(animation);
    animation.playState = "finished";
    expect(hold.drawing()).toEqual([]);
  });
});
