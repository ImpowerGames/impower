import { afterEach, describe, expect, test, vi } from "vitest";
import { createMorphHost } from "@impower/sparkdown/src/morph/hosts";
import { serializeMorphRecipe } from "@impower/sparkdown/src/morph/recipe";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import type { MorphTiming } from "@impower/sparkdown/src/morph/types";
import { blink, talk, talkingPortrait } from "@impower/sparkdown/test/morph/fixtures";
import type { WriteImageParams } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { pictureViewOf } from "../../../spark-dom/src/utils/placePicture";
import UIManager from "../../src/app/managers/UIManager";
import { MorphLayer, MorphPlayback, type PictureBitmap } from "../../src/app/morph/MorphPlayback";
import { MeasureFrame } from "../../src/app/utils/replicate";
import { createDOMHarness, flushMicrotasks, untilShown } from "./domTestHarness";

let beatNumber = 0;

vi.setConfig({ testTimeout: 120_000 });

const SOURCE = `layout main {
  stage {
    portrait {
      image
      mask
    }
  }
  textbox {
    dialogue {
      text
    }
  }
}

scene start
  Nothing yet.
end
`;

const BOX = { width: 400, height: 300 };
const NATURAL = { width: 160, height: 120 };
const LOOKS = 12;

const artOf = (look: number) => talkingPortrait().replace("<svg", `<svg data-look="${look}"`).replace("</svg>", `<path data-name="badge" d="M${look} 0h4v4z" fill="#123"/></svg>`);

const loop = { duration: 0.2, delay: 0, easing: "linear", iterations: "infinite", direction: "normal", iteration_delay_min: 0.3, iteration_delay_max: 0.3 } as MorphTiming;

const speech = { trigger: "speech", duration: 0.4, delay: 0, easing: "linear", iterations: 1, direction: "normal" } as MorphTiming;

type Plays = ("blink" | "talk")[];

const SHOW = { $type: "animation", $name: "show", keyframes: [], timing: { delay: 0, duration: 0 } };

const show = (look: number, morphs: Plays): WriteImageParams => ({
  target: "portrait",
  instant: false,
  instructions: [
    {
      control: "show",
      content: {
        background: `url("/src/nova-${look}.svg")`,
        imageNames: `nova-${look}`,
        srcs: [`/src/nova-${look}.svg`],
        pictures: [{ layer: 0, span: 1, name: `nova-${look}`, vector: true, files: [{ src: `/src/nova-${look}.svg`, name: `nova-${look}.svg` }] }],
        morph: {
          plays: morphs.map((morph) => ({
            layer: 0,
            ref: { morphs: ["blink", "talk"], key: `nova-${look}`, image: `nova-${look}`, selection: "{}", groups: ["mouth", "eyes"] },
            morph,
            owner: "nova",
            timing: morph === "blink" ? loop : speech,
            definition: "d",
          })),
          epoch: 0,
        },
        enterAnimations: [SHOW as never],
        previousHideAnimations: [{ ...SHOW, $name: "hide" } as never],
      },
    },
  ],
});

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.restoreAllMocks();
});

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 2000; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

async function setup(onPose?: () => void) {
  const h = createDOMHarness(SOURCE, 0, { compose: true });
  await h.ready;
  await h.rerender(SOURCE, 0);
  await untilShown(h.overlay);
  const win = h.overlay.ownerDocument.defaultView as Window & typeof globalThis;
  const effect = (win as unknown as { KeyframeEffect: { prototype: Record<string, unknown> } }).KeyframeEffect.prototype;
  effect["getTiming"] ??= () => ({ delay: 0, duration: 0 });
  effect["getComputedTiming"] ??= () => ({ progress: 0, endTime: 0 });
  Object.defineProperty(win, "devicePixelRatio", { configurable: true, value: 1 });
  const sheet = win.document.createElement("style");
  sheet.textContent = `.image > .instance, .mask > .instance { width: ${BOX.width}px !important; height: ${BOX.height}px !important; background-size: 100% 100% !important; background-position: 0% 0% !important; background-repeat: no-repeat !important; }`;
  win.document.head.appendChild(sheet);
  const proto = win.HTMLElement.prototype as HTMLElement;
  const laidOut = (el: HTMLElement) => el.classList.contains("instance");
  const define = (name: string, descriptor: PropertyDescriptor) => {
    const own = Object.getOwnPropertyDescriptor(proto, name);
    Object.defineProperty(proto, name, { configurable: true, ...descriptor });
    cleanups.push(() => {
      if (own) Object.defineProperty(proto, name, own);
      else delete (proto as unknown as Record<string, unknown>)[name];
    });
  };
  define("offsetWidth", { get(this: HTMLElement) { return laidOut(this) ? BOX.width : 0; } });
  define("offsetHeight", { get(this: HTMLElement) { return laidOut(this) ? BOX.height : 0; } });
  define("getBoundingClientRect", {
    value(this: HTMLElement) {
      const zoom = laidOut(this) ? pictureViewOf(this).zoom : 0;
      const across = BOX.width * zoom;
      const down = BOX.height * zoom;
      return { x: 0, y: 0, left: 0, top: 0, right: across, bottom: down, width: across, height: down, toJSON() {} };
    },
  });
  const work = { rest: 0, pose: 0, outline: 0, rehearsed: 0, replicated: 0, applied: 0 };
  const kept = new Set<{ look: number }>();
  let sent = -1;
  const order: string[] = [];
  const service = new MorphBakeService();
  const vectors = new Map<string, PictureBitmap>();
  const playback = MorphPlayback.for(h.overlay);
  playback.configure({
    requestFrame: (callback) => win.setTimeout(() => callback(win.performance.now()), 16) as unknown as number,
    cancelFrame: (handle) => win.clearTimeout(handle),
    host: createMorphHost({
      service,
      channel: () => ({ recipes: { blink: serializeMorphRecipe(blink({ blend: "cut", clips: [] })), talk: serializeMorphRecipe(talk({ blend: "cut", clips: [] })) }, variants: {} }),
      readSource: async (ref) => {
        order.push("artifact");
        return { text: artOf(Number(ref.image.split("-")[1])) };
      },
    }),
    pictureCanvas: () => ({ globalAlpha: 1, imageSmoothingEnabled: true, setTransform() {}, clearRect() {}, drawImage() {} }),
    loadPicture: async (src) => {
      order.push("picture");
      let bitmap = vectors.get(src);
      if (!bitmap) {
        bitmap = { image: { src } as never, ...NATURAL, vector: { text: artOf(Number(/-(\d+)\.svg/.exec(src)![1])), viewBox: true, src } as never };
        vectors.set(src, bitmap);
      }
      return bitmap;
    },
    rasterizeSvgLayer: async (source) => {
      const rest = !!(source as { src?: string }).src;
      work[rest ? "rest" : "pose"] += 1;
      if (!rest) onPose?.();
      const drawing = { look: sent };
      kept.add(drawing);
      return { image: {} as never, release: () => void kept.delete(drawing) };
    },
    encodeOutline: async () => {
      work.outline += 1;
      return { url: `blob:outline-${work.outline}`, release() {} };
    },
  });
  playback.setEnabled(true);
  (h.ui as unknown as { app: { previewing?: boolean } }).app.previewing = true;
  const target = UIManager.prototype as unknown as { applyBatch: (...args: unknown[]) => void; applyBatchOps: (...args: unknown[]) => boolean };
  const apply = target.applyBatch;
  const applyOps = target.applyBatchOps;
  vi.spyOn(target, "applyBatch").mockImplementation(function (this: unknown, ...args) {
    work[this === ui ? "applied" : "rehearsed"] += 1;
    return apply.apply(this, args);
  });
  vi.spyOn(target, "applyBatchOps").mockImplementation(function (this: unknown, ...args) {
    if (this === ui) order.push("write");
    return applyOps.apply(this, args);
  });
  const replicate = MeasureFrame.prototype.replicate;
  vi.spyOn(MeasureFrame.prototype, "replicate").mockImplementation(function (this: MeasureFrame, ...args) {
    work.replicated += 1;
    order.push("rehearse");
    return replicate.apply(this, args);
  });
  const holdArea = MorphLayer.prototype.holdArea;
  vi.spyOn(MorphLayer.prototype, "holdArea").mockImplementation(function (this: MorphLayer) {
    order.push("measure");
    return holdArea.call(this);
  });
  const ui = h.ui;
  cleanups.push(() => ui.onDispose());
  let id = 0;
  const beat = async (look: number, morphs: Plays = ["blink"]) => {
    const applied = work.applied;
    sent = look;
    ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "ui/batch",
      params: { beat: ++beatNumber,
        messages: [{ jsonrpc: "2.0", id: `write-${++id}`, method: "ui/write-image", params: show(look, morphs) }],
        source: { uri: "file:///main.sd", range: { start: { line: look, character: 0 }, end: { line: look, character: 1 } } },
      },
    } as never);
    await until(() => work.applied > applied, `beat ${look}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await flushMicrotasks(10);
  };
  const pass = async () => {
    const before = { ...work };
    for (let look = 0; look < LOOKS; look++) await beat(look);
    return Object.fromEntries(Object.entries(work).map(([name, count]) => [name, count - before[name as keyof typeof before]])) as typeof work;
  };
  const shown = () => [...h.overlay.querySelectorAll(".portrait > .image > .instance")].length;
  return { work, kept, service, beat, pass, order, shown };
}

describe("the stopped preview draws each look it shows and keeps nothing of the looks before it (#3524)", () => {
  test("once the next look is shown, no drawing of an earlier look is held, and an earlier look shown again is drawn again", async () => {
    const t = await setup();
    const first = await t.pass();
    expect(first).toMatchObject({ rest: LOOKS, outline: LOOKS, rehearsed: LOOKS, replicated: LOOKS, applied: LOOKS });
    expect(first.pose).toBeGreaterThanOrEqual(LOOKS);
    expect(t.shown()).toBe(1);
    expect([...new Set([...t.kept].map(({ look }) => look))]).toEqual([LOOKS - 1]);
    expect(await t.pass()).toMatchObject({ rest: LOOKS, pose: first.pose, outline: LOOKS });
    expect(t.kept.size).toBe(1 + first.pose / LOOKS);
  });

  test("a look's picture and artifact are asked for before its beat is measured, once each, and only the shown look holds its artifact", async () => {
    const t = await setup();
    await t.beat(0);
    t.order.length = 0;
    await t.beat(1);
    expect(t.order.slice(0, 3)).toEqual(["picture", "artifact", "rehearse"]);
    expect(t.order.filter((step) => step === "picture" || step === "artifact")).toHaveLength(2);
    expect(t.service.stats()).toMatchObject({ referenced: 1, inFlight: 0 });
  });

  test("a pose still to be drawn waits for a task of its own when the poses before it are at hand", async () => {
    let found = 0;
    let sameTask = false;
    const atHand = MorphPlayback.prototype.atHand;
    vi.spyOn(MorphPlayback.prototype, "atHand").mockImplementation(function (this: MorphPlayback, ...args) {
      const held = atHand.apply(this, args);
      if (held) {
        found += 1;
        sameTask = true;
        setTimeout(() => (sameTask = false), 0);
      }
      return held;
    });
    const drawn: boolean[] = [];
    const t = await setup(() => void drawn.push(sameTask));
    await t.beat(0, ["talk"]);
    drawn.length = 0;
    found = 0;
    await t.beat(0, ["blink", "talk"]);
    expect(found).toBeGreaterThan(0);
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn).not.toContain(true);
  });

  test("the areas of a beat's prepared pictures are measured before its first write", async () => {
    const t = await setup();
    await t.beat(0);
    t.order.length = 0;
    await t.beat(1);
    expect(t.order.filter((step) => step === "measure").length).toBeGreaterThan(0);
    expect(t.order.lastIndexOf("measure")).toBeLessThan(t.order.indexOf("write"));
  });
});
