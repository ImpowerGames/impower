import { afterEach, describe, expect, test, vi } from "vitest";
import AnimationHold from "../../../spark-dom/src/classes/AnimationHold";
import { Clock } from "../../../spark-engine/src/game/core/classes/Clock";
import { MorphTimeline } from "../../../sparkdown/src/morph/timeline";
import { BendClock } from "../../src/app/managers/BendClock";
import { PreparedStart } from "../../src/app/managers/PreparedStart";
import UIManager from "../../src/app/managers/UIManager";
import { WordStarts } from "../../src/app/managers/WordStarts";
import { MorphPlayback, type Occurrence } from "../../src/app/morph/MorphPlayback";
import { createStubApp, flushMicrotasks, installJSDOM } from "./domTestHarness";
import { FakeTransition } from "./transitionFakes.fixture";

const FRAME = 1000 / 60;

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

const makeAnim = (painted: number, time: number, duration = 300) => {
  const target = document.body.appendChild(document.createElement("div"));
  cleanups.push(() => target.remove());
  const animation = new FakeTransition(target, "opacity", duration) as unknown as Animation & FakeTransition;
  animation.timeline = { currentTime: painted } as never;
  animation.startTime = painted - time;
  return animation;
};

describe("everything a line starts opens with its first frame, whatever comes between (I-5178)", () => {
  test("a line that follows before the first has opened starts its words at its own time", async () => {
    const { overlay, win, restore } = installJSDOM();
    const app = createStubApp(overlay, () => {});
    (app as unknown as { answer: () => void }).answer = () => {};
    const ui = new UIManager(app);
    await ui.onInit();
    let now = 1000;
    Object.defineProperty(win.document, "timeline", { configurable: true, get: () => ({ currentTime: now }) });
    const { request, cancel, run } = framesByHand();
    const { requestAnimationFrame, cancelAnimationFrame } = win;
    Object.assign(win, { requestAnimationFrame: request, cancelAnimationFrame: cancel });
    cleanups.push(restore, () => {
      Object.assign(win, { requestAnimationFrame, cancelAnimationFrame });
      ui.onDispose();
      win.close();
    });

    const frame = win.document.createElement("div");
    const content = win.document.createElement("div");
    frame.appendChild(content);
    overlay.appendChild(frame);

    const internals = ui as unknown as {
      _elements: Map<string, HTMLElement>;
      _wordStarts: WordStarts;
      _unfired: PreparedStart<unknown>;
      applyBatch: (params: unknown, ops: unknown[], plan: Map<unknown, unknown>, veil?: boolean, now?: boolean, atOnce?: boolean) => void;
      applyBatchOps: (params: { beat?: number }, ops: unknown[], plan: Map<unknown, unknown>) => boolean;
    };
    internals._elements.set("frame", frame);
    internals._elements.set("content", content);

    const retimed1: number[] = [];
    const retimed2: number[] = [];
    const player1 = { retime: (t: number) => retimed1.push(t) };
    const player2 = { retime: (t: number) => retimed2.push(t) };

    let ask1!: Promise<unknown>;
    let ask2!: Promise<{ motion?: number }>;

    const motionAnim = makeAnim(1000, 0, 300);
    (frame as unknown as { getAnimations: () => Animation[] }).getAnimations = () => [motionAnim];

    internals.applyBatchOps = (params: { beat?: number }) => {
      if (params.beat === 1) {
        (content as unknown as { __sdHeldReveal?: unknown }).__sdHeldReveal = player1;
        ask1 = internals._wordStarts.ask({ texts: [{ elements: ["content"], waits: "resize", until: ["frame"] }] });
      } else {
        (content as unknown as { __sdHeldReveal?: unknown }).__sdHeldReveal = player2;
        ask2 = internals._wordStarts.ask({ texts: [{ elements: ["content"], waits: "motion", until: ["frame"] }] });
      }
      return false;
    };

    internals.applyBatch({ beat: 1 }, [], new Map(), false, true, false);
    expect(internals._unfired.pending).toBe(false);
    expect(internals._unfired.gated).toBe(true);

    internals.applyBatch({ beat: 2 }, [], new Map(), false, true, false);

    now = 1000 + FRAME;
    run(now);
    now = 1000 + 2 * FRAME;
    run(now);
    await flushMicrotasks();

    await ask1;
    const answer2 = await ask2;
    expect(answer2.motion).toBeCloseTo(1000 + 2 * FRAME + 300);
    expect(retimed1).toEqual([]);
    expect(retimed2).toEqual([answer2.motion]);
  });

  test("a batch shown behind a veil opens the line before it first", async () => {
    const { overlay, win, restore } = installJSDOM();
    const app = createStubApp(overlay, () => {});
    (app as unknown as { answer: () => void }).answer = () => {};
    const ui = new UIManager(app);
    await ui.onInit();
    const now = 1000;
    Object.defineProperty(win.document, "timeline", { configurable: true, get: () => ({ currentTime: now }) });
    const { request, cancel } = framesByHand();
    const { requestAnimationFrame, cancelAnimationFrame } = win;
    Object.assign(win, { requestAnimationFrame: request, cancelAnimationFrame: cancel });
    cleanups.push(restore, () => {
      Object.assign(win, { requestAnimationFrame, cancelAnimationFrame });
      ui.onDispose();
      win.close();
    });

    const internals = ui as unknown as {
      _hold: AnimationHold;
      _wordStarts: WordStarts;
      _unfired: PreparedStart<unknown>;
      applyBatch: (params: unknown, ops: unknown[], plan: Map<unknown, unknown>, veil?: boolean, now?: boolean, atOnce?: boolean) => void;
      applyBatchOps: (params: { beat?: number }, ops: unknown[], plan: Map<unknown, unknown>) => boolean;
    };

    let ask1Resolved = false;
    const seen: boolean[] = [];

    internals.applyBatchOps = (params: { beat?: number }) => {
      if (params.beat === 1) {
        void internals._wordStarts.ask({ texts: [{ elements: [], waits: "resize", until: [] }] }).then(() => {
          ask1Resolved = true;
        });
      } else {
        seen.push(internals._hold.gated, internals._wordStarts.asked);
      }
      return false;
    };

    internals.applyBatch({ beat: 1 }, [], new Map(), false, true, false);
    await flushMicrotasks();
    expect(internals._hold.gated).toBe(true);
    expect(ask1Resolved).toBe(false);

    internals.applyBatch({ beat: 2 }, [], new Map(), true, false, false);
    await flushMicrotasks();

    expect(seen).toEqual([false, false]);
    expect(ask1Resolved).toBe(true);
  });

  test("words given their time while the line stands at its first step stand there too", () => {
    const { restore } = installJSDOM();
    cleanups.push(restore);
    const hold = new AnimationHold();
    hold.gate();
    hold.pose();

    const anim = makeAnim(1000, -600_000, 300);
    void hold.add(anim, true);
    hold.retime(anim, 1000);
    hold.pose();

    expect(anim.currentTime).toBeCloseTo(FRAME);
  });

  test("words given a later time after they stood at the first step keep that time", () => {
    const { restore } = installJSDOM();
    cleanups.push(restore);
    const hold = new AnimationHold();
    hold.gate();

    const anim = makeAnim(1000, 0, 300);
    void hold.add(anim, true);
    hold.pose();
    hold.retime(anim, 1050);

    anim.timeline = { currentTime: 1000 + 2 * FRAME } as never;
    hold.open(1000 + FRAME, 0);
    hold.release();

    expect(anim.startTime).toBeCloseTo(1050);
  });

  test("a motion further on stands still when its line opens in a pause", () => {
    const { restore } = installJSDOM();
    cleanups.push(restore);
    const hold = new AnimationHold();
    hold.pause(1000);
    const prepared = new PreparedStart<string>({
      hold,
      morphs: () => undefined,
      swaps: { changing: () => [], starting: () => [] },
      root: () => document.body,
      now: () => 1000,
      preciseNow: () => 1000,
      lag: (at = 1000) => at - 1000,
      paused: () => true,
      framed: () => false,
      inFrame: (run) => run(),
      posed: () => {},
      asked: () => false,
      opened: () => {},
      marks: { fired: () => {}, dropped: () => {} },
      drain: () => {},
    });

    prepared.gate();
    const anim = makeAnim(1000, 50, 300);
    void hold.add(anim, true);
    prepared.arm("line", true);

    expect(anim.currentTime).toBe(50);
    hold.resume(1500);
    hold.release();
    expect(anim.startTime).toBeCloseTo(1450 + FRAME);
  });

  test("a motion further on stands still until the line's start", () => {
    const { restore } = installJSDOM();
    cleanups.push(restore);
    const hold = new AnimationHold();
    hold.gate();
    const anim = makeAnim(1000, 50, 300);
    void hold.add(anim, true);
    hold.pose();
    hold.open(1150, 0);

    expect(anim.currentTime).toBe(50);
    expect(hold.restartsAt(anim)).toBe(1150);
    hold.release();
  });

  test("a motion still to come, added in a pause, waits as long after it as before", () => {
    const { restore } = installJSDOM();
    cleanups.push(restore);
    const hold = new AnimationHold();
    hold.pause(1000);
    hold.gate();
    const anim = makeAnim(1300, -220, 300);
    void hold.add(anim, true);
    hold.pose();
    hold.resume(1500);
    hold.open(1530, 0);
    hold.release();

    expect(anim.startTime).toBeCloseTo(1720);
  });

  test("words that wait for a bend start as it ends, where the line opens outside a frame", async () => {
    const { overlay, win, restore } = installJSDOM();
    const app = createStubApp(overlay, () => {});
    (app as unknown as { answer: () => void }).answer = () => {};
    const ui = new UIManager(app);
    await ui.onInit();
    Object.defineProperty(win.document, "timeline", { configurable: true, get: () => ({ currentTime: 1000 }) });
    cleanups.push(restore, () => {
      ui.onDispose();
      win.close();
    });
    const internals = ui as unknown as {
      morphs: MorphPlayback;
      _wordStarts: WordStarts;
      applyBatch: (params: unknown, ops: unknown[], plan: Map<unknown, unknown>, veil: boolean, now: boolean, atOnce: boolean) => void;
      applyBatchOps: () => boolean;
    };
    let lateness: (() => number) | undefined;
    vi.spyOn(internals.morphs, "open").mockImplementation((_, given) => void (lateness = given));
    let bends: number | undefined;
    const { opened } = internals._wordStarts;
    vi.spyOn(internals._wordStarts, "opened").mockImplementation(function (this: WordStarts, ...given) {
      bends = given[1];
      opened.apply(this, given);
    });
    internals.applyBatchOps = () => false;
    internals.applyBatch({}, [], new Map(), false, true, true);
    expect(bends).toBeCloseTo(1000 - lateness!() * 1000);
  });

  test("where the page draws 120 frames a second, a bend runs with the fades", () => {
    const { overlay, win, restore } = installJSDOM();
    cleanups.push(restore);
    const { request, cancel, run } = framesByHand();
    let now = 1000;
    let inFrame = false;
    Object.defineProperty(win.document, "timeline", { configurable: true, get: () => ({ currentTime: now }) });
    Object.assign(win, { requestAnimationFrame: request, cancelAnimationFrame: cancel });

    const clock = new Clock({ get currentTime() { return now / 1000; } }, request as never);
    const morphs = new MorphPlayback(overlay, { requestFrame: request as never, cancelFrame: cancel });
    const bendClock = new BendClock({
      advance: (seconds) => morphs.advance(seconds),
      timed: () => true,
      now: () => now,
    });
    morphs.attachClock(bendClock);
    clock.add((c) => bendClock.update(c.elapsedTime));
    clock.start();
    now = 1000 + FRAME;
    run(now);
    now = 1000 + 2 * FRAME;
    run(now);

    const hold = new AnimationHold();
    const prepared = new PreparedStart<string>({
      hold,
      morphs: () => morphs,
      swaps: { changing: () => [], starting: () => [] },
      root: () => overlay,
      now: () => now,
      preciseNow: () => now,
      lag: () => 0,
      paused: () => false,
      framed: () => inFrame,
      inFrame: (fn) => {
        inFrame = true;
        fn();
        inFrame = false;
      },
      posed: () => {},
      asked: () => false,
      opened: () => {},
      marks: { fired: () => {}, dropped: () => {} },
      drain: () => {},
    });

    const timing = { trigger: "change" as const, duration: 0.3, easing: "linear", delay: 0, iterations: 1, direction: "normal" as const, fill: "both" as const };
    const occurrence: Occurrence = {
      key: "box",
      timing,
      timeline: new MorphTimeline(timing, () => 0),
      start: 0,
      cycles: 0,
      users: 1,
      preempted: 0,
      preemptedAt: 0,
    };
    const morphInternals = morphs as unknown as {
      occurrences: Map<string, Occurrence>;
      time: number;
      startUnpainted: () => void;
    };
    morphInternals.occurrences.set("box", occurrence);
    const origStartUnpainted = morphInternals.startUnpainted.bind(morphs);
    morphInternals.startUnpainted = () => {
      origStartUnpainted();
      if (!morphs.told.early) {
        morphs.painted(occurrence);
      }
    };

    const anim = makeAnim(now, 0, 300);
    inFrame = true;
    prepared.gate();
    void hold.add(anim);
    morphs.startChange(occurrence);
    prepared.arm("line", true);
    inFrame = false;

    const base = now;
    now = base + FRAME / 2;
    run(now);
    now = base + FRAME;
    run(now);

    const animElapsedAtFrameC = now - Number(anim.startTime);
    const bendElapsedAtFrameC = (morphInternals.time - occurrence.start) * 1000;
    expect(animElapsedAtFrameC).toBeCloseTo(2 * FRAME);
    expect(bendElapsedAtFrameC).toBeCloseTo(2 * FRAME);

    clock.stop();
    hold.release();
  });
});
