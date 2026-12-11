import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { CreateElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/CreateElementMessage";
import { DestroyElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/DestroyElementMessage";
import { EndLeaveMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/EndLeaveMessage";
import { PresenceElementsMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/PresenceElementsMessage";
import { PRESENCE_ATTRIBUTE } from "../../../sparkle-style-transformer/src/utils/sparkleSelector";
import UIManager from "../../src/app/managers/UIManager";

const ORIGIN = 1_000_000;
const HIDE_MS = 220;
const FRAME_MS = 1000 / 60;

let now = ORIGIN;
const timeline = { currentTime: 0 };

class Hide {
  transitionProperty = "opacity";
  playState: AnimationPlayState = "running";
  playbackRate = 1;
  currentTime: number | null = 0;
  replaceState = "active";
  timeline = timeline;
  finished: Promise<Hide>;
  protected _start: number | null = null;
  protected _done!: (value: Hide) => void;
  constructor(public effect: { target: Element; getComputedTiming: () => { endTime: number } }) {
    this.finished = new Promise((resolve) => {
      this._done = resolve;
    });
  }
  get startTime() {
    return this._start;
  }
  set startTime(value: number | null) {
    this._start = value;
    if (value != null && this.playState === "paused") {
      this.playState = "running";
    }
  }
  advance(ms: number) {
    if (this.playState !== "running") {
      return;
    }
    this.currentTime = Math.min(HIDE_MS, (this.currentTime ?? 0) + ms);
    if (this.currentTime >= HIDE_MS) {
      this.finish();
    }
  }
  pause() {
    if (this.playState === "running") {
      this.playState = "paused";
    }
  }
  play() {
    this.playState = "running";
  }
  finish() {
    this.currentTime = HIDE_MS;
    this.playState = "finished";
    this._done(this);
  }
  cancel() {
    this.playState = "idle";
  }
}

let ui: UIManager;
let overlay: HTMLElement;
let hides: Hide[];

const beat = (messages: unknown[], extra: Record<string, unknown> = {}) =>
  ui.onReceiveNotification({ jsonrpc: "2.0", method: "ui/beat", params: { messages, ...extra } } as never);

const create = (element: string) =>
  CreateElementMessage.type.request({ parent: null, element, type: "div", name: element, breakpoints: {} } as never);

async function frame() {
  now += FRAME_MS;
  timeline.currentTime = now - ORIGIN;
  (document.timeline as { currentTime: number }).currentTime = timeline.currentTime;
  for (const hide of hides) {
    hide.advance(FRAME_MS);
  }
  await vi.advanceTimersByTimeAsync(FRAME_MS);
}

const present = () => overlay.querySelector("#old") !== null;
const arrived = () => overlay.querySelector("#new") !== null;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
  if (!document.timeline) {
    (document as any).timeline = { currentTime: 0 };
  }
  const g = globalThis as any;
  g.CSS ??= {};
  g.CSS.escape ??= (value: string) => value;
  now = ORIGIN;
  timeline.currentTime = 0;
  hides = [];
  document.body.innerHTML = `<div id="game-ui"></div>`;
  overlay = document.getElementById("game-ui") as HTMLElement;
  ui = new UIManager({
    overlay,
    answer() {},
    emit() {},
    audioClock: { reading: { outputLatency: 0 }, toDocumentTime: (time: number) => time },
  } as never);
  beat([create("old")]);
  await frame();
  const old = overlay.querySelector("#old") as HTMLElement;
  expect(old).not.toBeNull();
  const hide = new Hide({ target: old, getComputedTiming: () => ({ endTime: HIDE_MS }) });
  old.getAnimations = () => (old.getAttribute(PRESENCE_ATTRIBUTE) === "hide" ? [hide as unknown as Animation] : []);
  hides.push(hide);
  beat([PresenceElementsMessage.type.request({ effects: [{ element: "old", presence: "hide" }] })], { time: now - ORIGIN });
  await frame();
  await frame();
});

afterEach(() => {
  ui.onDispose();
  vi.useRealTimers();
});

describe("a swap beat lands the moment the leave it follows ends (I-3356)", () => {
  test("it waits while the old entry's @hide plays and lands in the frame the @hide would reach its end", async () => {
    beat([DestroyElementMessage.type.request({ element: "old" } as never), create("new")], { swap: true, time: now - ORIGIN });
    await frame();
    expect(present()).toBe(true);
    expect(arrived()).toBe(false);
    let frames = 0;
    while (!arrived() && frames < 40) {
      await frame();
      frames += 1;
    }
    expect(arrived()).toBe(true);
    expect(present()).toBe(false);
    const hide = hides[0]!;
    expect(HIDE_MS - (hide.currentTime ?? 0)).toBeLessThanOrEqual(FRAME_MS * 2);
  });

  test("an end-leave lands it at once, cutting the @hide short", async () => {
    beat([DestroyElementMessage.type.request({ element: "old" } as never), create("new")], { swap: true, time: now - ORIGIN });
    await frame();
    expect(arrived()).toBe(false);
    ui.onReceiveNotification(EndLeaveMessage.type.notification({}) as never);
    await vi.advanceTimersByTimeAsync(0);
    expect(arrived()).toBe(true);
    expect(present()).toBe(false);
    expect(hides[0]!.playState).toBe("finished");
  });
});
