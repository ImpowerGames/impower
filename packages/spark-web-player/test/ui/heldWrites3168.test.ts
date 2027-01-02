import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { BatchElementsMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/BatchElementsMessage";
import { BeginReconcileMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/BeginReconcileMessage";
import { CreateElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/CreateElementMessage";
import { UpdateElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/UpdateElementMessage";
import { WriteTextMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/WriteTextMessage";
import { AudioClock } from "../../src/app/AudioClock";
import UIManager from "../../src/app/managers/UIManager";
import { MorphPlayback } from "../../src/app/morph/MorphPlayback";
import { flushMicrotasks } from "./domTestHarness";
import { animations, TimedAnimation, TimedEffect, timeline } from "./timedAnimation";

const FRAME = 16;

const LETTER_STEP = 0.1;
const TEXT = "abcdefghij";

const line = (flags: { instant: boolean; held?: boolean }, time?: number) =>
  WriteTextMessage.type.request({
    target: "dialogue",
    instructions: [...TEXT].map((text, i) => ({
      text,
      after: i * LETTER_STEP,
      over: 0,
    })) as any,
    instant: flags.instant,
    ...(flags.held ? { held: true } : {}),
    ...(time != null ? { time } : {}),
  });

const batch = (messages: unknown[], time?: number) =>
  BatchElementsMessage.type.notification({ beat: ++beatNumber,
    messages,
    ...(time != null ? { time } : {}),
  } as any);

const clear = () => WriteTextMessage.type.request({ target: "dialogue", instructions: [], instant: true });

const name = () =>
  WriteTextMessage.type.request({ target: "dialogue", instructions: [{ text: "HANA" }] as any, instant: false });

const makePage = () => {
  timeline.currentTime = 0;
  const overlay = document.createElement("div");
  overlay.innerHTML = `<div class="dialogue"><div class="text"></div></div>`;
  document.body.appendChild(overlay);
  const app: any = {
    previewing: false,
    overlay,
    audioClock: new AudioClock(0, () => 0),
    emit: () => {},
  };
  let ui = new UIManager(app);
  MorphPlayback.for(overlay).configure({ requestFrame: () => 0, cancelFrame: () => {} });
  ui.onUpdate({ elapsedTime: 0 } as any);
  let elapsed = 0;
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => frames.push(cb));
  const draw = (ms: number) => {
    timeline.currentTime += ms;
    for (const cb of frames.splice(0)) {
      cb(timeline.currentTime);
    }
    elapsed += ms / 1000;
    ui.onUpdate({ elapsedTime: elapsed } as any);
    for (const animation of animations) {
      animation.update();
    }
  };
  const frame = (ms: number) => [Math.min(ms, FRAME), ms - FRAME].filter((step, i) => i === 0 || step > 0).forEach(draw);
  const handOver = () => {
    ui = new UIManager({ ...app });
    ui.onUpdate({ elapsedTime: elapsed } as any);
  };
  const letters = () => Array.from(overlay.querySelectorAll(".dialogue .text .textletter"));
  const revealed = () =>
    letters().filter((letter) => {
      const reveal = (letter as any).__sdReveal as TimedAnimation | undefined;
      if (!reveal) {
        return (letter as HTMLElement).style.opacity === "1";
      }
      const time = reveal.currentTime;
      return time != null && time >= Number(reveal.effect.timing.delay ?? 0) - 1e-6;
    }).length;
  const send = async (message: unknown) => {
    ui.onReceiveNotification(message as any);
    await flushMicrotasks(20);
    frame(0);
    await flushMicrotasks(20);
  };
  const request = async (message: unknown) => {
    await ui.onReceiveRequest(message as any);
    await flushMicrotasks(20);
  };
  return { ui, handOver, overlay, letters, revealed, frame, send, request, now: () => timeline.currentTime };
};

import {
  captureProperty,
  restoreProperty,
  type SavedProperty,
} from "./domGlobalsRegistry";

let beatNumber = 0;

let savedCSS: SavedProperty | undefined;

let previous: { Animation: unknown; KeyframeEffect: unknown; timeline: unknown };

beforeEach(() => {
  const g = globalThis as any;
  savedCSS = captureProperty(g, "CSS");
  previous = {
    Animation: g.Animation,
    KeyframeEffect: g.KeyframeEffect,
    timeline: (document as any).timeline,
  };
  animations.length = 0;
  g.Animation = TimedAnimation;
  g.KeyframeEffect = TimedEffect;
  Object.defineProperty(document, "timeline", { configurable: true, value: timeline });
  g.CSS ??= {};
  g.CSS.escape ??= (value: string) => value;
});

afterEach(() => {
  const g = globalThis as any;
  g.Animation = previous.Animation;
  g.KeyframeEffect = previous.KeyframeEffect;
  restoreProperty(g, "CSS", savedCSS);
  Object.defineProperty(document, "timeline", { configurable: true, value: previous.timeline });
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("a line written ahead and held (I-3168, I-3210)", () => {
  test("lays its letters out unrevealed, and types them out when the same line is written timed", async () => {
    const page = makePage();
    await page.send(batch([line({ instant: false, held: true })]));
    expect(page.letters()).toHaveLength(TEXT.length);
    expect(page.revealed()).toBe(0);
    page.frame(2_000);
    expect(page.revealed()).toBe(0);
    const held = page.letters();
    await page.send(batch([line({ instant: false }, page.now())], page.now()));
    expect(page.letters()).toEqual(held);
    expect(page.revealed()).toBeLessThanOrEqual(1);
    page.frame(450);
    const midway = page.revealed();
    expect(midway).toBeGreaterThan(1);
    expect(midway).toBeLessThan(TEXT.length);
    page.frame(1_000);
    expect(page.revealed()).toBe(TEXT.length);
  });
});

describe("a held line released to its element and to one that holds nothing yet (I-3168)", () => {
  const towards = (target: string, flags: { instant: boolean; held?: boolean }, time?: number) =>
    WriteTextMessage.type.request({
      ...line(flags, time).params,
      target,
    } as any);

  const twoPlaces = () => {
    const page = makePage();
    page.overlay.innerHTML = `<div id="draft" class="dialogue draft"><div class="text"></div></div><div id="mirror" class="dialogue mirror"><div class="text"></div></div>`;
    const lettersOf = (id: string) => Array.from(page.overlay.querySelectorAll(`#${id} .text .textletter`));
    return { page, lettersOf };
  };

  test("types the held copy in place and writes the other element once, with no second copy in the held one", async () => {
    const { page, lettersOf } = twoPlaces();
    await page.send(batch([towards("draft", { instant: false, held: true })]));
    expect(lettersOf("draft")).toHaveLength(TEXT.length);
    const held = lettersOf("draft");
    await page.send(batch([towards("dialogue", { instant: false }, page.now())], page.now()));
    expect(lettersOf("draft")).toEqual(held);
    expect(lettersOf("mirror")).toHaveLength(TEXT.length);
    page.frame(450);
    const typed = held.filter((letter) => {
      const reveal = (letter as any).__sdReveal as TimedAnimation | undefined;
      return reveal?.currentTime != null && reveal.currentTime >= Number(reveal.effect.timing.delay ?? 0) - 1e-6;
    }).length;
    expect(typed).toBeGreaterThan(1);
    expect(typed).toBeLessThan(TEXT.length);
  });

  test("shows the held copy at once and writes the other element once when the release is instant", async () => {
    const { page, lettersOf } = twoPlaces();
    await page.send(batch([towards("draft", { instant: false, held: true })]));
    const held = lettersOf("draft");
    await page.send(batch([towards("dialogue", { instant: true })]));
    expect(lettersOf("draft")).toEqual(held);
    expect(lettersOf("mirror")).toHaveLength(TEXT.length);
    expect(page.revealed()).toBe(2 * TEXT.length);
  });
});

describe("a write identical to what an element shows, with the same flags (I-3168)", () => {
  test("is skipped: the letters the first write drew stay in place", async () => {
    const page = makePage();
    await page.send(batch([line({ instant: true })]));
    expect(page.revealed()).toBe(TEXT.length);
    const before = page.letters();
    await page.send(batch([line({ instant: true })]));
    expect(page.letters()).toEqual(before);
    expect(page.revealed()).toBe(TEXT.length);
  });
});

describe("a game's first batch over the line another game's manager drew (I-3829)", () => {
  const connect = (write: unknown, time?: number) =>
    BatchElementsMessage.type.notification({ beat: ++beatNumber,
      messages: [BeginReconcileMessage.type.notification({}), clear(), write],
      ...(time != null ? { time } : {}),
      sweep: true,
    } as any);

  test("types the same line from its first letter", async () => {
    const page = makePage();
    await page.send(batch([line({ instant: true })]));
    expect(page.revealed()).toBe(TEXT.length);
    page.handOver();
    await page.send(connect(line({ instant: false }, page.now()), page.now()));
    expect(page.letters()).toHaveLength(TEXT.length);
    expect(page.revealed()).toBeLessThanOrEqual(1);
    page.frame(450);
    const midway = page.revealed();
    expect(midway).toBeGreaterThan(1);
    expect(midway).toBeLessThan(TEXT.length);
    page.frame(1_000);
    expect(page.revealed()).toBe(TEXT.length);
  });

  test("lays the same line out unrevealed when it is written held", async () => {
    const page = makePage();
    await page.send(batch([line({ instant: true })]));
    page.handOver();
    await page.send(connect(line({ instant: false, held: true })));
    expect(page.letters()).toHaveLength(TEXT.length);
    expect(page.revealed()).toBe(0);
  });

  test("keeps the letters of a line written at once", async () => {
    const page = makePage();
    await page.send(batch([line({ instant: true })]));
    const before = page.letters();
    page.handOver();
    await page.send(connect(line({ instant: true })));
    expect(page.letters()).toEqual(before);
    expect(page.revealed()).toBe(TEXT.length);
  });

  test("keeps the letters of text with no delays, as a speaker's name has none", async () => {
    const page = makePage();
    await page.send(batch([name()]));
    const before = page.letters();
    expect(before.length).toBeGreaterThan(0);
    page.handOver();
    await page.send(connect(name(), page.now()));
    expect(page.letters()).toEqual(before);
  });
});

describe("a line with the same words as the line before it (I-3838)", () => {
  const typed = async () => {
    const page = makePage();
    await page.send(batch([clear(), line({ instant: false }, page.now())], page.now()));
    page.frame(2_000);
    expect(page.revealed()).toBe(TEXT.length);
    return page;
  };

  test("types out from its first letter", async () => {
    const page = await typed();
    await page.send(batch([clear(), line({ instant: false }, page.now())], page.now()));
    expect(page.letters()).toHaveLength(TEXT.length);
    expect(page.revealed()).toBeLessThanOrEqual(1);
    page.frame(450);
    const midway = page.revealed();
    expect(midway).toBeGreaterThan(1);
    expect(midway).toBeLessThan(TEXT.length);
    page.frame(1_000);
    expect(page.revealed()).toBe(TEXT.length);
  });

  test("lies unrevealed when it is written held, and types out when it is released", async () => {
    const page = await typed();
    await page.send(batch([clear(), line({ instant: false, held: true })]));
    expect(page.letters()).toHaveLength(TEXT.length);
    expect(page.revealed()).toBe(0);
    const held = page.letters();
    await page.send(batch([line({ instant: false }, page.now())], page.now()));
    expect(page.letters()).toEqual(held);
    page.frame(450);
    const midway = page.revealed();
    expect(midway).toBeGreaterThan(1);
    expect(midway).toBeLessThan(TEXT.length);
  });

  test("keeps its letters when it is written at once", async () => {
    const page = await typed();
    const before = page.letters();
    await page.send(batch([clear(), line({ instant: true })]));
    expect(page.letters()).toEqual(before);
    expect(page.revealed()).toBe(TEXT.length);
  });

  test("keeps the letters of an unchanged speaker name, which has no delays", async () => {
    const page = makePage();
    await page.send(batch([clear(), name()], page.now()));
    const before = page.letters();
    expect(before.length).toBeGreaterThan(0);
    await page.send(batch([clear(), name()], page.now()));
    expect(page.letters()).toEqual(before);
  });
});

describe("an element created again with the same id (I-3168)", () => {
  const create = (attributes?: Record<string, string>) =>
    CreateElementMessage.type.request({
      parent: null,
      element: "draft",
      type: "div",
      name: "draft",
      ...(attributes ? { attributes } : {}),
    } as any);

  const mark = (value: string | null) =>
    UpdateElementMessage.type.request({
      element: "draft",
      attributes: { "data-held-room": value },
    } as any);

  test("loses an attribute an update gave it when the same create comes again", async () => {
    const page = makePage();
    await page.request(create());
    await page.request(mark(""));
    const draft = (page.ui as any).getElement("draft") as HTMLElement;
    expect(draft.hasAttribute("data-held-room")).toBe(true);
    await page.request(create());
    expect((page.ui as any).getElement("draft")).toBe(draft);
    expect(draft.hasAttribute("data-held-room")).toBe(false);
  });

  test("keeps the class its name gives it when an update changed the class", async () => {
    const page = makePage();
    await page.request(create());
    await page.request(
      UpdateElementMessage.type.request({ element: "draft", attributes: { class: "draft expanded" } } as any),
    );
    await page.request(create());
    const draft = (page.ui as any).getElement("draft") as HTMLElement;
    expect(draft.classList.contains("draft")).toBe(true);
  });

  test("loses it after a second identical create too, and keeps an attribute the create itself carries", async () => {
    const page = makePage();
    await page.request(create({ "data-variant": "send" }));
    for (let i = 0; i < 2; i += 1) {
      await page.request(mark(""));
      await page.request(create({ "data-variant": "send" }));
      const draft = (page.ui as any).getElement("draft") as HTMLElement;
      expect(draft.hasAttribute("data-held-room")).toBe(false);
      expect(draft.getAttribute("data-variant")).toBe("send");
    }
  });
});
