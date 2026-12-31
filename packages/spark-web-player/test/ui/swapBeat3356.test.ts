import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { CreateElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/CreateElementMessage";
import { DestroyElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/DestroyElementMessage";
import { EndLeaveMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/EndLeaveMessage";
import { PresenceElementsMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/PresenceElementsMessage";
import { UpdateElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/UpdateElementMessage";
import { PRESENCE_ATTRIBUTE } from "../../../sparkle-style-transformer/src/utils/sparkleSelector";
import UIManager from "../../src/app/managers/UIManager";

const ORIGIN = 1_000_000;
const HIDE_MS = 220;
const SHOW_MS = 380;
const FRAME_MS = 1000 / 60;

let now = ORIGIN;
const timeline = { currentTime: 0 };

class Fake {
  transitionProperty = "opacity";
  playState: AnimationPlayState = "running";
  playbackRate = 1;
  currentTime: number | null = 0;
  replaceState = "active";
  timeline = timeline;
  finished: Promise<Fake>;
  effect: { target: Element; getComputedTiming: () => { endTime: number } };
  protected _start: number | null = null;
  protected _done!: (value: Fake) => void;
  constructor(
    target: Element,
    public duration: number,
  ) {
    this.effect = { target, getComputedTiming: () => ({ endTime: duration }) };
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
    this.currentTime = Math.min(this.duration, (this.currentTime ?? 0) + ms);
    if (this.currentTime >= this.duration) {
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
    this.currentTime = this.duration;
    this.playState = "finished";
    this._done(this);
  }
  cancel() {
    this.playState = "idle";
  }
}

let ui: UIManager;
let overlay: HTMLElement;
const fakes = new Map<string, Map<string, Fake>>();
const playing: Fake[] = [];
const original = HTMLElement.prototype.getAnimations;

const animate = (id: string, presence: "hide" | "show", duration: number) => {
  const byPresence = fakes.get(id) ?? new Map<string, Fake>();
  fakes.set(id, byPresence);
  byPresence.set(presence, new Fake(document.createElement("div"), duration));
};

const fakeOf = (id: string, presence: "hide" | "show") => fakes.get(id)?.get(presence);

const batch = (messages: unknown[], extra: Record<string, unknown> = {}) =>
  ui.onReceiveNotification({ jsonrpc: "2.0", method: "ui/batch", params: { beat: ++beatNumber, messages, ...extra } } as never);

const create = (element: string, parent: string | null = null, attributes?: Record<string, string>) =>
  CreateElementMessage.type.request({ parent, element, type: "div", name: element, breakpoints: {}, ...(attributes ? { attributes } : {}) } as never);

const presence = (element: string, kind: "hide" | "show") =>
  PresenceElementsMessage.type.request({ effects: [{ element, presence: kind }] });

const destroy = (element: string) => DestroyElementMessage.type.request({ element } as never);

async function frame() {
  now += FRAME_MS;
  timeline.currentTime = now - ORIGIN;
  (document.timeline as { currentTime: number }).currentTime = timeline.currentTime;
  for (const fake of playing) {
    fake.advance(FRAME_MS);
  }
  await vi.advanceTimersByTimeAsync(FRAME_MS);
}

const exists = (id: string) => {
  const el = ui.getElement(id);
  return el != null && overlay.contains(el);
};

async function until(check: () => boolean, frames = 60) {
  for (let i = 0; i < frames && !check(); i += 1) {
    await frame();
  }
}

async function leaving(id: string) {
  animate(id, "hide", HIDE_MS);
  batch([presence(id, "hide")], { time: now - ORIGIN });
  await frame();
  await frame();
}

import {
  captureProperty,
  restoreProperty,
  type SavedProperty,
} from "./domGlobalsRegistry";

let beatNumber = 0;

let savedCSS: SavedProperty | undefined;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
  if (!document.timeline) {
    (document as any).timeline = { currentTime: 0 };
  }
  const g = globalThis as any;
  savedCSS = captureProperty(g, "CSS");
  g.CSS ??= {};
  g.CSS.escape ??= (value: string) => value;
  fakes.clear();
  playing.length = 0;
  HTMLElement.prototype.getAnimations = function (this: HTMLElement) {
    const state = this.getAttribute(PRESENCE_ATTRIBUTE);
    const fake = state === "hide" || state === "show" ? fakeOf((this as any).__sdId ?? this.id, state) : undefined;
    if (fake && !playing.includes(fake)) {
      playing.push(fake);
    }
    return fake && fake.playState !== "finished" ? [fake as unknown as Animation] : [];
  };
  now = ORIGIN;
  timeline.currentTime = 0;
  document.body.innerHTML = `<div id="game-ui"></div>`;
  overlay = document.getElementById("game-ui") as HTMLElement;
  ui = new UIManager({
    overlay,
    answer(_request: unknown, answered: unknown) {
      Promise.resolve(answered).catch(() => {});
    },
    emit() {},
    audioClock: { reading: { outputLatency: 0 }, toDocumentTime: (time: number) => time },
  } as never);
  batch([create("old")]);
  await frame();
  expect(exists("old")).toBe(true);
  await leaving("old");
});

afterEach(() => {
  ui.onDispose();
  HTMLElement.prototype.getAnimations = original;
  restoreProperty(globalThis as Record<string, unknown>, "CSS", savedCSS);
  vi.useRealTimers();
});

const swapIn = (gone: string, arriving: string) => {
  animate(arriving, "show", SHOW_MS);
  batch([destroy(gone), create(arriving, null, { [PRESENCE_ATTRIBUTE]: "initial" }), presence(arriving, "show")], {
    swap: true,
    after: [gone],
    time: now - ORIGIN,
  });
};

describe("a swap batch lands the moment the leave it follows ends (I-3356)", () => {
  test("it waits while the old entry's @hide plays and lands in the frame the @hide would reach its end", async () => {
    swapIn("old", "new");
    await frame();
    expect(exists("old")).toBe(true);
    expect(exists("new")).toBe(false);
    await until(() => exists("new"));
    expect(exists("new")).toBe(true);
    expect(exists("old")).toBe(false);
    const hide = fakeOf("old", "hide")!;
    expect(HIDE_MS - (hide.currentTime ?? 0)).toBeLessThanOrEqual(FRAME_MS * 2);
    await until(() => fakeOf("new", "show")!.playState === "running");
    expect(fakeOf("new", "show")!.playState).toBe("running");
  });

  test("it follows only the hides it names, not another element's longer hide", async () => {
    batch([create("other")]);
    await frame();
    animate("other", "hide", HIDE_MS * 4);
    batch([presence("other", "hide")], { time: now - ORIGIN });
    await frame();
    swapIn("old", "new");
    await until(() => exists("new"));
    expect(exists("new")).toBe(true);
    expect(fakeOf("other", "hide")!.playState).toBe("running");
  });

  test("it waits for a second @hide of an element that already hid once, as a reused draft does at the next send", async () => {
    batch([create("draft")]);
    await frame();
    await leaving("draft");
    await until(() => fakeOf("draft", "hide")!.playState === "finished");
    batch([UpdateElementMessage.type.request({ element: "draft", attributes: { [PRESENCE_ATTRIBUTE]: null }, breakpoints: {} } as never)]);
    await frame();
    expect(ui.getElement("draft")?.hasAttribute(PRESENCE_ATTRIBUTE)).toBe(false);
    await leaving("draft");
    animate("next", "show", SHOW_MS);
    batch([create("next")], { swap: true, after: ["draft"], time: now - ORIGIN });
    await frame();
    expect(exists("next")).toBe(false);
    await until(() => exists("next"));
    const hide = fakeOf("draft", "hide")!;
    expect(HIDE_MS - (hide.currentTime ?? 0)).toBeLessThanOrEqual(FRAME_MS * 2);
  });

  test("an end-leave lands it at once, cutting the @hide short and settling the swap's own arrival", async () => {
    swapIn("old", "new");
    await frame();
    expect(exists("new")).toBe(false);
    ui.onReceiveNotification(EndLeaveMessage.type.notification({}) as never);
    await vi.advanceTimersByTimeAsync(0);
    expect(exists("new")).toBe(true);
    expect(exists("old")).toBe(false);
    expect(fakeOf("old", "hide")!.playState).toBe("finished");
    expect(fakeOf("new", "show")!.playState).toBe("finished");
  });

  const LIMIT_MS = 500;
  const pausedMidLeave = async () => {
    (ui as any)._drawTimeout = LIMIT_MS / 1000;
    swapIn("old", "new");
    await frame();
    ui.onPause();
    fakeOf("old", "hide")!.pause();
  };
  const frames = async (ms: number) => {
    for (let spent = 0; spent < ms; spent += FRAME_MS) {
      await frame();
    }
  };

  test("a pause longer than the limit of its wait leaves the old entry in place, and the wait goes on after it (#4920)", async () => {
    await pausedMidLeave();
    await frames(LIMIT_MS * 2);
    expect(exists("old")).toBe(true);
    expect(exists("new")).toBe(false);
    expect(fakeOf("old", "hide")!.playState).toBe("paused");
    ui.onUnpause();
    fakeOf("old", "hide")!.play();
    await frame();
    expect(exists("old")).toBe(true);
    expect(exists("new")).toBe(false);
    await until(() => exists("new"));
    expect(exists("new")).toBe(true);
    expect(exists("old")).toBe(false);
    expect(HIDE_MS - (fakeOf("old", "hide")!.currentTime ?? 0)).toBeLessThanOrEqual(FRAME_MS * 2);
  });

  test.each([
    ["before", 0],
    ["after", LIMIT_MS * 2],
  ])("a settled batch taken during that pause %s the limit of the wait lands at once (#4920)", async (_, waited) => {
    await pausedMidLeave();
    await frames(waited);
    batch([create("stepped")], { settled: true });
    await frames(FRAME_MS * 3);
    expect(exists("new")).toBe(true);
    expect(exists("stepped")).toBe(true);
  });

  test("a swap that arrives during a pause still lands at the limit of its wait (#4920)", async () => {
    (ui as any)._drawTimeout = LIMIT_MS / 1000;
    ui.onPause();
    fakeOf("old", "hide")!.pause();
    swapIn("old", "new");
    await frames(LIMIT_MS / 2);
    expect(exists("new")).toBe(false);
    await frames(LIMIT_MS);
    expect(exists("new")).toBe(true);
  });

  test("an end-leave that arrives after its swap has landed does not cut the next swap's arrival", async () => {
    swapIn("old", "new");
    await until(() => exists("new"));
    ui.onReceiveNotification(EndLeaveMessage.type.notification({}) as never);
    await vi.advanceTimersByTimeAsync(0);
    await until(() => fakeOf("new", "show")!.playState === "finished");
    await leaving("new");
    swapIn("new", "newer");
    await frame();
    expect(exists("new")).toBe(true);
    await until(() => exists("newer"));
    expect(exists("newer")).toBe(true);
    await until(() => fakeOf("newer", "show")!.playState === "running");
    expect(fakeOf("newer", "show")!.playState).toBe("running");
  });

  test("direct ops held behind a swap run in arrival order once it lands", async () => {
    swapIn("old", "new");
    await frame();
    const first = ui.onReceiveRequest(create("a", "new") as never);
    const second = ui.onReceiveRequest(create("b", "a") as never);
    await frame();
    expect(exists("a")).toBe(false);
    await until(() => exists("new"));
    await Promise.all([first, second]);
    expect(overlay.querySelector(".new .a .b")).toBe(ui.getElement("b"));
  });

  test("a direct op held behind a swap does not force a timed batch queued after it", async () => {
    swapIn("old", "new");
    await frame();
    const direct = ui.onReceiveRequest(create("a", "new") as never);
    batch([create("later")], { time: now - ORIGIN + 500 });
    await until(() => exists("new"));
    await direct;
    expect(exists("a")).toBe(true);
    expect(exists("later")).toBe(false);
    await until(() => exists("later"));
    expect(exists("later")).toBe(true);
  });

  test("a direct op that arrives while a swap is held waits behind it instead of cutting the leave", async () => {
    swapIn("old", "new");
    await frame();
    const created = ui.onReceiveRequest(create("after", "new") as never);
    await frame();
    expect(exists("old")).toBe(true);
    expect(exists("after")).toBe(false);
    await until(() => exists("new"));
    await created;
    expect(exists("old")).toBe(false);
    expect(overlay.querySelector(".new .after")).toBe(ui.getElement("after"));
  });
});
