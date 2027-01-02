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

  test.each(["another line", "a change sent on its own"])("%s leaves the line before it at its first step until the next frame", async (what) => {
    const { overlay, win, restore } = installJSDOM();
    const ui = new UIManager(createStubApp(overlay, () => {}));
    await ui.onInit();
    let now = 1000;
    Object.defineProperty(win.document, "timeline", { configurable: true, get: () => ({ currentTime: now }) });
    const { request, cancel, run } = framesByHand();
    Object.assign(win, { requestAnimationFrame: request, cancelAnimationFrame: cancel });
    cleanups.push(restore, () => {
      ui.onDispose();
      win.close();
    });
    const internals = ui as unknown as {
      _hold: AnimationHold;
      _unfired: PreparedStart<unknown>;
      _elements: Map<string, HTMLElement>;
      applyBatch: (params: unknown, ops: unknown[], plan: Map<unknown, unknown>) => void;
    };
    const box = overlay.appendChild(win.document.createElement("div"));
    internals._elements.set("box", box);
    const fade = makeAnim(now, 0);
    Object.defineProperty(fade, "timeline", { configurable: true, get: () => ({ currentTime: now }) });
    internals._unfired.gate();
    void internals._hold.add(fade);
    internals._unfired.arm({ beat: 1 }, true);
    const change = { jsonrpc: "2.0", id: "1", method: "ui/update", params: { element: "box", style: { color: "red" }, breakpoints: {} } };
    if (what === "another line") {
      internals.applyBatch({ beat: 2 }, [change], new Map());
    } else {
      await ui.onReceiveRequest(change as never);
    }
    expect(box.style.color).toBe("red");
    expect(internals._hold.gated).toBe(true);
    expect([fade.playState, fade.currentTime]).toEqual(["paused", expect.closeTo(FRAME)]);
    for (const frames of [1, 2]) {
      now = 1000 + frames * FRAME;
      run(now);
    }
    expect(internals._hold.gated).toBe(false);
    expect(fade.startTime).toBeCloseTo(1000);
  });

  test("a picture that stands at the first step of its fade counts as moving until the fade ends", async () => {
    const { overlay, win, restore } = installJSDOM();
    const ui = new UIManager(createStubApp(overlay, () => {}));
    await ui.onInit();
    cleanups.push(restore, () => {
      ui.onDispose();
      win.close();
    });
    const { _hold: hold, animating } = ui as unknown as { _hold: AnimationHold; animating: (el: Element) => boolean };
    const fade = makeAnim(1000, 0);
    const picture = Object.assign(win.document.createElement("div"), { getAnimations: () => [fade] });
    hold.gate();
    void hold.add(fade);
    hold.pose();
    expect(fade.playState).toBe("paused");
    expect(animating.call(ui, picture)).toBe(true);
    hold.open();
    expect(animating.call(ui, picture)).toBe(true);
    fade.playState = "finished";
    expect(animating.call(ui, picture)).toBe(false);
  });

  test.each([
    ["before its first step is drawn", 995, 0, false],
    ["before its first step is drawn", 995, 50, false],
    ["while it stands at its first step", 995, 50, true],
    ["while it stands at its first step, for later", 1050, 0, true],
    ["while it stands at its first step, for later", 1050, 50, true],
  ])("words given the sound's time %s keep it: %i, in a line %i ms late", (_, heard, late, stands) => {
    const { restore } = installJSDOM();
    cleanups.push(restore);
    const hold = new AnimationHold();
    hold.gate();
    const letter = makeAnim(1000, -600_000);
    const fade = makeAnim(1000, 0);
    void hold.add(letter, true, { spoken: true });
    void hold.add(fade);
    if (stands) hold.pose();
    hold.retime(letter, heard);
    if (!stands) hold.pose();
    expect([letter.playState, letter.startTime]).toEqual(["running", heard]);
    expect([fade.playState, fade.currentTime]).toEqual(["paused", expect.closeTo(FRAME)]);
    letter.timeline = fade.timeline = { currentTime: 1000 + late + 2 * FRAME } as never;
    hold.open(1000 + late + FRAME, late);
    hold.release();
    expect(letter.startTime).toBe(heard);
    expect(fade.startTime).toBeCloseTo(1000 + late);
  });

  test("words that start with their line keep the time they were played at, however late it is drawn", () => {
    const { restore } = installJSDOM();
    cleanups.push(restore);
    const hold = new AnimationHold();
    hold.gate();
    const letter = makeAnim(1000, 5);
    void hold.add(letter, true, { spoken: true });
    hold.pose();
    letter.timeline = { currentTime: 1050 + 2 * FRAME } as never;
    hold.open(1050 + FRAME, 50);
    hold.release();
    expect(letter.startTime).toBeCloseTo(995);
  });

  const delayed = (painted: number, time: number, delay: number, rate = 1, duration = 300) => {
    const animation = makeAnim(painted, time / rate);
    animation.playbackRate = rate;
    animation.currentTime = time;
    animation.effect.getComputedTiming = () => ({ delay, endTime: delay + duration, activeDuration: duration }) as never;
    return animation;
  };

  test.each([
    ["due before the line is drawn, starts with the line", 20, 1030],
    ["due in the line's last frame, starts with the line", 35, 1015],
    ["due just after the line is drawn, keeps its time", 51, 1000],
    ["due much later, keeps its time", 500, 1000],
  ])("a picture that waits for a word, %s", (_, delay, starts) => {
    const { restore } = installJSDOM();
    cleanups.push(restore);
    const hold = new AnimationHold();
    hold.gate();
    const picture = delayed(1000, 0, delay);
    void hold.add(picture, true);
    hold.pose();
    expect(picture.currentTime).toBe(0);
    picture.timeline = { currentTime: 1050 + FRAME } as never;
    hold.open(1050);
    hold.release();
    expect(picture.startTime).toBeCloseTo(starts);
    expect(1050 + FRAME - picture.startTime! - delay).toBeLessThan(FRAME + 0.01);
  });

  test.each([
    ["at its own speed", 10, 1],
    ["at twice the speed", 20, 2],
  ])("a picture that waits for less than a frame takes its steps with its line, %s", (_, delay, rate) => {
    const { restore } = installJSDOM();
    cleanups.push(restore);
    const hold = new AnimationHold();
    hold.gate();
    const picture = delayed(1000, 0, delay, rate);
    void hold.add(picture, true);
    hold.pose();
    expect(picture.currentTime).toBeCloseTo(FRAME * rate);
    picture.timeline = { currentTime: 1000 + FRAME } as never;
    hold.open(1000);
    hold.release();
    expect((1000 + FRAME - picture.startTime!) * rate).toBeCloseTo(2 * FRAME * rate);
  });

  test.each([0, 50])("a picture still waiting in a line asked for late keeps its time, %i ms late", (late) => {
    const { restore } = installJSDOM();
    cleanups.push(restore);
    const hold = new AnimationHold();
    hold.gate();
    const picture = delayed(1000, 50, 500);
    void hold.add(picture, true);
    hold.pose();
    expect(picture.currentTime).toBe(50);
    picture.timeline = { currentTime: 1000 + late + FRAME } as never;
    hold.open(1000 + late, late);
    hold.release();
    expect(picture.startTime).toBeCloseTo(950);
  });

  test.each([
    ["with its line", 0, true, 0],
    ["with its line, which has no time of its own", 0, false, 0],
    ["with its line, asked for late", 0, true, 40],
    ["with its line, after less than a frame", 10, true, 0],
    ["at a word that is due before the line is drawn", 20, true, 0],
    ["at a later word", 500, true, 0],
  ])("what follows another motion starts as that one ends, where that one starts %s", async (_, delay, timed, asked) => {
    const { restore } = installJSDOM();
    cleanups.push(restore);
    const hold = new AnimationHold();
    hold.gate();
    const first = delayed(1000, asked, delay);
    const next = delayed(1000, asked - 300, delay);
    void hold.add(first, timed);
    void hold.add(next, timed, { follows: { delay, length: 300 } });
    hold.pose();
    first.timeline = next.timeline = { currentTime: 1043 + FRAME } as never;
    hold.open(1043);
    hold.release();
    expect(next.startTime! - first.startTime!).toBeCloseTo(300);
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
    expect(anim.startTime).toBeCloseTo(1450);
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
});

const standing = () => {
  const { overlay, win, restore } = installJSDOM();
  const { request, cancel, run } = framesByHand();
  const page = { now: 1000, precise: 1000, framed: false };
  Object.defineProperty(win.document, "timeline", { configurable: true, get: () => ({ currentTime: page.now }) });
  Object.assign(win, { requestAnimationFrame: request, cancelAnimationFrame: cancel });
  const inFrame = (act: () => void) => {
    page.framed = true;
    try {
      act();
    } finally {
      page.framed = false;
    }
  };
  const at = (time: number) => {
    page.now = time;
    page.precise = time;
  };
  const hold = new AnimationHold();
  const morphs = new MorphPlayback(overlay, { requestFrame: request as never, cancelFrame: cancel });
  const words = new WordStarts({
    element: () => undefined,
    now: () => page.now,
    preciseNow: () => page.precise,
    outputLatency: () => 0,
    paused: () => false,
    lag: () => 0,
    displayTime: (time) => time,
    clockTime: (time) => time,
    waits: (animation) => hold.waits(animation),
    restartsAt: (animation) => hold.restartsAt(animation),
    bendsFrom: () => undefined,
    layersIn: () => [],
    held: () => undefined,
    line: () => prepared.line,
    reveal: () => {},
    keepsSize: () => false,
    answer: () => {},
  });
  const prepared: PreparedStart<string> = new PreparedStart<string>({
    hold,
    morphs: () => morphs,
    swaps: { changing: () => [], starting: () => [] },
    root: () => overlay,
    now: () => page.now,
    preciseNow: () => page.precise,
    lag: () => 0,
    paused: () => false,
    framed: () => page.framed,
    inFrame,
    posed: () => {},
    asked: () => words.asked,
    opened: (start, late) => words.opened(start, start - FRAME, late),
    marks: { fired: () => {}, dropped: () => {} },
    drain: () => {},
  });
  cleanups.push(restore, () => win.close(), () => hold.release(), () => prepared.drop());
  const motion = (time = 0) => {
    const animation = makeAnim(page.now, time);
    Object.defineProperty(animation, "timeline", { configurable: true, get: () => ({ currentTime: page.now }) });
    return animation;
  };
  const internals = morphs as unknown as { occurrences: Map<string, Occurrence>; layers: Set<unknown>; time: number };
  const bend = (key: string) => {
    const timing = { trigger: "change" as const, duration: 0.3, easing: "linear", delay: 0, iterations: 1, direction: "normal" as const, fill: "both" as const };
    const occurrence: Occurrence = { key, timing, timeline: new MorphTimeline(timing, () => 0), start: 0, cycles: 0, users: 1, preempted: 0, preemptedAt: 0 };
    internals.occurrences.set(key, occurrence);
    const starts = (told?: unknown) => !!occurrence.unpainted && (!told || morphs.toldOf(occurrence) === told);
    internals.layers.add({
      span: overlay.appendChild(win.document.createElement("div")),
      live: false,
      look: () => {},
      render: () => {},
      paintOwed: () => {},
      changing: () => false,
      holdsChange: starts,
      paintedChanges: (told: unknown) => {
        const painted = starts(told);
        if (painted) morphs.painted(occurrence);
        return painted;
      },
    });
    morphs.startChange(occurrence);
    return { occurrence, shows: () => (internals.time - occurrence.start) * 1000 };
  };
  const shows = (animation: Animation) => (animation.playState === "running" ? page.now - Number(animation.startTime) : Number(animation.currentTime));
  const draw = (time: number) => {
    at(time);
    run(time);
  };
  const line = (fill: () => void, { framed = false, moves = false } = {}) => {
    const apply = () => {
      prepared.gate();
      fill();
      prepared.arm("line", !moves);
    };
    if (framed) inFrame(apply);
    else apply();
  };
  return { page, at, hold, prepared, morphs, words, motion, bend, shows, draw, run, line, request, win };
};

describe("lines that come close together each keep their own start (I-5178)", () => {
  test.each([
    ["applied in a frame", { framed: true }, [], 1000, 1],
    ["applied in a frame that took long", { framed: true }, [], 1000, 4],
    ["applied in a frame, on a page that draws 120 a second", { framed: true }, [], 1000, 0.5],
    ["that moves a box", { framed: true, moves: true }, [1000 + FRAME], 1000 + FRAME, 1],
    ["applied between two frames", {}, [1000 + FRAME], 1000 + FRAME, 1],
    ["applied between two frames, on a page that draws 120 a second", {}, [1000 + FRAME / 2], 1000 + FRAME / 2, 0.5],
  ] as [string, { framed?: boolean; moves?: boolean }, number[], number, number][])("a fade that has its time from a line %s runs with the line's other fades", (_, how, before, first, after) => {
    const t = standing();
    const fade = t.motion();
    const own = t.motion();
    t.line(() => {
      void t.hold.add(fade);
      void t.hold.add(own, true);
    }, how);
    before.forEach(t.draw);
    expect([t.shows(fade), t.shows(own)]).toEqual([expect.closeTo(FRAME), expect.closeTo(FRAME)]);
    t.draw(first + after * FRAME);
    const moved = FRAME + Math.min(after, 1) * FRAME;
    expect(t.shows(fade)).toBeCloseTo(moved);
    expect(t.shows(own)).toBeCloseTo(moved);
  });

  test.each([
    ["between two frames", false, 1],
    ["in a frame, before its bends are drawn in it,", true, 2],
  ])("a line that comes %s leaves the bend of the line before it running with its fade", (_, framed, steps) => {
    const t = standing();
    t.morphs.advance(FRAME / 1000);
    const fade = t.motion();
    let bend!: ReturnType<typeof t.bend>;
    t.line(() => {
      void t.hold.add(fade);
      bend = t.bend("first");
    }, { framed: true });
    t.at(1000 + FRAME);
    let next!: ReturnType<typeof t.bend>;
    t.line(() => {
      void t.hold.add(t.motion());
      next = t.bend("next");
    }, { framed });
    t.morphs.advance(FRAME / 1000);
    expect(t.shows(fade)).toBeCloseTo(steps * FRAME);
    expect(bend.shows()).toBeCloseTo(steps * FRAME);
    expect(next.shows()).toBeCloseTo(FRAME);
    t.at(1000 + 2 * FRAME);
    t.morphs.advance(FRAME / 1000);
    expect(t.shows(fade)).toBeCloseTo((steps + 1) * FRAME);
    expect(bend.shows()).toBeCloseTo((steps + 1) * FRAME);
    expect(next.shows()).toBeCloseTo(FRAME);
  });

  test.each([
    ["once the line before it is drawn", true, 1005, 1],
    ["after the line before it took long to draw", true, 1060, 4],
    ["while the line before it is still to be drawn", false, 1060, 4],
  ])("a line that comes %s is not late because that one was", async (_, framed, clicked, frames) => {
    const t = standing();
    const before = t.words.ask({ texts: [{ elements: [], waits: "resize", until: [] }], line: 1000 });
    t.line(() => void t.hold.add(t.motion()), { framed });
    t.page.precise = clicked;
    const later = t.motion(-100);
    let asked!: ReturnType<WordStarts["ask"]>;
    t.line(() => {
      void t.hold.add(later, true);
      asked = t.words.ask({ texts: [{ elements: [], waits: "resize", until: [] }], line: clicked });
    });
    t.draw(1000 + frames * FRAME);
    t.draw(1000 + (frames + 1) * FRAME);
    expect((await asked).line).toBeCloseTo(clicked);
    expect(t.prepared.line.behind).toBe(0);
    expect((await before).line).toBeCloseTo(1000 + (framed ? frames : frames - 1) * FRAME);
    t.hold.release();
    expect(later.startTime).toBeCloseTo(1100);
  });

  test.each([
    ["the line before it", 0],
    ["the line after it", 1],
  ])("a picture that waits for a word of its line does not move with the words told for %s", (_, pictured) => {
    const t = standing();
    const picture = t.motion();
    picture.effect.getComputedTiming = () => ({ delay: 500, endTime: 800, activeDuration: 300 }) as never;
    for (const at of [0, 1]) {
      t.line(() => {
        if (at === pictured) void t.hold.add(picture, true);
        else void t.words.ask({ texts: [{ elements: [], waits: "resize", until: [] }], line: 1000 });
        void t.hold.add(t.motion());
      }, { framed: true });
    }
    t.draw(1000 + 4 * FRAME);
    t.hold.release();
    expect(picture.startTime).toBeCloseTo(1000);
  });

  test("a picture that waits for a word told late moves with that word", async () => {
    const t = standing();
    const picture = t.motion();
    picture.effect.getComputedTiming = () => ({ delay: 500, endTime: 800, activeDuration: 300 }) as never;
    let told!: ReturnType<WordStarts["ask"]>;
    t.line(() => {
      void t.hold.add(picture, true);
      told = t.words.ask({ texts: [{ elements: [], waits: "resize", until: [] }], line: 1000 });
    }, { framed: true });
    t.draw(1000 + 4 * FRAME);
    t.hold.release();
    expect(picture.startTime).toBeCloseTo((await told).line!);
    expect(picture.startTime).toBeCloseTo(1000 + 3 * FRAME);
  });

  test.each([
    ["whose clock stands still", true],
    ["that draws no more frames", false],
  ])("on a page %s, lines that keep coming do not hold the first one back past the time limit", (_, draws) => {
    const t = standing();
    const fade = t.motion();
    let opened: number | undefined;
    for (let ms = 0; ms <= 200 && opened === undefined; ms += 50) {
      t.page.precise = 1000 + ms;
      t.line(() => void t.hold.add(ms === 0 ? fade : t.motion()));
      if (draws) t.run(1000);
      if (!t.hold.waits(fade)) opened = ms;
    }
    expect(opened).toBe(150);
  });

  test("where the page draws 120 frames a second, a bend runs with the fades", () => {
    const t = standing();
    const clock = new Clock({ get currentTime() { return t.page.now / 1000; } }, t.request as never);
    const bends = new BendClock({ advance: (seconds) => t.morphs.advance(seconds), timed: () => true, now: () => t.page.now });
    t.morphs.attachClock(bends);
    clock.add((each) => bends.update(each.elapsedTime));
    clock.start();
    cleanups.push(() => clock.stop());
    t.draw(1000 + FRAME);
    t.draw(1000 + 2 * FRAME);
    const fade = t.motion();
    let bend!: ReturnType<typeof t.bend>;
    t.line(() => {
      void t.hold.add(fade);
      bend = t.bend("box");
    }, { framed: true });
    t.draw(1000 + 2.5 * FRAME);
    t.draw(1000 + 3 * FRAME);
    expect(t.shows(fade)).toBeCloseTo(2 * FRAME);
    expect(bend.shows()).toBeCloseTo(2 * FRAME);
  });

  test("a bend let go before the page has drawn any waits for its first drawing", () => {
    const t = standing();
    Object.defineProperty(t.win.document, "timeline", { configurable: true, value: undefined });
    t.morphs.gate();
    const { occurrence } = t.bend("box");
    t.morphs.open(true);
    expect(occurrence.unpainted).toBe(true);
  });
});
