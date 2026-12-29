import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { BatchElementsMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/BatchElementsMessage";
import { CreateElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/CreateElementMessage";
import { UpdateElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/UpdateElementMessage";
import { WriteTextMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/WriteTextMessage";
import { AudioClock } from "../../src/app/AudioClock";
import UIManager from "../../src/app/managers/UIManager";
import { MorphPlayback } from "../../src/app/morph/MorphPlayback";
import { captureProperty, restoreProperty, type SavedProperty } from "./domGlobalsRegistry";
import { flushMicrotasks } from "./domTestHarness";
import { animations, TimedAnimation, TimedEffect, timeline } from "./timedAnimation";

const MARK = "data-stream-from";

const update = (attributes: Record<string, string | null>) => UpdateElementMessage.type.request({ element: "entry", attributes, breakpoints: {} });

const line = (beat: number, time?: number) =>
  BatchElementsMessage.type.notification({
    beat,
    messages: [
      update({ [MARK]: `origin ${beat}`, "data-line": `${beat}` }),
      WriteTextMessage.type.request({ target: "dialogue", instructions: [{ control: "show", text: `Line ${beat}`, after: 0, over: 0 }], instant: false, ...(time === undefined ? {} : { time }) } as never),
    ],
    ...(time === undefined ? {} : { time }),
  });

const unmark = (follows?: number) => BatchElementsMessage.type.notification({ messages: [update({ [MARK]: null, "data-cleared": `${follows}` })], ...(follows === undefined ? {} : { follows }) });

const makePage = async () => {
  timeline.currentTime = 0;
  const overlay = document.createElement("div");
  overlay.innerHTML = `<div class="dialogue"><div class="text"></div></div>`;
  document.body.appendChild(overlay);
  const ui = new UIManager({ previewing: false, overlay, audioClock: new AudioClock(0, () => 0), emit: () => {} } as never);
  MorphPlayback.for(overlay).configure({ requestFrame: () => 0, cancelFrame: () => {} });
  ui.onUpdate({ elapsedTime: 0 } as never);
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => frames.push(callback));
  await ui.onReceiveRequest(CreateElementMessage.type.request({ parent: null, element: "entry", type: "div", name: "entry", breakpoints: {} } as never));
  const pass = async (ms: number) => {
    timeline.currentTime += ms;
    for (const callback of frames.splice(0)) {
      callback(timeline.currentTime);
    }
    ui.onUpdate({ elapsedTime: timeline.currentTime / 1000 } as never);
    await vi.advanceTimersByTimeAsync(ms);
    await flushMicrotasks(20);
  };
  const send = async (...messages: object[]) => {
    messages.forEach((message) => ui.onReceiveNotification(message as never));
    await flushMicrotasks(20);
  };
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) {
      await pass(20);
    }
  };
  const drawing = () => {
    let drawn = () => {};
    const done = new Promise<void>((resolve) => (drawn = resolve));
    const layer = { drawn: false, whenDrawn: () => done, overdue: () => {} };
    vi.spyOn(ui as any, "drawBatch").mockReturnValueOnce({ layers: [layer], pictures: new Map(), waits: new Set(), notes: new Set(), srcs: new Set(), prepared: [], later: new Set(), release: () => {} });
    return async () => {
      layer.drawn = true;
      drawn();
      await flushMicrotasks(20);
    };
  };
  const drawingLines = (beats: number[]) => {
    const real = (ui as any).drawBatch.bind(ui);
    const layers = new Map(
      beats.map((beat) => {
        let drawn = () => {};
        const done = new Promise<void>((resolve) => (drawn = resolve));
        return [beat, { layer: { drawn: false, whenDrawn: () => done, overdue: () => {} }, drawn: () => drawn() }];
      }),
    );
    vi.spyOn(ui as any, "drawBatch").mockImplementation((...args: any[]) => {
      const own = layers.get(args[0].beat);
      return own
        ? { layers: [own.layer], pictures: new Map(), waits: new Set(), notes: new Set(), srcs: new Set(), prepared: [], later: new Set(), release: () => {} }
        : real(...args);
    });
    return async (beat: number) => {
      const own = layers.get(beat);
      if (own) {
        own.layer.drawn = true;
        own.drawn();
      }
      await flushMicrotasks(20);
    };
  };
  const entry = ui.getElement("entry") as HTMLElement;
  const watch = () => {
    const applied: number[] = [];
    const set = entry.setAttribute.bind(entry);
    entry.setAttribute = (name, value) => {
      if (name === "data-line" || name === "data-cleared") {
        applied.push(name === "data-line" ? Number(value) : -Number(value));
      }
      set(name, value);
    };
    return applied;
  };
  const close = () => {
    overlay.remove();
    vi.restoreAllMocks();
  };
  return { pass, send, settle, drawing, drawingLines, watch, close, shown: () => entry.getAttribute("data-line"), marked: () => entry.getAttribute(MARK), held: () => (overlay as any).__sdBatch?.params.beat as number | undefined };
};

let savedCSS: SavedProperty | undefined;
let savedTimeline: SavedProperty | undefined;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  savedCSS = captureProperty(globalThis, "CSS");
  savedTimeline = captureProperty(document as any, "timeline");
  animations.length = 0;
  vi.stubGlobal("Animation", TimedAnimation);
  vi.stubGlobal("KeyframeEffect", TimedEffect);
  Object.defineProperty(document, "timeline", { configurable: true, value: timeline });
  (globalThis as any).CSS ??= {};
  (globalThis as any).CSS.escape ??= (value: string) => value;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  restoreProperty(globalThis, "CSS", savedCSS);
  restoreProperty(document as any, "timeline", savedTimeline);
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("a change that follows a line the player holds (I-4488)", () => {
  test("waits for the line and comes after it", async () => {
    const page = await makePage();
    await page.send(line(1, 300), unmark(1));
    expect([page.held(), page.shown()]).toEqual([1, null]);
    await page.pass(200);
    expect([page.held(), page.shown()]).toEqual([1, null]);
    await page.pass(110);
    await page.settle();
    expect([page.held(), page.shown(), page.marked()]).toEqual([undefined, "1", null]);
  });

  test("leaves the next line held when it comes after its own line has shown", async () => {
    const page = await makePage();
    await page.send(line(1));
    await page.settle();
    expect([page.shown(), page.marked()]).toEqual(["1", "origin 1"]);
    await page.send(line(2, 600), unmark(1));
    expect([page.held(), page.shown(), page.marked()]).toEqual([2, "1", null]);
    await page.pass(500);
    await page.settle();
    expect([page.held(), page.shown(), page.marked()]).toEqual([undefined, "2", "origin 2"]);
  });

  test("leaves the next line held when it comes while that line's picture is still being drawn", async () => {
    const page = await makePage();
    await page.send(line(1));
    await page.settle();
    const drawn = page.drawing();
    await page.send(line(2, 600), unmark(1));
    expect([page.held(), page.shown(), page.marked()]).toEqual([2, "1", null]);
    await page.pass(20);
    await drawn();
    expect([page.held(), page.shown(), page.marked()]).toEqual([2, "1", null]);
    await page.pass(500);
    await page.settle();
    expect([page.held(), page.shown(), page.marked()]).toEqual([undefined, "2", "origin 2"]);
  });

  test("goes in right after its own line when later lines are already waiting", async () => {
    const page = await makePage();
    const drawn = page.drawing();
    await page.send(line(1), line(2, 600), unmark(1));
    await page.pass(20);
    await drawn();
    expect([page.held(), page.shown(), page.marked()]).toEqual([2, "1", null]);
    await page.pass(600);
    await page.settle();
    expect([page.held(), page.shown(), page.marked()]).toEqual([undefined, "2", "origin 2"]);
  });

  test("in every order it can arrive, comes after its own line and before a next line that is not shown yet, and the last line stays held", async () => {
    const orders = (sent: number[], open: number[], next: number): number[][] => [
      ...(next <= 3 ? orders([...sent, next], [...open, next], next + 1) : []),
      ...open.flatMap((beat) => orders([...sent, -beat], open.filter((other) => other !== beat), next)),
      ...(next > 3 && open.length === 0 ? [sent] : []),
    ];
    const all = orders([], [], 1);
    expect(all).toHaveLength(15);
    for (const order of all) {
      for (const drawn of [[], [1], [2], [3], [1, 2], [1, 3], [2, 3], [1, 2, 3]]) {
        const told = `${order.join(" ")}, drawing ${drawn.join(" ")}`;
        const page = await makePage();
        const finish = page.drawingLines(drawn);
        const applied = page.watch();
        const before = new Map<number, number[]>();
        for (const step of order) {
          before.set(step, [...applied]);
          await page.send(step > 0 ? line(step, step === 3 ? 600 : undefined) : unmark(-step));
        }
        for (const beat of [1, 2, 3]) {
          await page.pass(20);
          await finish(beat);
        }
        await page.pass(100);
        expect([page.held(), page.shown()], told).toEqual([3, "2"]);
        await page.pass(500);
        await page.settle();
        expect(applied.filter((step) => step > 0), told).toEqual([1, 2, 3]);
        for (const beat of [1, 2, 3]) {
          const cleared = applied.indexOf(-beat);
          expect(cleared, `${told}: ${applied.join(" ")}`).toBeGreaterThan(applied.indexOf(beat));
          if (beat < 3 && !before.get(-beat)!.includes(beat + 1)) {
            expect(cleared, `${told}: ${applied.join(" ")}`).toBeLessThan(applied.indexOf(beat + 1));
          }
        }
        page.close();
      }
    }
  }, 60_000);

  test("does not keep the next line waiting behind it", async () => {
    const page = await makePage();
    await page.send(line(1, 300), unmark(1), line(2));
    await page.settle();
    expect([page.held(), page.shown(), page.marked()]).toEqual([undefined, "2", "origin 2"]);
  });

  test("a change that follows nothing still shows the held line at once", async () => {
    const page = await makePage();
    await page.send(line(1, 300), unmark());
    expect([page.held(), page.shown(), page.marked()]).toEqual([undefined, "1", null]);
  });
});
