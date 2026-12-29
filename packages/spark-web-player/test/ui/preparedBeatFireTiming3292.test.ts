import { afterEach, describe, expect, test, vi } from "vitest";
import AnimationHold from "../../../spark-dom/src/classes/AnimationHold";
import AnimationPlayer from "../../../spark-dom/src/classes/AnimationPlayer";
import UIManager from "../../src/app/managers/UIManager";
import { createStubApp, installJSDOM } from "./domTestHarness";
import { FakeTransition } from "./transitionFakes.fixture";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const framesByHand = () => {
  const frames = new Map<number, FrameRequestCallback>();
  let last = 0;
  return {
    frames,
    request: (callback: FrameRequestCallback) => {
      frames.set(++last, callback);
      return last;
    },
    cancel: (id: number) => void frames.delete(id),
    run: (time: number) => {
      const due = [...frames.values()];
      frames.clear();
      due.forEach((callback) => callback(time));
    },
  };
};

async function setup() {
  const { overlay, win, restore } = installJSDOM();
  const app = createStubApp(overlay, () => {});
  (app as unknown as { answer: () => void }).answer = () => {};
  const ui = new UIManager(app);
  await ui.onInit();
  Object.defineProperty(win.document, "timeline", { configurable: true, value: { currentTime: 1000 } });
  const { frames, request, cancel, run } = framesByHand();
  const { requestAnimationFrame, cancelAnimationFrame } = win;
  Object.assign(win, { requestAnimationFrame: request, cancelAnimationFrame: cancel });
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
    Object.assign(win, { requestAnimationFrame, cancelAnimationFrame });
    ui.onDispose();
    win.close();
  });
  const pend = (params: unknown) => {
    (overlay as HTMLElement & { __sdBatch?: unknown }).__sdBatch = { params, ops: [], plan: new Map(), at: 0, lag: 0, owner: ui };
  };
  return {
    ui: internals,
    fired,
    dropped,
    frame: run,
    waiting: () => frames.size,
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

describe("a pause while a prepared batch waits to fire keeps the time it had left (I-4806)", () => {
  const paused = async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const t = await setup();
    const ui = t.ui as unknown as UIManager;
    const at = (time: number) => {
      (document.timeline as unknown as { currentTime: number }).currentTime = time;
      t.frame(time);
    };
    const params = { messages: [] };
    t.ui.applyBatch(params, [], new Map());
    at(1005);
    ui.onPause();
    return { t, ui, at, params };
  };

  test("it does not fire while the game is paused, by a frame or by its time limit", async () => {
    const { t, at } = await paused();
    at(1017);
    at(1200);
    vi.advanceTimersByTime(1000);
    expect(t.fired).toEqual([]);
  });

  test("it fires after the game goes on, once the time it had left has passed", async () => {
    const { t, ui, at, params } = await paused();
    at(1305);
    ui.onUnpause();
    at(1310);
    expect(t.fired).toEqual([]);
    at(1317);
    expect(t.fired).toEqual([params]);
  });

  test("a quick pause and resume leaves one frame check waiting, and none once it fires", async () => {
    const { t, ui } = await paused();
    ui.onUnpause();
    ui.onPause();
    ui.onUnpause();
    expect(t.waiting()).toBe(1);
    t.ui.flushPendingBatch(true);
    expect(t.waiting()).toBe(0);
  });

  test("a resume told twice does not put its time limit off", async () => {
    const { t, ui, params } = await paused();
    ui.onUnpause();
    vi.advanceTimersByTime(60);
    ui.onUnpause();
    vi.advanceTimersByTime(45);
    expect(t.fired).toEqual([params]);
  });

  test("a message that must show at once still fires it", async () => {
    const { t, params } = await paused();
    t.ui.flushPendingBatch(true);
    expect(t.fired).toEqual([params]);
  });
});

describe("a motion held by a pause goes on from where it stood (I-4525)", () => {
  const moving = () => {
    const target = document.body.appendChild(document.createElement("div"));
    const motion = new FakeTransition(target, "opacity", 300) as unknown as Animation & FakeTransition;
    const paint = (time: number) => {
      motion.timeline = { currentTime: time } as never;
    };
    paint(1000);
    motion.startTime = 1000;
    const hold = new AnimationHold();
    void hold.add(motion);
    cleanups.push(() => {
      hold.release();
      target.remove();
    });
    return { hold, motion, paint };
  };

  test("a pause before the motion has started again keeps its place, with one frame check waiting", () => {
    const { frames, request, cancel, run } = framesByHand();
    vi.stubGlobal("requestAnimationFrame", request);
    vi.stubGlobal("cancelAnimationFrame", cancel);
    cleanups.push(() => vi.unstubAllGlobals());
    const { hold, motion, paint } = moving();
    paint(1100);
    hold.pause(1100);
    hold.resume(1500);
    expect(frames.size).toBe(1);
    hold.pause(1520);
    expect(frames.size).toBe(0);
    expect(motion.currentTime).toBe(120);
    hold.resume(1900);
    expect(frames.size).toBe(1);
    expect(motion.playState).toBe("paused");
    paint(1910);
    run(1910);
    expect(motion.startTime).toBe(1780);
    expect(frames.size).toBe(0);
  });

  test("without animation frames it starts again by its time limit", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal("requestAnimationFrame", undefined);
    vi.stubGlobal("cancelAnimationFrame", undefined);
    cleanups.push(() => vi.unstubAllGlobals());
    const { hold, motion, paint } = moving();
    paint(1100);
    hold.pause(1100);
    hold.resume(1500);
    vi.advanceTimersByTime(99);
    expect(motion.playState).toBe("paused");
    vi.advanceTimersByTime(1);
    expect(motion.startTime).toBe(1400);
  });

  test("a motion given its start during a pause stays held until the game goes on", () => {
    const { hold, motion, paint } = moving();
    const player = new AnimationPlayer({} as never, hold);
    (player as unknown as { _instances: { animation: Animation }[] })._instances.push({ animation: motion });
    hold.pause(1000);
    paint(1050);
    player.retime(950);
    expect(motion.playState).toBe("paused");
    expect(motion.currentTime).toBe(100);
    hold.resume(1050);
    expect(motion.startTime).toBe(950);
  });
});
