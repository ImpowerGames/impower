import { afterEach, describe, expect, test, vi } from "vitest";
import AnimationHold from "../../../spark-dom/src/classes/AnimationHold";
import AnimationPlayer from "../../../spark-dom/src/classes/AnimationPlayer";
import { PreparedStart } from "../../src/app/managers/PreparedStart";
import UIManager from "../../src/app/managers/UIManager";
import { ToldStart } from "../../src/app/morph/ToldStart";
import { captureProperty, restoreProperty } from "./domGlobalsRegistry";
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
    applyBatch: (params: unknown, ops: unknown[], plan: Map<unknown, unknown>) => void;
    busy: () => boolean;
    drainWaiting: () => void;
    flushPendingBatch: (force?: boolean) => void;
    onDispose: () => void;
    _waitingBatches: unknown[];
    applyBatchOps: (params: unknown, ops: unknown[], plan: Map<unknown, unknown>) => boolean;
    _batchMarks: { fired: (params: unknown) => void; dropped: (params: unknown) => void };
  };
  let moves = true;
  internals.applyBatchOps = () => moves;
  const fired: unknown[] = [];
  internals._batchMarks.fired = (params: unknown) => {
    fired.push(params);
  };
  const dropped: unknown[] = [];
  internals._batchMarks.dropped = (params: unknown) => {
    dropped.push(params);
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
  const pend = (params: unknown) => {
    (overlay as HTMLElement & { __sdBatch?: unknown }).__sdBatch = { params, ops: [], plan: new Map(), at: 0, lag: 0, owner: ui };
  };
  return {
    ui: internals,
    fired,
    dropped,
    frame,
    pend,
    still: () => {
      moves = false;
    },
  };
}

describe("an animation started while a batch is prepared waits for the batch to fire (I-3292)", () => {
  const animated = () => {
    const target = document.body.appendChild(document.createElement("div"));
    cleanups.push(() => target.remove());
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

  test.each([
    ["a fade waits for it", 300, false, -10],
    ["what has a time of its own keeps that time", 300, true, 0],
    ["what shows at once is shown", 0, false, 0],
  ])("where the start is still to come, %s (I-4469)", (_, duration, timed, time) => {
    const hold = new AnimationHold();
    hold.gate();
    const target = document.body.appendChild(document.createElement("div"));
    cleanups.push(() => target.remove());
    const animation = new FakeTransition(target, "opacity", duration) as unknown as Animation;
    void hold.add(animation, timed);
    animation.pause();
    animation.currentTime = 0;
    hold.open(10);
    expect(animation.currentTime).toBe(time);
  });

  test.each([
    ["a fade begun with the line starts when the words were told", 300, 50, 1080, 1030],
    ["a picture shown at once is not hidden until the words' start", 0, 0, 1080, 1000],
    ["a fade keeps the line's time where no words were told a start", 300, 50, undefined, 950],
  ])("where a timer starts the batch before the page draws again, %s (I-4876)", (_, duration, begun, told, starts) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const hold = new AnimationHold();
    hold.gate();
    const target = document.body.appendChild(document.createElement("div"));
    cleanups.push(() => target.remove());
    const animation = new FakeTransition(target, "opacity", duration) as unknown as Animation & FakeTransition;
    animation.timeline = { currentTime: 1000 } as never;
    void hold.add(animation, true);
    animation.pause();
    animation.currentTime = begun;
    const prepared = new PreparedStart<string>({
      hold,
      morphs: () => undefined,
      view: () => ({ requestAnimationFrame: () => 0 }) as never,
      now: () => 1000,
      preciseNow: () => 1080,
      lag: () => 0,
      framed: () => false,
      inFrame: (run) => run(),
      fired: () => {},
      dropped: () => {},
      drain: () => {},
    });
    prepared.arm("line", false);
    prepared.tell(told);
    vi.advanceTimersByTime(100);
    expect(animation.playState).toBe("running");
    expect(animation.startTime).toBe(starts);
  });

  test.each([
    ["given no start", [], false],
    ["given the line's time", [1200], true],
    ["that follow another from now on", [1200, undefined, false], false],
  ] as [string, Parameters<AnimationPlayer["play"]>, boolean][])("animations played %s keep their time only if it is the line's (I-4469)", async (_, given, timed) => {
    const added = vi.fn(() => Promise.resolve());
    const player = new AnimationPlayer(undefined as never, { add: added } as never);
    const animation = Object.assign(animated(), { play: () => {} });
    (player as unknown as { _instances: unknown[] })._instances.push({ element: animation.effect.target, animation });
    const page = document as unknown as Record<string, unknown>;
    const timeline = captureProperty(page, "timeline");
    cleanups.push(() => restoreProperty(page, "timeline", timeline));
    Object.defineProperty(page, "timeline", { configurable: true, value: { currentTime: 1000 } });
    await player.play(...given);
    expect(added).toHaveBeenCalledWith(animation, timed);
  });

  test("a game pause while the batch is prepared keeps it held when the batch fires, until the game resumes", () => {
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

  test("a game resume while the batch is prepared starts the paused game's animations but not the batch's", () => {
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

  test.each([
    ["a frame that comes after it", 1050, 1000, 1000],
    ["a frame drawn before it", 1050, 1080, 1080],
  ])("the batch's animations start at the time the words were told, in %s (I-4732)", (_, now, told, starts) => {
    const hold = new AnimationHold();
    hold.gate();
    const during = animated();
    during.timeline = { currentTime: 1000 } as never;
    during.startTime = 1000;
    void hold.add(during);
    during.timeline = { currentTime: now } as never;
    hold.open(told);
    expect(during.playState).toBe("running");
    expect(during.startTime).toBe(starts);
  });

  test("a game pause that comes after the told time leaves out the time before the pause when the game resumes (I-4732)", () => {
    const hold = new AnimationHold();
    hold.gate();
    const during = animated();
    during.timeline = { currentTime: 1000 } as never;
    during.startTime = 1000;
    void hold.add(during);
    during.startTime = null;
    during.timeline = { currentTime: 1050 } as never;
    hold.pause();
    hold.open(1000);
    expect(during.playState).toBe("paused");
    during.timeline = { currentTime: 1550 } as never;
    hold.resume();
    expect(during.startTime).toBe(1500);
  });

  test("releasing the hold while the batch is prepared starts the batch's animations", () => {
    const hold = new AnimationHold();
    hold.gate();
    const during = animated();
    void hold.add(during);
    hold.release();
    expect(during.playState).toBe("running");
  });
});

describe("a line that moves nothing else starts its fade and its bend together (I-4469)", () => {
  const FRAME = 1000 / 60;

  const started = ({ framed = false, behind = 8, paused = false, told }: { framed?: boolean; behind?: number; paused?: boolean; told?: number }) => {
    let now = 1000;
    const start = new ToldStart();
    let fade = NaN;
    const prepared = new PreparedStart<string>({
      hold: { open: (at?: number) => (fade = at ?? now) } as never,
      morphs: () => ({ told: start, open: (_: boolean, lateness?: () => number) => start.set(lateness) }) as never,
      view: () => window,
      now: () => now,
      preciseNow: () => now + behind,
      lag: (at = now) => (paused ? at - 1000 : 0),
      framed: () => framed,
      inFrame: (run) => run(),
      fired: () => {},
      dropped: () => {},
      drain: () => {},
    });
    prepared.arm("line", true);
    prepared.tell(told);
    return {
      fade,
      bendAt: (frame: number) => {
        now = frame;
        return start.early ? undefined : now - start.late * 1000;
      },
    };
  };

  test.each([
    ["with no words", undefined],
    ["with words told to start then", 1000],
    ["with words told to start a frame later", 1000 + FRAME],
  ])("outside a frame, %s, both count from the last frame", (_, told) => {
    const { fade, bendAt } = started({ told });
    expect(fade).toBe(1000);
    expect(bendAt(1000 + FRAME)).toBeCloseTo(1000);
  });

  test("outside a frame the page is late for, both count from the last frame it missed", () => {
    const { fade, bendAt } = started({ behind: 138 });
    expect(fade).toBeCloseTo(1000 + 8 * FRAME);
    expect(bendAt(1000 + 9 * FRAME)).toBeCloseTo(fade);
  });

  test("while the game is paused, frames the page misses count for neither", () => {
    const { fade, bendAt } = started({ behind: 138, paused: true });
    expect(fade).toBe(1000);
    expect(bendAt(5000)).toBe(5000);
  });

  test("a frame that comes just before the fade's start leaves the bend its start", () => {
    const { fade, bendAt } = started({ behind: 20 });
    expect(bendAt(fade - 0.07)).toBeUndefined();
    expect(bendAt(fade + FRAME)).toBeCloseTo(fade);
  });

  test("inside a frame, the bend is drawn at once and carries no lateness into the next frame", () => {
    const { fade, bendAt } = started({ framed: true, told: 1000 });
    expect(fade).toBe(1000);
    expect(bendAt(1016)).toBe(1016);
  });
});

describe("a prepared batch fires a frame after it is prepared (I-3292)", () => {
  test("it does not fire on a frame that began before its preparation was a frame old, and fires on the next", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const t = await setup();
    const params = { messages: [] };
    t.ui.applyBatch(params, [], new Map());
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
    t.ui.applyBatch(params, [], new Map());
    vi.advanceTimersByTime(50);
    expect(t.fired).toEqual([]);
    vi.advanceTimersByTime(60);
    expect(t.fired).toEqual([params]);
    expect(t.ui.busy()).toBe(false);
    t.frame(2000);
    expect(t.fired).toEqual([params]);
  });

  test("a batch prepared while another waits to fire fires the earlier one first", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const t = await setup();
    const first = { messages: [] };
    const second = { messages: [] };
    t.ui.applyBatch(first, [], new Map());
    t.ui.applyBatch(second, [], new Map());
    expect(t.fired).toEqual([first]);
    t.frame(1020);
    expect(t.fired).toEqual([first, second]);
  });

  test("a batch that starts no layout motion fires at the end of the task that prepares it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const t = await setup();
    t.still();
    const timers = vi.getTimerCount();
    const params = { messages: [] };
    t.ui.applyBatch(params, [], new Map());
    expect(t.fired).toEqual([params]);
    expect(t.ui.busy()).toBe(false);
    expect(vi.getTimerCount()).toBe(timers);
  });

  test("a batch waits for a later frame exactly when its layout motion says it started motion", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const t = await setup();
    delete (t.ui as Partial<typeof t.ui>).applyBatchOps;
    const motion = (t.ui as unknown as { _layoutMotion: { play: () => boolean } })._layoutMotion;
    let started = true;
    motion.play = () => started;
    const moving = { messages: [] };
    t.ui.applyBatch(moving, [], new Map());
    expect(t.fired).toEqual([]);
    t.frame(1017);
    expect(t.fired).toEqual([moving]);
    started = false;
    const still = { messages: [] };
    t.ui.applyBatch(still, [], new Map());
    expect(t.fired).toEqual([moving, still]);
  });

  test("a message outside any numbered batch fires a prepared batch before it runs", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const t = await setup();
    const params = { messages: [] };
    t.ui.applyBatch(params, [], new Map());
    t.ui.flushPendingBatch(true);
    expect(t.fired).toEqual([params]);
    expect(t.ui.busy()).toBe(false);
  });

  test("a batch that waits behind one just prepared stays queued until that one fires, and is prepared in a later task", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const t = await setup();
    const first = { messages: [] };
    const second = { messages: [] };
    t.pend(first);
    t.ui._waitingBatches.push(second);
    t.ui.drainWaiting();
    expect(t.fired).toEqual([]);
    expect(t.ui._waitingBatches).toEqual([second]);
    const applied: unknown[] = [];
    const applyBatch = t.ui.applyBatch.bind(t.ui);
    t.ui.applyBatch = (params, ops, plan) => {
      applied.push(params);
      applyBatch(params, ops, plan);
    };
    t.frame(1017);
    expect(t.fired).toEqual([first]);
    expect(applied, "nothing is prepared in the task that fires a beat").toEqual([]);
    vi.advanceTimersByTime(0);
    expect(applied).toEqual([second]);
  });

  test("disposing the manager drops a prepared batch, its marks and its timer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const t = await setup();
    const timers = vi.getTimerCount();
    const params = { messages: [] };
    t.ui.applyBatch(params, [], new Map());
    expect(vi.getTimerCount()).toBe(timers + 1);
    t.ui.onDispose();
    expect(t.dropped).toEqual([params]);
    expect(vi.getTimerCount()).toBeLessThanOrEqual(timers);
    vi.advanceTimersByTime(1000);
    t.frame(2000);
    expect(t.fired).toEqual([]);
  });
});
