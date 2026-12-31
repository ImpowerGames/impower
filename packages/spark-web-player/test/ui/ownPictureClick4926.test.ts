import { Coordinator } from "@impower/spark-engine/src/game/core/classes/Coordinator";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { animations, TimedAnimation, TimedEffect, timeline } from "./timedAnimation";

const SOURCE = `override config.ui {
  layouts_initial = { }
}

replace layout main {
  content #kind=action #clear { text }
}
`;

const typed = [..."A typed line."].map((text, i) => ({ text, after: i * 0.05 }));

let previous: { Animation: unknown; KeyframeEffect: unknown; getComputedStyle: unknown; timeline: unknown };

beforeEach(() => {
  const g = globalThis as any;
  previous = { Animation: g.Animation, KeyframeEffect: g.KeyframeEffect, getComputedStyle: g.getComputedStyle, timeline: (document as any).timeline };
});

afterEach(() => {
  const g = globalThis as any;
  g.Animation = previous.Animation;
  g.KeyframeEffect = previous.KeyframeEffect;
  g.getComputedStyle = previous.getComputedStyle;
  Object.defineProperty(document, "timeline", { configurable: true, value: previous.timeline });
});

type Harness = Awaited<ReturnType<typeof createDOMHarness>>;

async function pump(h: Harness, c?: Coordinator<any>) {
  for (let i = 0; i < 20; i += 1) {
    await flushMicrotasks(10);
    (c as any)?._onTick?.(0);
    (h.ui as any).flushPendingBatch();
  }
  await flushMicrotasks(30);
}

async function setup() {
  const h = createDOMHarness(SOURCE, 0, { reactive: true, compose: true, autoOpenAll: false });
  await h.ready;
  h.game.module.ui.sweepReconcile();
  await flushMicrotasks(30);
  h.game.context.system.previewing = undefined;
  timeline.currentTime = 0;
  animations.length = 0;
  (globalThis as any).Animation = TimedAnimation;
  (globalThis as any).KeyframeEffect = TimedEffect;
  const view = h.overlay.ownerDocument.defaultView!;
  (globalThis as any).getComputedStyle = view.getComputedStyle.bind(view);
  Object.defineProperty(document, "timeline", { configurable: true, value: timeline });
  (view.Element.prototype as any).getAnimations = function (this: Element) {
    return animations.filter((a) => a.effect.target === this);
  };
  h.ui.morphs?.configure({ requestFrame: () => 0, cancelFrame: () => {} });
  const base = h.game.context.system.now();
  vi.spyOn(h.game.context.system, "now").mockImplementation(() => base + timeline.currentTime);
  await h.game.module.ui.openLayout("main", undefined, true);
  await pump(h);
  return h;
}

const at = (time: number) => {
  timeline.currentTime = time;
  animations.forEach((a) => a.update());
};

const click = (c: Coordinator<any>) => {
  c.onMessage({ jsonrpc: "2.0", method: "event", params: { type: "pointerdown", button: 0 } } as any);
  c.shouldContinue();
};

const play = async (h: Harness, image: Record<string, object[]> = {}) => {
  const c = new Coordinator(h.game, { end: 1, text: { action: typed }, ...(Object.keys(image).length > 0 ? { image } : {}) } as any);
  await pump(h, c);
  expect(c.shouldContinue()).toBe(0);
  return c;
};

const square = { control: "show", assets: ["square"] };
const shake = { name: "shake", over: 5 };

const playing = (h: Harness) => {
  expect(h.overlay.querySelectorAll(".backdrop")).toHaveLength(1);
  const backdrop = h.overlay.querySelector(".backdrop")!;
  return animations.filter((a) => backdrop.contains(a.effect.target) && a.playState === "running");
};

const moving = (h: Harness) => playing(h).filter((a) => Number.isFinite(a.end) && a.end > 0);

const named = (played: TimedAnimation[]) =>
  played.map((a) => `${a.effect.target.className} ${Object.keys(a.effect.getKeyframes()[0] ?? {}).join()} ${a.end}`);

const looping = (h: Harness) => playing(h).filter((a) => a.end === Infinity);

const shown = async () => {
  const h = await setup();
  await play(h, { backdrop: [square] });
  at(100);
  await pump(h);
  expect(named(playing(h))).toEqual([]);
  return h;
};

describe("a click that completes a line ends the animation the line plays on a picture's own holder (#4926)", () => {
  test.each([
    ["an animation", [{ control: "animate", with: [shake] }]],
    ["two animations", [{ control: "animate", with: [shake, { name: "pulse", over: 3 }] }]],
    ["an animation that starts later", [{ control: "animate", with: [{ ...shake, after: 2 }] }]],
    ["a fade that starts later", [{ control: "animate", with: [{ name: "fadeout", over: 5, after: 2 }] }]],
    ["an animation with a new picture", [{ control: "animate", assets: ["circle"], with: [shake] }]],
    ["a new picture with an animation", [{ control: "show", assets: ["circle"], with: [shake] }]],
    ["a new picture and then an animation", [{ control: "show", assets: ["circle"] }, { control: "animate", with: [shake] }]],
    ["a hide", [{ control: "hide", over: 5 }]],
    ["a hide with an animation", [{ control: "hide", with: [shake] }]],
    ["a hide and a later show", [{ control: "hide", over: 1 }, { control: "show", after: 2, over: 5 }]],
  ])("%s", async (_, backdrop: object[]) => {
    const h = await shown();
    const c = await play(h, { backdrop });
    expect(moving(h).length).toBeGreaterThan(0);
    at(350);
    click(c);
    await pump(h);
    expect(named(moving(h))).toEqual([]);
  });

  test("an animation an earlier line left running", async () => {
    const h = await shown();
    await play(h, { backdrop: [{ control: "animate", with: [shake] }] });
    const left = moving(h);
    expect(left.length).toBeGreaterThan(0);
    at(350);
    const c = await play(h);
    expect(moving(h)).toHaveLength(left.length);
    expect(left.every((a) => moving(h).includes(a))).toBe(true);
    at(600);
    click(c);
    await pump(h);
    expect(named(moving(h))).toEqual([]);
  });

  test("an animation that repeats without end goes on", async () => {
    const h = await shown();
    const c = await play(h, { backdrop: [{ control: "animate", with: [shake, { name: "pulse", over: 1, loop: true }] }] });
    const loops = looping(h);
    expect(loops.length).toBeGreaterThan(0);
    at(350);
    click(c);
    await pump(h);
    expect(named(moving(h))).toEqual([]);
    expect(loops.every((a) => looping(h).includes(a))).toBe(true);
  });

  test("a fade that repeats without end and starts later still fades", async () => {
    const h = await shown();
    const c = await play(h, { backdrop: [{ control: "animate", with: [{ name: "fadeout", over: 1, after: 2, loop: true }] }] });
    const [loop] = looping(h);
    expect(loop).toBeDefined();
    at(350);
    click(c);
    await pump(h);
    expect(named(moving(h))).toEqual([]);
    expect(looping(h).includes(loop!)).toBe(true);
    at(3000);
    await pump(h);
    expect(named([loop!])).toEqual(["backdrop opacity Infinity"]);
  });
});
