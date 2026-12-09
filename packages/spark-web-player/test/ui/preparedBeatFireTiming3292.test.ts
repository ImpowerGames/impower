import { afterEach, describe, expect, test, vi } from "vitest";
import AnimationHold from "../../../spark-dom/src/classes/AnimationHold";
import UIManager from "../../src/app/managers/UIManager";
import { createStubApp, installJSDOM } from "./domTestHarness";
import { FakeTransition } from "./transitionFakes.fixture";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function setup() {
  const { overlay, win, restore } = installJSDOM();
  const app = createStubApp(overlay, () => {});
  (app as unknown as { answer: () => void }).answer = () => {};
  const ui = new UIManager(app);
  await ui.onInit();
  Object.defineProperty(win.document, "timeline", { configurable: true, value: { currentTime: 1000 } });
  const frames: FrameRequestCallback[] = [];
  const request = win.requestAnimationFrame;
  win.requestAnimationFrame = ((callback: FrameRequestCallback) => frames.push(callback)) as typeof win.requestAnimationFrame;
  const internals = ui as unknown as {
    applyBeat: (params: unknown, ops: unknown[], plan: Map<unknown, unknown>) => void;
    busy: () => boolean;
    _beatMarks: { fired: (params: unknown) => void };
  };
  const fired: unknown[] = [];
  internals._beatMarks.fired = (params: unknown) => {
    fired.push(params);
  };
  cleanups.push(restore, () => {
    win.requestAnimationFrame = request;
    ui.onDispose();
    win.close();
  });
  const frame = (time: number) => {
    for (const callback of frames.splice(0)) {
      callback(time);
    }
  };
  return { ui: internals, fired, frame };
}

describe("an animation started while a beat is prepared waits for the beat to fire (I-3292)", () => {
  const animated = () => {
    const target = document.body.appendChild(document.createElement("div"));
    return new FakeTransition(target, "opacity", 300) as unknown as Animation & FakeTransition;
  };

  test("it is held until the gate opens, and only the gated animations start then", () => {
    const hold = new AnimationHold();
    const before = animated();
    void hold.add(before);
    hold.gate();
    const during = animated();
    void hold.add(during);
    expect(during.playState).toBe("paused");
    expect(before.playState).toBe("running");
    hold.open();
    expect(during.playState).toBe("running");
  });

  test("a game pause while the beat is prepared keeps it held when the beat fires, until the game resumes", () => {
    const hold = new AnimationHold();
    hold.gate();
    const during = animated();
    void hold.add(during);
    hold.pause();
    hold.open();
    expect(during.playState).toBe("paused");
    hold.resume();
    expect(during.playState).toBe("running");
  });

  test("a game resume while the beat is prepared starts the paused game's animations but not the beat's", () => {
    const hold = new AnimationHold();
    const before = animated();
    void hold.add(before);
    hold.pause();
    hold.gate();
    const during = animated();
    void hold.add(during);
    hold.resume();
    expect(before.playState).toBe("running");
    expect(during.playState).toBe("paused");
    hold.open();
    expect(during.playState).toBe("running");
  });
});

describe("a prepared beat fires a frame after it is prepared (I-3292)", () => {
  test("it does not fire on a frame that began before its preparation was a frame old, and fires on the next", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const t = await setup();
    const params = { messages: [] };
    t.ui.applyBeat(params, [], new Map());
    expect(t.fired).toEqual([]);
    expect(t.ui.busy(), "a prepared beat holds the next one").toBe(true);
    t.frame(1010);
    expect(t.fired).toEqual([]);
    t.frame(1017);
    expect(t.fired).toEqual([params]);
    expect(t.ui.busy()).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(t.fired).toEqual([params]);
  });

  test("it fires without animation frames, as in a hidden page, a short time after it is prepared", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const t = await setup();
    const params = { messages: [] };
    t.ui.applyBeat(params, [], new Map());
    vi.advanceTimersByTime(50);
    expect(t.fired).toEqual([]);
    vi.advanceTimersByTime(60);
    expect(t.fired).toEqual([params]);
    expect(t.ui.busy()).toBe(false);
    t.frame(2000);
    expect(t.fired).toEqual([params]);
  });

  test("a beat prepared while another waits to fire fires the earlier one first", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const t = await setup();
    const first = { messages: [] };
    const second = { messages: [] };
    t.ui.applyBeat(first, [], new Map());
    t.ui.applyBeat(second, [], new Map());
    expect(t.fired).toEqual([first]);
    t.frame(1020);
    expect(t.fired).toEqual([first, second]);
  });
});
