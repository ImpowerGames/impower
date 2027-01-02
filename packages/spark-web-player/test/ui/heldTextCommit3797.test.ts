import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { BatchElementsMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/BatchElementsMessage";
import { BeginReconcileMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/BeginReconcileMessage";
import { WriteTextMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/WriteTextMessage";
import { AudioClock } from "../../src/app/AudioClock";
import UIManager from "../../src/app/managers/UIManager";
import { MorphPlayback } from "../../src/app/morph/MorphPlayback";
import { captureProperty, restoreProperty, type SavedProperty } from "./domGlobalsRegistry";
import { flushMicrotasks } from "./domTestHarness";
import { animations, TimedAnimation, TimedEffect, timeline } from "./timedAnimation";

interface WriteOptions {
  instant?: boolean;
  held?: boolean;
  time?: number;
  after?: number;
  shown?: number;
}

const FRAME = 16;

let beatNumber = 0;

const write = (target: string, text: string, { instant = false, after = 0, ...rest }: WriteOptions = {}) =>
  WriteTextMessage.type.request({
    target,
    instructions: text ? [{ control: "show", text, after, over: 0 }] : [],
    instant,
    ...rest,
  });

const batch = (messages: object[], time?: number, sweep = false) =>
  BatchElementsMessage.type.notification({
    beat: ++beatNumber,
    messages,
    ...(time != null ? { time } : {}),
    ...(sweep ? { sweep: true } : {}),
  } as never);

const makePage = () => {
  timeline.currentTime = 0;
  const overlay = document.createElement("div");
  overlay.innerHTML = ["location", "caption", "dialogue"].map((name) => `<div class="${name}"><div class="text"></div></div>`).join("");
  document.body.appendChild(overlay);
  const ui = new UIManager({ previewing: false, overlay, audioClock: new AudioClock(0, () => 0), emit: () => {} } as never);
  MorphPlayback.for(overlay).configure({ requestFrame: () => 0, cancelFrame: () => {} });
  ui.onUpdate({ elapsedTime: 0 } as never);
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => frames.push(callback));
  const draw = (ms: number) => {
    timeline.currentTime += ms;
    for (const callback of frames.splice(0)) {
      callback(timeline.currentTime);
    }
    ui.onUpdate({ elapsedTime: timeline.currentTime / 1000 } as never);
    for (const animation of animations) {
      animation.update();
    }
  };
  const pass = (ms: number) => [Math.min(ms, FRAME), ms - FRAME].filter((step, i) => i === 0 || step > 0).forEach(draw);
  const send = async (message: object) => {
    ui.onReceiveNotification(message as never);
    await flushMicrotasks(20);
    pass(0);
    await flushMicrotasks(20);
  };
  const shown = (target: string) =>
    Array.from(overlay.querySelectorAll(`.${target} .textletter`))
      .filter((letter) => {
        const reveal = (letter as any).__sdReveal as TimedAnimation | undefined;
        return reveal
          ? reveal.currentTime != null && reveal.currentTime >= Number(reveal.effect.timing.delay ?? 0) - 1e-6
          : (letter as HTMLElement).style.opacity === "1";
      })
      .map((letter) => letter.textContent)
      .join("");
  const waitsUntil = () => (overlay as any).__sdBatch?.at as number | undefined;
  return { ui, pass, send, shown, waitsUntil };
};

let savedCSS: SavedProperty | undefined;
let savedTimeline: SavedProperty | undefined;

beforeEach(() => {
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
  vi.unstubAllGlobals();
  restoreProperty(globalThis, "CSS", savedCSS);
  restoreProperty(document as any, "timeline", savedTimeline);
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("a batch that shows text it was sent hidden (I-3797)", () => {
  test.each([
    ["in turn", false],
    ["at once", true],
  ])("does not wait for later text when the hidden text shows %s", async (_, instant) => {
    const page = makePage();
    await page.send(batch([write("location", "Beach", { held: true })]));
    expect(page.shown("location")).toBe("");
    page.pass(600);
    await page.send(batch([write("location", "Beach", { instant, time: 600 }), write("caption", "Noon", { time: 600, after: 1.4 })], 600));
    expect(page.waitsUntil()).toBeUndefined();
    expect(page.shown("location")).toBe("Beach");
    expect(page.shown("caption")).toBe("");
    page.pass(1400);
    expect(page.shown("caption")).toBe("Noon");
  });

  test("shows two hidden texts each at its own start", async () => {
    const page = makePage();
    await page.send(batch([write("location", "Beach", { held: true }), write("caption", "Noon", { held: true, after: 1.4 })]));
    page.pass(600);
    await page.send(batch([write("location", "Beach", { time: 600 }), write("caption", "Noon", { time: 600, after: 1.4 })], 600));
    expect(page.shown("location")).toBe("Beach");
    expect(page.shown("caption")).toBe("");
    page.pass(1400);
    expect(page.shown("caption")).toBe("Noon");
  });

  test.each([
    ["was cleared", [write("location", "", { time: 200 })], false],
    ["was written over with text already shown", [write("location", "Home", { shown: 1, time: 200 })], false],
    ["was swept away", [BeginReconcileMessage.type.notification({}), write("dialogue", "Next", { instant: true })], true],
  ])("waits for its first new text when the hidden text of an earlier line %s", async (_, messages, sweep) => {
    const page = makePage();
    await page.send(batch([write("location", "Beach", { held: true })]));
    page.pass(200);
    await page.send(batch(messages, 200, sweep));
    await page.send(batch([write("location", "Home", { shown: 1, time: 200 })], 200));
    page.pass(400);
    await page.send(batch([write("location", "Home", { time: 600 }), write("caption", "Noon", { time: 600, after: 0.9 })], 600));
    expect(page.shown("location")).toBe("Home");
    expect(page.waitsUntil()).toBe(1500);
  });

  test("waits for its first new text when the write that would show the hidden text is skipped", async () => {
    const page = makePage();
    await page.send(batch([write("location", "Beach", { held: true })]));
    page.pass(600);
    const skipped = write("location", "Beach", { time: 600 });
    const later = write("caption", "Noon", { time: 600, after: 0.9 });
    const plan = new Map([
      [skipped, "skip"],
      [later, "write"],
    ]);
    expect((page.ui as any).waitToCommit(batch([skipped, later], 600).params, [skipped, later], plan, 600)).toBe(900);
  });
});
