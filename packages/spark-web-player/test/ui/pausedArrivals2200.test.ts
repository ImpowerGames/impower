import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { BatchElementsMessage, type BatchElementsParams } from "../../../spark-engine/src/game/modules/ui/classes/messages/BatchElementsMessage";
import { UpdateElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/UpdateElementMessage";
import { WriteTextMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/WriteTextMessage";
import { AudioClock } from "../../src/app/AudioClock";
import UIManager from "../../src/app/managers/UIManager";
import { MorphPlayback } from "../../src/app/morph/MorphPlayback";
import { captureProperty, restoreProperty, type SavedProperty } from "./domGlobalsRegistry";
import { flushMicrotasks } from "./domTestHarness";
import { advanceTo, animations, TimedAnimation, TimedEffect, timeline } from "./timedAnimation";

const SHOWN = "abcdefghij";
const NEXT = "klmnopqrst";
const LATER = "uvwxyz";
const FRAME = 10;

let beatNumber = 0;
let frames: FrameRequestCallback[] = [];
let saved: { Animation: unknown; KeyframeEffect: unknown; timeline: unknown };
let savedCSS: SavedProperty | undefined;

const write = (text: string, time: number | undefined, instant: boolean) =>
  WriteTextMessage.type.request({
    target: "dialogue",
    instructions: [...text].map((letter, i) => ({ text: letter, after: i * 0.1, over: 0 })) as any,
    instant,
    ...(time === undefined ? {} : { time }),
  });

const beat = (text: string, time: number | undefined, kind: Partial<BatchElementsParams> = {}) =>
  BatchElementsMessage.type.notification({
    beat: ++beatNumber,
    messages: [
      WriteTextMessage.type.request({ target: "dialogue", instructions: [], instant: true }),
      write(text, time, false),
    ],
    ...(time === undefined ? {} : { time }),
    ...kind,
  } as any);

const settledBeat = (text: string) =>
  BatchElementsMessage.type.notification({
    beat: ++beatNumber,
    messages: [
      WriteTextMessage.type.request({ target: "dialogue", instructions: [], instant: true }),
      write(text, undefined, true),
    ],
    settled: true,
  } as any);

const mark = (value: string) =>
  UpdateElementMessage.type.request({ element: "badge", attributes: { "data-mark": value }, breakpoints: {} });

async function makePage() {
  const overlay = document.createElement("div");
  overlay.innerHTML = `<div class="dialogue"><div class="text"></div></div><div class="badge"></div>`;
  document.body.appendChild(overlay);
  const ui = new UIManager({
    overlay,
    audioClock: new AudioClock(0, () => 0),
    emit: () => {},
    answer: () => {},
  } as any);
  MorphPlayback.for(overlay).configure({ requestFrame: () => 0, cancelFrame: () => {} });
  ui.onUpdate({ elapsedTime: 0 } as any);
  const badge = overlay.querySelector(".badge") as HTMLElement;
  (badge as any).__sdId = "badge";
  (ui as any)._elements.set("badge", badge);
  const seen: string[] = [];
  const text = () => overlay.querySelector(".dialogue .text")?.textContent ?? "";
  const look = () => `${text()}|${badge.getAttribute("data-mark") ?? ""}`;
  const note = () => {
    if (seen.at(-1) !== look()) {
      seen.push(look());
    }
  };
  const runTo = async (time: number) => {
    while (timeline.currentTime < time) {
      await advanceTo(Math.min(time, timeline.currentTime + FRAME));
      for (const frame of frames.splice(0)) {
        frame(timeline.currentTime);
      }
      await flushMicrotasks(10);
      note();
    }
  };
  void ui.onReceiveRequest(write(SHOWN, undefined, true));
  await runTo(1000);
  seen.length = 0;
  return { ui, text, badge, seen, runTo };
}

beforeEach(() => {
  const g = globalThis as any;
  savedCSS = captureProperty(g, "CSS");
  saved = { Animation: g.Animation, KeyframeEffect: g.KeyframeEffect, timeline: (document as any).timeline };
  g.Animation = TimedAnimation;
  g.KeyframeEffect = TimedEffect;
  g.CSS ??= {};
  g.CSS.escape ??= (value: string) => value;
  animations.length = 0;
  frames = [];
  timeline.currentTime = 0;
  Object.defineProperty(document, "timeline", { configurable: true, value: timeline });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) => frames.push(frame));
});

afterEach(() => {
  const g = globalThis as any;
  g.Animation = saved.Animation;
  g.KeyframeEffect = saved.KeyframeEffect;
  restoreProperty(g, "CSS", savedCSS);
  Object.defineProperty(document, "timeline", { configurable: true, value: saved.timeline });
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function pausedWithBeatWaiting() {
  const page = await makePage();
  page.ui.onReceiveNotification(beat(NEXT, 1100));
  await page.runTo(1050);
  page.ui.onPause();
  await page.runTo(2050);
  expect(page.text()).toBe(SHOWN);
  return page;
}

describe("a page paused while a beat waits (#2200)", () => {
  test("an unrelated UI request leaves the line on screen, and is answered once the beat is up", async () => {
    const page = await pausedWithBeatWaiting();
    let answered = false;
    void page.ui.onReceiveRequest(mark("a")).then(() => {
      answered = true;
    });
    await page.runTo(3050);
    expect(page.text()).toBe(SHOWN);
    page.ui.onUnpause();
    await page.runTo(3090);
    expect(page.text()).toBe(SHOWN);
    await page.runTo(3300);
    expect(page.text()).toBe(NEXT);
    expect(page.badge.getAttribute("data-mark")).toBe("a");
    expect(answered).toBe(true);
  });

  test("an unrelated UI notification leaves the line on screen", async () => {
    const page = await pausedWithBeatWaiting();
    page.ui.onReceiveNotification(BatchElementsMessage.type.notification({ messages: [mark("a")] }));
    await page.runTo(3050);
    expect(page.text()).toBe(SHOWN);
    page.ui.onUnpause();
    await page.runTo(3300);
    expect(page.text()).toBe(NEXT);
    expect(page.badge.getAttribute("data-mark")).toBe("a");
  });

  test("a second beat leaves the line on screen, and each beat goes up at its own time after the pause", async () => {
    const page = await pausedWithBeatWaiting();
    page.ui.onReceiveNotification(beat(LATER, 1400));
    await page.runTo(3050);
    expect(page.text()).toBe(SHOWN);
    page.ui.onUnpause();
    await page.runTo(3090);
    expect(page.text()).toBe(SHOWN);
    await page.runTo(3380);
    expect(page.text()).toBe(NEXT);
    await page.runTo(3450);
    expect(page.text()).toBe(LATER);
  });

  test("what arrived during the pause is drawn in the order it arrived, also with more arriving after it", async () => {
    const page = await pausedWithBeatWaiting();
    void page.ui.onReceiveRequest(mark("a"));
    page.ui.onReceiveNotification(beat(LATER, 1400));
    page.ui.onReceiveNotification(BatchElementsMessage.type.notification({ messages: [mark("b")] }));
    await page.runTo(3050);
    page.ui.onUnpause();
    await page.runTo(3060);
    void page.ui.onReceiveRequest(mark("c"));
    await page.runTo(3090);
    expect(page.seen).toEqual([`${SHOWN}|`]);
    await page.runTo(3380);
    expect(page.seen.filter((look) => look !== `${NEXT}|`)).toEqual([`${SHOWN}|`, `${NEXT}|a`]);
    await page.runTo(3600);
    const order = [`${SHOWN}|`, `${NEXT}|`, `${NEXT}|a`, `${LATER}|a`, `${LATER}|b`, `${LATER}|c`];
    expect(page.seen.at(-1)).toBe(order.at(-1));
    expect(page.seen).toEqual(order.filter((look) => page.seen.includes(look)));
  });

  test("a second pause before the beat is up holds everything again", async () => {
    const page = await pausedWithBeatWaiting();
    void page.ui.onReceiveRequest(mark("a"));
    page.ui.onUnpause();
    await page.runTo(2070);
    page.ui.onPause();
    page.ui.onReceiveNotification(beat(LATER, 1400));
    await page.runTo(4000);
    expect(page.seen).toEqual([`${SHOWN}|`]);
    page.ui.onUnpause();
    await page.runTo(4500);
    expect(page.text()).toBe(LATER);
    expect(page.badge.getAttribute("data-mark")).toBe("a");
  });

  test("a beat drawn settled, as a step in the debugger sends it, is shown during the pause", async () => {
    const page = await pausedWithBeatWaiting();
    void page.ui.onReceiveRequest(mark("a"));
    page.ui.onReceiveNotification(settledBeat(LATER));
    await page.runTo(2100);
    expect(page.text()).toBe(LATER);
    expect(page.badge.getAttribute("data-mark")).toBe("a");
  });

  test("a request of a newer stream, as a roll sends and awaits it, is answered during the pause", async () => {
    const page = await makePage();
    page.ui.onReceiveNotification({ ...beat(NEXT, 1100), epoch: 1 } as any);
    page.ui.onPause();
    let older = false;
    let newer = false;
    void page.ui.onReceiveRequest({ ...mark("a"), epoch: 1 } as any).then(() => {
      older = true;
    });
    await page.runTo(1500);
    expect([older, newer]).toEqual([false, false]);
    void page.ui.onReceiveRequest({ ...mark("b"), epoch: 2 } as any).then(() => {
      newer = true;
    });
    await page.runTo(1550);
    expect([older, newer]).toEqual([true, true]);
    expect(page.badge.getAttribute("data-mark")).toBe("b");
  });

  const pausedBeforeStart = async () => {
    const page = await makePage();
    vi.spyOn((page.ui as any)._layoutMotion, "play").mockReturnValueOnce(true);
    page.ui.onReceiveNotification({ ...beat(NEXT, 1100), epoch: 1 } as any);
    await page.runTo(1090);
    await advanceTo(1100);
    page.ui.onPause();
    expect(page.text()).toBe(NEXT);
    expect((page.ui as any)._unfired.pending).toBe(true);
    page.ui.onReceiveNotification({ ...beat(LATER, 1400), epoch: 1 } as any);
    return page;
  };

  test("a beat that arrives when the line before it is up but has not started waits through the pause too", async () => {
    const page = await pausedBeforeStart();
    void page.ui.onReceiveRequest({ ...mark("a"), epoch: 1 } as any);
    await page.runTo(3100);
    expect(page.text()).toBe(NEXT);
    page.ui.onUnpause();
    await page.runTo(3380);
    expect(page.text()).toBe(NEXT);
    await page.runTo(3600);
    expect(page.text()).toBe(LATER);
    expect(page.badge.getAttribute("data-mark")).toBe("a");
  });

  test("a settled beat and a newer stream's request get through that wait during the pause", async () => {
    const settled = await pausedBeforeStart();
    settled.ui.onReceiveNotification({ ...settledBeat("done"), epoch: 1 } as any);
    await settled.runTo(1200);
    expect(settled.text()).toBe("done");
    settled.ui.onDispose();
    document.body.innerHTML = "";
    timeline.currentTime = 0;
    const rolled = await pausedBeforeStart();
    let answered = false;
    void rolled.ui.onReceiveRequest({ ...mark("b"), epoch: 2 } as any).then(() => {
      answered = true;
    });
    await rolled.runTo(1200);
    expect(answered).toBe(true);
  });

  test("a settled beat shows although putting the waiting beat up first starts a motion", async () => {
    const page = await pausedWithBeatWaiting();
    vi.spyOn((page.ui as any)._layoutMotion, "play").mockReturnValueOnce(true);
    page.ui.onReceiveNotification(settledBeat("done"));
    await page.runTo(2200);
    expect(page.text()).toBe("done");
  });

  test.each([
    ["waits for its time", 1050],
    ["is up but has not started", 1100],
  ])("a newer stream's request is answered during the pause when a swap is queued behind a beat that %s", async (_, pausedAt) => {
    const page = await makePage();
    vi.spyOn((page.ui as any)._layoutMotion, "play").mockReturnValueOnce(true);
    page.ui.onReceiveNotification({ ...beat(NEXT, 1100), epoch: 1 } as any);
    await page.runTo(pausedAt);
    page.ui.onPause();
    page.ui.onReceiveNotification({ ...beat(LATER, undefined, { swap: true }), epoch: 1 } as any);
    let answered = false;
    void page.ui.onReceiveRequest({ ...mark("b"), epoch: 2 } as any).then(() => {
      answered = true;
    });
    await page.runTo(1500);
    expect(answered).toBe(true);
    expect(page.badge.getAttribute("data-mark")).toBe("b");
  });

  test("a beat that waits for its swap stays off a paused page, past the limit of that wait and with other traffic", async () => {
    const page = await makePage();
    page.ui.onPause();
    page.ui.onReceiveNotification(beat(NEXT, undefined, { waitsForSwap: true }));
    const limit = (page.ui as any).drawSeconds() * 1000;
    expect(limit).toBeGreaterThan(0);
    await page.runTo(1000 + limit + 500);
    expect(page.text()).toBe(SHOWN);
    let answered = false;
    void page.ui.onReceiveRequest(mark("a")).then(() => {
      answered = true;
    });
    await page.runTo(1000 + limit + 700);
    expect(page.seen).toEqual([`${SHOWN}|`]);
    page.ui.onUnpause();
    await page.runTo(1000 + limit + 900);
    expect(page.text()).toBe(NEXT);
    expect(page.badge.getAttribute("data-mark")).toBe("a");
    expect(answered).toBe(true);
  });

  test.each([
    ["its swap", undefined, { swap: true }],
    ["another beat", 1400, {}],
  ])("a beat that waits for its swap stays off a paused page when %s arrives", async (_, time, kind) => {
    const page = await makePage();
    page.ui.onReceiveNotification(beat(NEXT, undefined, { waitsForSwap: true }));
    page.ui.onPause();
    page.ui.onReceiveNotification(beat(LATER, time, kind));
    await page.runTo(2000);
    expect(page.seen).toEqual([`${SHOWN}|`]);
    page.ui.onUnpause();
    await page.runTo(4000);
    expect(page.text()).toBe(LATER);
  });

  test.each([
    ["before", true],
    ["during", false],
  ])("a pause does not use up the time a beat that came %s it may wait for its swap", async (_, early) => {
    const page = await makePage();
    const limit = (page.ui as any).drawSeconds() * 1000;
    const waits = beat(NEXT, undefined, { waitsForSwap: true });
    if (early) {
      page.ui.onReceiveNotification(waits);
    }
    page.ui.onPause();
    if (!early) {
      page.ui.onReceiveNotification(waits);
    }
    await page.runTo(1000 + limit + 500);
    page.ui.onUnpause();
    await page.runTo(1000 + limit + 700);
    expect(page.text()).toBe(SHOWN);
    await page.runTo(1000 + 2 * limit + 700);
    expect(page.text()).toBe(NEXT);
  });

  test("a request after the resume does not wait out the time a beat may wait for its swap", async () => {
    const page = await makePage();
    page.ui.onReceiveNotification(beat(NEXT, undefined, { waitsForSwap: true }));
    page.ui.onPause();
    await page.runTo(1500);
    page.ui.onUnpause();
    await page.runTo(1600);
    expect(page.text()).toBe(SHOWN);
    let answered = false;
    void page.ui.onReceiveRequest(mark("a")).then(() => {
      answered = true;
    });
    await page.runTo(1700);
    expect(answered).toBe(true);
    expect(page.text()).toBe(NEXT);
    expect(page.badge.getAttribute("data-mark")).toBe("a");
  });

  test("a swap queued behind a line that has just started stays off the page when the pause comes first", async () => {
    const page = await makePage();
    vi.spyOn((page.ui as any)._layoutMotion, "play").mockReturnValueOnce(true);
    page.ui.onReceiveNotification(beat(NEXT, undefined, { waitsForSwap: true }));
    await page.runTo(1060);
    page.ui.onReceiveNotification(beat(LATER, undefined, { swap: true }));
    await page.runTo(1070);
    expect((page.ui as any)._unfired.pending).toBe(false);
    page.ui.onPause();
    page.ui.onReceiveNotification(beat(SHOWN, 1090));
    await page.runTo(1500);
    expect(page.text()).toBe(NEXT);
    page.ui.onUnpause();
    await page.runTo(1505);
    expect(page.text()).toBe(LATER);
    await page.runTo(2000);
    expect(page.text()).toBe(SHOWN);
  });

  test("a page disposed during the pause draws none of what it held back", async () => {
    const page = await pausedWithBeatWaiting();
    const held = page.ui.onReceiveRequest(mark("a"));
    page.ui.onReceiveNotification(beat(LATER, 1400));
    page.ui.onDispose();
    await expect(
      held.then(
        () => "answered",
        (error: Error) => error.message,
      ),
    ).resolves.toBe("the batch was called off");
    await page.runTo(3000);
    expect(page.text()).toBe(SHOWN);
    expect(page.badge.getAttribute("data-mark")).toBeNull();
  });

  test("a page that is not paused still puts a waiting beat up as soon as other traffic arrives", async () => {
    const page = await makePage();
    page.ui.onReceiveNotification(beat(NEXT, 1100));
    await page.runTo(1020);
    expect(page.text()).toBe(SHOWN);
    void page.ui.onReceiveRequest(mark("a"));
    await flushMicrotasks(10);
    expect(page.text()).toBe(NEXT);
    expect(page.badge.getAttribute("data-mark")).toBe("a");
  });
});

function holdDrawing(ui: UIManager) {
  let done!: () => void;
  const drawnSoon = new Promise<void>((resolve) => (done = resolve));
  const layer = {
    drawn: false,
    gaveUp: false,
    whenDrawn: () => drawnSoon,
    overdue() {
      this.gaveUp = true;
    },
  };
  vi.spyOn(ui as any, "drawBatch").mockImplementationOnce(() => ({
    layers: [layer],
    pictures: new Map(),
    waits: new Set(),
    srcs: [],
    notes: new Set(),
    late: new Set(),
    overdue: new Set(),
    release: () => {},
  }));
  return {
    layer,
    finish: async () => {
      layer.drawn = true;
      done();
      await flushMicrotasks(10);
    },
  };
}

const LANDINGS = ["its pictures finish drawing", "the draw time limit runs out"] as const;

describe("a page paused while a line's pictures are still being drawn (#4920)", () => {
  const land = async (page: Awaited<ReturnType<typeof makePage>>, drawing: ReturnType<typeof holdDrawing>, how: (typeof LANDINGS)[number]) => {
    if (how === LANDINGS[0]) {
      await drawing.finish();
    } else {
      await page.runTo(timeline.currentTime + (page.ui as any).drawSeconds() * 1000 + 100);
      expect(drawing.layer.gaveUp).toBe(true);
    }
    await page.runTo(timeline.currentTime + 500);
  };

  const pausedPastDue = async (kind: { epoch?: number } = {}) => {
    const page = await makePage();
    const drawing = holdDrawing(page.ui);
    page.ui.onReceiveNotification({ ...beat(NEXT, 1100), ...kind } as any);
    await page.runTo(1300);
    expect(page.text()).toBe(SHOWN);
    page.ui.onPause();
    await page.runTo(1500);
    return { page, drawing };
  };

  test.each(LANDINGS)("a line already due stays off the page when %s, and goes up on resume", async (how) => {
    const { page, drawing } = await pausedPastDue();
    await land(page, drawing, how);
    expect(page.seen).toEqual([`${SHOWN}|`]);
    expect(page.text()).toBe(SHOWN);
    page.ui.onPause();
    expect(page.text()).toBe(SHOWN);
    page.ui.onUnpause();
    await page.runTo(timeline.currentTime + 50);
    expect(page.text()).toBe(NEXT);
  });

  test("a line whose sounds have begun, as its time came while the page was busy, goes up with the pause and stays", async () => {
    const page = await makePage();
    page.ui.onReceiveNotification(beat(NEXT, 1100));
    await page.runTo(1090);
    timeline.currentTime = 1105;
    expect(page.text()).toBe(SHOWN);
    page.ui.onPause();
    expect(page.text()).toBe(NEXT);
    await page.runTo(1500);
    expect(page.text()).toBe(NEXT);
  });

  test.each([
    ["only waited for its time", false],
    ["still waited for its pictures", true],
  ])("a line whose sounds have begun goes up with a second pause when it %s in the first", async (_, draws) => {
    const page = await makePage();
    const drawing = draws ? holdDrawing(page.ui) : undefined;
    page.ui.onReceiveNotification(beat(NEXT, 1100));
    await page.runTo(1050);
    page.ui.onPause();
    await page.runTo(1250);
    page.ui.onUnpause();
    await page.runTo(1260);
    await drawing?.finish();
    await page.runTo(1290);
    timeline.currentTime = 1305;
    expect(page.text()).toBe(SHOWN);
    page.ui.onPause();
    expect(page.text()).toBe(NEXT);
    await page.runTo(1700);
    expect(page.text()).toBe(NEXT);
  });

  test("a line whose pictures finish after the resume goes up then", async () => {
    const { page, drawing } = await pausedPastDue();
    page.ui.onUnpause();
    await page.runTo(1600);
    expect(page.text()).toBe(SHOWN);
    await drawing.finish();
    await page.runTo(1650);
    expect(page.text()).toBe(NEXT);
  });

  test("a line held this way keeps what follows it waiting, in order", async () => {
    const { page, drawing } = await pausedPastDue();
    page.ui.onReceiveNotification(beat(LATER, 1400));
    void page.ui.onReceiveRequest(mark("a"));
    await land(page, drawing, LANDINGS[0]);
    expect(page.seen).toEqual([`${SHOWN}|`]);
    page.ui.onUnpause();
    await page.runTo(3000);
    expect(page.text()).toBe(LATER);
    expect(page.badge.getAttribute("data-mark")).toBe("a");
  });

  test.each([
    ["before", true],
    ["after", false],
  ])("a settled beat that arrives %s the pictures finish is shown during the pause", async (_, early) => {
    const { page, drawing } = await pausedPastDue();
    if (early) {
      page.ui.onReceiveNotification(settledBeat(LATER));
      await page.runTo(1550);
      expect(page.text()).toBe(SHOWN);
    }
    await land(page, drawing, LANDINGS[0]);
    if (!early) {
      expect(page.text()).toBe(SHOWN);
      page.ui.onReceiveNotification(settledBeat(LATER));
      await page.runTo(timeline.currentTime + 50);
    }
    expect(page.text()).toBe(LATER);
  });

  test.each([
    ["before", true],
    ["after", false],
  ])("a newer stream's request that arrives %s the pictures finish is answered during the pause", async (_, early) => {
    const { page, drawing } = await pausedPastDue({ epoch: 1 });
    let answered = false;
    const ask = () =>
      void page.ui.onReceiveRequest({ ...mark("b"), epoch: 2 } as any).then(() => {
        answered = true;
      });
    if (early) {
      ask();
    }
    await land(page, drawing, LANDINGS[0]);
    if (!early) {
      expect(page.text()).toBe(SHOWN);
      ask();
      await page.runTo(timeline.currentTime + 50);
    }
    expect(answered).toBe(true);
    expect(page.badge.getAttribute("data-mark")).toBe("b");
  });

  test.each([
    ["a settled beat, as a debugger step sends it,", () => settledBeat(LATER)],
    ["the first beat of a roll", () => ({ ...beat(LATER, undefined), epoch: 2 })],
  ])("%s taken during the pause is shown once its own pictures finish", async (_, message) => {
    const page = await makePage();
    page.ui.onPause();
    const drawing = holdDrawing(page.ui);
    page.ui.onReceiveNotification(message() as any);
    await page.runTo(1200);
    expect(page.text()).toBe(SHOWN);
    await land(page, drawing, LANDINGS[0]);
    expect(page.text()).toBe(LATER);
  });

  test("a settled beat sent before the pause is shown once its pictures finish", async () => {
    const page = await makePage();
    const drawing = holdDrawing(page.ui);
    page.ui.onReceiveNotification(settledBeat(LATER));
    page.ui.onPause();
    await page.runTo(1200);
    await land(page, drawing, LANDINGS[0]);
    expect(page.text()).toBe(LATER);
  });
});
