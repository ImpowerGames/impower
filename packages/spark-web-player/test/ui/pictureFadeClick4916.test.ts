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

const running = (h: Harness, place: string) => {
  const drawn = [...h.overlay.querySelectorAll(`.${place} .instance`)];
  expect(h.overlay.querySelectorAll(`.${place}`)).toHaveLength(1);
  return animations.filter((a) => drawn.includes(a.effect.target) && Number.isFinite(a.end) && a.end > 0 && a.playState === "running");
};

const pictures = (h: Harness, place: string) =>
  [...h.overlay.querySelectorAll(`.${place} .instance`)].map((el) => el.outerHTML.match(/square|circle/)?.[0]);

const fade = { using: "screenfade", over: 9 };
const square = { control: "show", assets: ["square"] };
const circle = { control: "show", assets: ["circle"] };

describe("a click that completes a line ends the picture motion an earlier line left running (#4916)", () => {
  test.each([
    ["a line of words", {}],
    ["a line with a picture in another place", { portrait: [circle] }],
    ["a line that replaces the picture", { backdrop: [circle] }],
    ["a line that replaces the picture with a fade of its own", { backdrop: [{ ...circle, ...fade }] }],
    ["a line that animates the picture", { backdrop: [{ control: "animate", with: [{ name: "shake" }], over: 5 }] }],
  ])("on %s", async (_, image: Record<string, object[]>) => {
    const h = await setup();
    await play(h, { backdrop: [{ ...square, ...fade }] });
    expect(running(h, "backdrop").length).toBeGreaterThan(0);
    at(250);
    const c = await play(h, image);
    expect(running(h, "backdrop").length).toBeGreaterThan(0);
    at(500);
    click(c);
    await pump(h);
    expect(running(h, "backdrop")).toEqual([]);
    expect(new Set(pictures(h, "backdrop"))).toEqual(new Set([image["backdrop"]?.[0] && "assets" in image["backdrop"][0] ? "circle" : "square"]));
  });

  test("several lines later", async () => {
    const h = await setup();
    await play(h, { backdrop: [{ ...square, ...fade }] });
    at(250);
    await play(h);
    at(500);
    await play(h, { portrait: [circle] });
    at(750);
    const c = await play(h);
    expect(running(h, "backdrop").length).toBeGreaterThan(0);
    click(c);
    await pump(h);
    expect(running(h, "backdrop")).toEqual([]);
  });

  test("a line that starts while the picture fades does not end the fade by itself", async () => {
    const h = await setup();
    await play(h, { backdrop: [{ ...square, ...fade }] });
    const before = running(h, "backdrop");
    at(250);
    await play(h);
    expect(running(h, "backdrop")).toEqual(before);
  });

  test("a picture whose fade has ended is not written again", async () => {
    const h = await setup();
    await play(h, { backdrop: [{ ...square, using: "screenfade", over: 1 }] });
    at(5000);
    await pump(h);
    const drawn = [...h.overlay.querySelectorAll(".backdrop .instance")];
    const played = animations.length;
    expect(drawn.length).toBeGreaterThan(0);
    const c = await play(h);
    click(c);
    await pump(h);
    expect([...h.overlay.querySelectorAll(".backdrop .instance")]).toEqual(drawn);
    expect(animations.slice(played).filter((a) => a.effect.target.closest(".backdrop"))).toEqual([]);
  });
});
