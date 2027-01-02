import { afterEach, describe, expect, test, vi } from "vitest";
import AnimationHold from "../../../spark-dom/src/classes/AnimationHold";
import AnimationPlayer from "../../../spark-dom/src/classes/AnimationPlayer";
import { PictureSwaps } from "../../src/app/managers/PictureSwaps";
import { PreparedStart } from "../../src/app/managers/PreparedStart";
import UIManager from "../../src/app/managers/UIManager";
import { ToldStart } from "../../src/app/morph/ToldStart";
import { captureProperty, restoreProperty } from "./domGlobalsRegistry";
import { createStubApp, installJSDOM } from "./domTestHarness";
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

  test.each([
    ["a fade waits for it", 300, false, 1000],
    ["a fade that has its time from the line waits with it", 300, true, 1000],
    ["what shows at once is shown", 0, false, 950],
  ])("where the start is still to come, %s (I-4469)", (_, duration, timed, starts) => {
    const hold = new AnimationHold();
    hold.gate();
    const target = document.body.appendChild(document.createElement("div"));
    cleanups.push(() => target.remove());
    const animation = new FakeTransition(target, "opacity", duration) as unknown as Animation & FakeTransition;
    animation.timeline = { currentTime: 950 } as never;
    animation.startTime = 950;
    void hold.add(animation, timed);
    animation.startTime = null;
    animation.playState = "paused";
    hold.pose();
    hold.open(1000 + FRAME);
    hold.release();
    expect(animation.startTime).toBeCloseTo(starts);
  });

  test.each([
    ["a fade begun with the line starts with the words", 300, 50, (words: number) => words - 50],
    ["a picture shown at once is not hidden until the words' start", 0, 0, () => 1000],
  ])("where timers start the batch before the page draws again, %s (I-4876)", (_, duration, begun, starts) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const hold = new AnimationHold();
    const target = document.body.appendChild(document.createElement("div"));
    cleanups.push(() => target.remove());
    const animation = new FakeTransition(target, "opacity", duration) as unknown as Animation & FakeTransition;
    animation.timeline = { currentTime: 1000 } as never;
    let words = NaN;
    const prepared = new PreparedStart<string>({
      hold,
      morphs: () => undefined,
      swaps: { changing: () => [], starting: () => [] },
      root: () => ({ ownerDocument: { defaultView: { requestAnimationFrame: () => 0 } } }) as never,
      now: () => 1000,
      preciseNow: () => 1080,
      lag: () => 0,
      paused: () => false,
      framed: () => false,
      inFrame: (run) => run(),
      posed: () => {},
      asked: () => true,
      opened: (start) => (words = start),
      marks: { fired: () => {}, dropped: () => {} },
      drain: () => {},
    });
    prepared.gate();
    void hold.add(animation, true);
    animation.pause();
    animation.currentTime = begun;
    prepared.arm("line", false);
    vi.advanceTimersByTime(200);
    hold.release();
    expect(words).toBeCloseTo(1000 + 5 * FRAME);
    expect(animation.playState).toBe("running");
    expect(animation.startTime).toBeCloseTo(starts(words));
  });

  test("a picture that changed as the batch was applied still counts as changing until the batch starts (I-4950)", () => {
    const layer = document.body.appendChild(document.createElement("div"));
    cleanups.push(() => layer.remove());
    layer.appendChild(document.createElement("div"));
    const swaps = new PictureSwaps({ pictures: () => [], bending: () => [], drawing: () => [], gated: () => true });
    const prepared = new PreparedStart<string>({
      hold: { waiting: true, pose: () => {}, open: () => {} } as never,
      morphs: () => undefined,
      swaps,
      root: () => ({ ownerDocument: { defaultView: { requestAnimationFrame: () => 0 } } }) as never,
      now: () => 1000,
      preciseNow: () => 1000,
      lag: () => 0,
      paused: () => false,
      framed: () => false,
      inFrame: (run) => run(),
      posed: () => {},
      asked: () => false,
      opened: () => {},
      marks: { fired: () => {}, dropped: () => {} },
      drain: () => {},
    });
    swaps.removing(layer);
    prepared.arm("line", false);
    expect(swaps.changing()).toEqual([layer]);
    prepared.fire();
    expect(swaps.changing()).toEqual([]);
  });

  test.each([
    ["with a frame painted during the pause", 1300, [[1000, 1500]]],
    ["with no frame painted since before the pause", 990, [[1000, 1500]]],
    ["after two pauses with no frame painted since", 990, [[1000, 1500], [1510, 2010]]],
  ])("what has a time of its own goes on from where it stood, %s (I-4816)", (_, painted, pauses) => {
    const hold = new AnimationHold();
    const animation = animated();
    animation.timeline = { currentTime: 990 } as never;
    hold.gate();
    void hold.add(animation, true);
    animation.pause();
    animation.startTime = null;
    animation.currentTime = 50;
    hold.pose();
    for (const [paused, resumed] of pauses) {
      hold.pause(paused);
      animation.timeline = { currentTime: painted } as never;
      hold.resume(resumed);
    }
    hold.open(2100);
    hold.release();
    expect(animation.playState).toBe("running");
    expect(animation.startTime).toBe(2050);
  });

  test.each([
    ["the batch starts as soon as it was to", 0, 990],
    ["the batch starts 40 ms later than it was to", 40, 1030],
  ])("what begins with its line leaves out a pause, where %s (I-4816, I-5178)", (_, shift, starts) => {
    const hold = new AnimationHold();
    const animation = waiting(990, 0);
    hold.gate();
    void hold.add(animation, true);
    animation.startTime = null;
    animation.playState = "paused";
    hold.pose();
    hold.pause(1000);
    hold.resume(1500);
    hold.open(1490 + shift + FRAME, shift);
    hold.release();
    expect(animation.startTime).toBeCloseTo(starts + 500);
  });

  const waiting = (painted: number, time: number) => {
    const animation = animated();
    animation.timeline = { currentTime: painted } as never;
    animation.startTime = painted - time;
    return animation;
  };

  test.each([
    ["the batch is prepared before the pause", true, 700],
    ["the batch is prepared during the pause", false, 700],
    ["the batch is prepared during the pause and a frame is painted in it", false, 1300],
  ])("what has a time of its own and comes during a pause goes on from where it stood, where %s (I-4816)", (_, before, painted) => {
    const hold = new AnimationHold();
    if (before) hold.gate();
    hold.pause(1000);
    hold.gate();
    const animation = waiting(painted, 50);
    void hold.add(animation, true);
    animation.startTime = null;
    animation.playState = "paused";
    hold.pose();
    hold.resume(1500);
    hold.open(1600);
    hold.release();
    expect(animation.startTime).toBe(1550);
  });

  test("what comes during the first of two pauses goes on from where it stood after both (I-4816)", () => {
    const hold = new AnimationHold();
    hold.pause(1000);
    hold.gate();
    const animation = waiting(700, 50);
    void hold.add(animation, true);
    animation.startTime = null;
    animation.playState = "paused";
    hold.resume(1500);
    hold.pause(1510);
    hold.resume(2010);
    hold.open(2100);
    hold.release();
    expect(animation.startTime).toBe(2050);
  });

  test.each([
    ["comes before the pause", true],
    ["comes during the pause", false],
  ])("where the batch starts during a pause, what has a time of its own and %s goes on from where it stood (I-4816)", (_, before) => {
    const hold = new AnimationHold();
    hold.gate();
    const animation = waiting(700, 50);
    if (before) void hold.add(animation, true);
    if (before) animation.startTime = null;
    animation.playState = "paused";
    hold.pause(1000);
    if (!before) void hold.add(animation, true);
    animation.startTime = null;
    animation.playState = "paused";
    hold.open(700);
    hold.resume(1500);
    hold.release();
    expect(animation.startTime).toBe(1450);
  });

  test.each([
    ["comes before the pause", true, 1010 - FRAME],
    ["comes during the pause", false, 960],
  ])("what has a time of its own and %s leaves out a pause shorter than a frame (I-4816)", (_, before, starts) => {
    const hold = new AnimationHold();
    hold.gate();
    const animation = waiting(before ? 1000 : 1005, before ? 0 : 50);
    if (before) void hold.add(animation, true);
    if (before) animation.startTime = null;
    hold.pause(1005);
    if (!before) void hold.add(animation, true);
    animation.startTime = null;
    animation.playState = "paused";
    hold.pose();
    hold.resume(1010);
    hold.open(1010);
    hold.release();
    expect(animation.startTime).toBeCloseTo(starts);
  });

  test.each([
    ["with no pause", undefined, false, 950],
    ["with a pause", [1000, 1500], false, 1550],
    ["with a pause its batch starts in", [1000, 1500], true, 1450],
  ])("what waits while the page is busy goes on from where the last frame showed it, %s (I-4816)", (_, pause, during, starts) => {
    const hold = new AnimationHold();
    hold.gate();
    const animation = waiting(700, 50);
    void hold.add(animation, true);
    animation.startTime = null;
    animation.playState = "paused";
    if (pause) hold.pause(pause[0]);
    animation.timeline = { currentTime: pause ? 1300 : 1000 } as never;
    if (during) hold.open(1300);
    if (pause) hold.resume(pause[1]);
    if (!during) hold.open(pause ? 1600 : undefined);
    hold.release();
    expect(animation.startTime).toBe(starts);
  });

  test("what has a time of its own and comes after a pause keeps it where it is still to start (I-4816)", () => {
    const hold = new AnimationHold();
    hold.pause(1000);
    hold.resume(1500);
    hold.gate();
    const animation = animated();
    animation.timeline = { currentTime: 1300 } as never;
    animation.startTime = 1520;
    void hold.add(animation, true);
    expect(animation.currentTime).toBe(-220);
    hold.pose();
    hold.open(1510);
    hold.release();
    expect(animation.startTime).toBe(1520);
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
    expect(added).toHaveBeenCalledWith(animation, timed, undefined);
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
    hold.release();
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

describe("everything a line starts counts from the frame that first shows it (I-4469, I-5178)", () => {
  const started = ({ framed = false, behind = 8, paused: held = false, moves = false, hidden = false, frameless = false }: { framed?: boolean; behind?: number; paused?: boolean; moves?: boolean; hidden?: boolean; frameless?: boolean }) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const frames = framesByHand();
    let now = 1000;
    let precise = now + behind;
    let inFrame = framed;
    let paused = held;
    let lag = 0;
    const start = new ToldStart();
    const told = { fade: NaN, shift: NaN, words: NaN, late: NaN };
    const defaultView = frameless ? {} : { requestAnimationFrame: frames.request, cancelAnimationFrame: frames.cancel };
    const overlay = { ownerDocument: { visibilityState: hidden ? "hidden" : "visible", defaultView } };
    const prepared = new PreparedStart<string>({
      hold: { waiting: true, gate: () => {}, pose: () => {}, open: (at: number, shift: number) => Object.assign(told, { fade: at, shift }) } as never,
      morphs: () => ({ gate: () => {}, pose: () => {}, bending: () => [], open: (_: boolean, lateness?: () => number) => start.set(lateness) }) as never,
      swaps: { changing: () => [], starting: () => [] },
      root: () => overlay as never,
      now: () => now,
      preciseNow: () => precise,
      lag: (at = now) => (paused ? at - 1000 : lag),
      paused: () => paused,
      framed: () => inFrame,
      inFrame: (run) => {
        inFrame = true;
        run();
        inFrame = false;
      },
      posed: () => {},
      asked: () => true,
      opened: (at, late) => Object.assign(told, { words: at, late }),
      marks: { fired: () => {}, dropped: () => {} },
      drain: () => {},
    });
    const draw = (at: number) => {
      now = at;
      precise = at;
      frames.run(at);
    };
    const prepare = (framed = false) => {
      inFrame = framed;
      prepared.gate();
      prepared.arm("line", !moves);
      inFrame = false;
    };
    prepare(framed);
    return {
      told,
      prepared,
      prepare,
      draw,
      at: (time: number) => {
        now = time;
        precise = time;
      },
      runFrames: (time?: number) => frames.run(time as number),
      pause: () => (paused = true),
      hide: () => (overlay.ownerDocument.visibilityState = "hidden"),
      goOn: () => {
        lag = now - 1000;
        paused = false;
        prepared.resume();
      },
      bendAt: (frame: number) => {
        now = frame;
        return start.early ? undefined : now - start.late * 1000;
      },
    };
  };

  test.each([
    ["a line that moves no box, prepared in a frame,", { framed: true }, [], 1000],
    ["a line that moves no box, prepared between two frames,", {}, [1000 + FRAME], 1000 + FRAME],
    ["a line that moves a box", { moves: true }, [1000 + FRAME], 1000 + FRAME],
  ] as [string, Parameters<typeof started>[0], number[], number][])("%s starts its fade, its bend and its words one step before the frame after its first", (_, how, before, first) => {
    for (const after of [1, 4]) {
      const line = started(how);
      before.forEach(line.draw);
      expect(line.told.fade).toBeNaN();
      const next = first + after * FRAME;
      line.draw(next);
      expect(line.told.fade).toBeCloseTo(next - FRAME);
      expect(line.told.words).toBeCloseTo(next - FRAME);
      expect(line.told.late).toBeCloseTo((after - 1) * FRAME);
      expect(line.bendAt(next)).toBeCloseTo(next - 2 * FRAME);
    }
  });

  test.each([
    ["the game is paused", { paused: true, behind: 138 }, 1000],
    ["the page is hidden", { hidden: true, behind: 138 }, 1000 + 8 * FRAME],
    ["the page is hidden and the line moves a box", { hidden: true, moves: true, behind: 138 }, 1000 + 8 * FRAME],
    ["the page has been hidden for ten seconds", { hidden: true, behind: 10_000 }, 11_000],
    ["the page draws no frames", { frameless: true, behind: 138 }, 1000 + 8 * FRAME],
  ])("a line starts at once where %s, as no frame is to come, and nothing of it counts as late", (_, how, fade) => {
    const line = started(how);
    expect(line.prepared.pending).toBe(false);
    expect(line.told.fade).toBeCloseTo(fade);
    expect(line.told.words).toBeCloseTo(fade);
    expect(line.told.shift).toBeCloseTo(0);
    expect(line.told.late).toBeCloseTo(0);
  });

  test.each([
    ["moves no box", false],
    ["moves a box", true],
  ])("a line that %s starts at once where the game goes on behind a hidden page", (_, moves) => {
    const line = started({ framed: true, moves });
    line.pause();
    line.draw(1500);
    line.hide();
    expect(line.told.fade).toBeNaN();
    line.goOn();
    expect(line.told.fade).toBeCloseTo(1500);
    expect(line.told.words).toBeCloseTo(1500);
    expect(line.told.late).toBeCloseTo(0);
  });

  test.each([
    ["moves no box", false],
    ["moves a box", true],
  ])("a line that %s starts in the frame after its first on a page whose frames and clock bring no later time", (_, moves) => {
    const line = started({ moves, behind: 0 });
    line.runFrames();
    expect(line.told.fade).toBeNaN();
    line.runFrames();
    expect(line.told.fade).not.toBeNaN();
    expect(line.told.words).toBeCloseTo(line.told.fade);
  });

  test("a line that waits for a frame of its own time does not wait past the time limit, however many earlier frames come", () => {
    const line = started({ moves: true });
    for (let waited = 0; waited < 90; waited += 10) {
      line.runFrames(999);
      vi.advanceTimersByTime(10);
    }
    expect(line.prepared.pending).toBe(true);
    line.runFrames(999);
    vi.advanceTimersByTime(10);
    expect(line.prepared.pending).toBe(false);
  });

  test("a line whose frames stop coming starts after a short time", () => {
    const line = started({});
    vi.advanceTimersByTime(99);
    expect(line.told.fade).toBeNaN();
    vi.advanceTimersByTime(1);
    expect(line.told.fade).toBeCloseTo(1000 + FRAME);
    expect(line.told.words).toBeCloseTo(1000 + FRAME);
  });

  test.each([[1000 + 5 * FRAME, 1000 + 9 * FRAME], [1000 + FRAME, 1000 + 6.5 * FRAME]])("a line first drawn at %f ms waits for the next frame, which comes at %f ms", (first, next) => {
    const line = started({});
    vi.advanceTimersByTime(first - 1000);
    line.draw(first);
    vi.advanceTimersByTime(next - first);
    expect(line.told.fade).toBeNaN();
    line.draw(next);
    expect(line.told.fade).toBeCloseTo(next - FRAME);
  });

  test.each([1, 4])("a line that moves a box and is first drawn %i frames after it came moves its words as far as its motions", (frames) => {
    const line = started({ framed: true, moves: true });
    line.draw(1000 + frames * FRAME);
    expect(line.told.fade).toBeNaN();
    line.draw(1000 + (frames + 1) * FRAME);
    expect(line.told.shift).toBeCloseTo(frames * FRAME);
    expect(line.told.late).toBeCloseTo(frames * FRAME);
  });

  test("a pause before the frame after its first leaves the line where it stands until the game goes on", () => {
    const line = started({ framed: true });
    line.pause();
    line.draw(1000 + FRAME);
    line.draw(1500);
    vi.advanceTimersByTime(1000);
    expect(line.told.fade).toBeNaN();
    line.goOn();
    line.draw(1500 + FRAME);
    expect(line.told.fade).toBeCloseTo(1500);
    expect(line.told.words).toBeCloseTo(1500);
    expect(line.told.late).toBeCloseTo(0);
  });

  test("a line prepared in the same frame starts with the one before it", () => {
    const line = started({ framed: true });
    line.prepare(true);
    expect(line.told.fade).toBeNaN();
    line.draw(1000 + FRAME);
    expect(line.told.fade).toBeCloseTo(1000);
  });

  test("lines that follow each other in every frame do not hold the first back for long", () => {
    const line = started({});
    let frame = 1;
    for (; Number.isNaN(line.told.fade) && frame < 60; frame += 1) {
      line.draw(1000 + frame * FRAME);
      line.prepare();
    }
    expect(line.told.fade).toBeLessThan(1000 + 9 * FRAME);
  });

  test("a line prepared in a later frame does not hold back the one before it", () => {
    const line = started({});
    line.draw(1000 + FRAME);
    line.at(1000 + 3 * FRAME);
    line.prepare();
    expect(line.told.fade).toBeCloseTo(1000 + 3 * FRAME);
  });

  test("a line that must show at once starts at once", () => {
    const line = started({ framed: true });
    line.prepared.fire(true);
    expect(line.told.fade).toBeCloseTo(1000);
    line.draw(1000 + FRAME);
    expect(line.told.fade).toBeCloseTo(1000);
  });
});

describe("a prepared batch fires in the first frame after it is prepared (I-3292)", () => {
  test("it does not fire on a frame that began before its preparation ended, and fires on the next", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const t = await setup();
    const params = { messages: [] };
    t.ui.applyBatch(params, [], new Map());
    expect(t.fired).toEqual([]);
    expect(t.ui.busy(), "a prepared beat holds the next one").toBe(true);
    t.frame(999);
    expect(t.fired).toEqual([]);
    t.frame(1010);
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
    at(995);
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
    at(1295);
    ui.onUnpause();
    at(1298);
    expect(t.fired).toEqual([]);
    at(1300);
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

  test.each([
    ["before the batch was due", 990, false],
    ["after the batch was due", 1008, false],
    ["before the batch was due, with the line at its first step", 990, true],
    ["after the batch was due, with the line at its first step", 1008, true],
  ])("a motion given its start while its batch waits to start leaves out only the pause, where the pause comes %s (I-5035)", (_, paused, posed) => {
    const { hold, motion, paint } = moving();
    hold.gate();
    void hold.add(motion, true);
    hold.retime(motion, 1300);
    if (posed) {
      hold.pose();
    }
    hold.pause(paused);
    paint(paused + 400);
    hold.resume(paused + 400);
    hold.open(1000 + 400, 0);
    hold.release();
    expect(motion.startTime).toBe(1300 + 400);
  });
});
