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

const SHOW = { $type: "animation", $name: "show", keyframes: [], timing: { delay: 0, duration: 0 } };

const speech = { trigger: "speech", duration: 0.4, delay: 0, easing: "linear", iterations: 1, direction: "normal" } as MorphTiming;

const show = (look: number, morphs: ("blink" | "talk")[] = ["blink"]): WriteImageParams => ({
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
            ref: { morphs, key: `nova-${look}-${morphs.join("-")}`, image: `nova-${look}`, selection: "{}", groups: ["mouth", "eyes"] },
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

interface SetupOptions {
  pack?: (image: { pose?: number }) => Blob | undefined;
  onOpen?: () => void;
  onPose?: () => void;
  onRaster?: (look: number) => Promise<void> | undefined;
}

async function setup(options: SetupOptions = {}) {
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
  const work = { rest: 0, pose: 0, outline: 0, packed: 0, rehearsed: 0, replicated: 0, applied: 0 };
  const vectors = new Map<string, PictureBitmap>();
  const playback = MorphPlayback.for(h.overlay);
  playback.configure({
    requestFrame: (callback) => win.setTimeout(() => callback(win.performance.now()), 16) as unknown as number,
    cancelFrame: (handle) => win.clearTimeout(handle),
    host: createMorphHost({
      service: new MorphBakeService(),
      channel: () => ({ recipes: { blink: serializeMorphRecipe(blink({ blend: "cut", clips: [] })), talk: serializeMorphRecipe(talk({ blend: "cut", clips: [] })) }, variants: {} }),
      readSource: async (ref) => ({ text: artOf(Number(ref.image.split("-")[1])) }),
    }),
    pictureCanvas: () => ({ globalAlpha: 1, imageSmoothingEnabled: true, setTransform() {}, clearRect() {}, drawImage() {} }),
    loadPicture: async (src) => {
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
      if (rest) await options.onRaster?.(Number(/data-look="(\d+)"/.exec(source.text)![1]));
      else options.onPose?.();
      return { image: (rest ? {} : { pose: work.pose }) as never, release() {} };
    },
    encodeOutline: async () => {
      work.outline += 1;
      return { url: `blob:outline-${work.outline}`, bytes: 120_000, release() {} };
    },
    packDrawings: {
      pack: async (image) => {
        work.packed += 1;
        return options.pack ? options.pack(image as never) : new Blob(["drawing"]);
      },
      open: async () => {
        options.onOpen?.();
        return { image: {} as never, release() {} };
      },
      whenIdle: (run) => {
        const handle = setTimeout(run, 0);
        return () => clearTimeout(handle);
      },
    },
  });
  playback.setEnabled(true);
  (h.ui as unknown as { app: { previewing?: boolean } }).app.previewing = true;
  const order: string[] = [];
  const target = UIManager.prototype as unknown as { applyBeat: (...args: unknown[]) => void; applyBeatOps: (...args: unknown[]) => boolean };
  const apply = target.applyBeat;
  const applyOps = target.applyBeatOps;
  vi.spyOn(target, "applyBeat").mockImplementation(function (this: unknown, ...args) {
    work[this === ui ? "applied" : "rehearsed"] += 1;
    return apply.apply(this, args);
  });
  vi.spyOn(target, "applyBeatOps").mockImplementation(function (this: unknown, ...args) {
    if (this === ui) order.push("write");
    return applyOps.apply(this, args);
  });
  const replicate = MeasureFrame.prototype.replicate;
  vi.spyOn(MeasureFrame.prototype, "replicate").mockImplementation(function (this: MeasureFrame, ...args) {
    work.replicated += 1;
    return replicate.apply(this, args);
  });
  const holdArea = MorphLayer.prototype.holdArea;
  vi.spyOn(MorphLayer.prototype, "holdArea").mockImplementation(function (this: MorphLayer) {
    order.push("measure");
    return holdArea.call(this);
  });
  let ui: UIManager = h.ui;
  cleanups.push(() => ui.onDispose());
  const restart = async () => {
    ui.onDispose();
    ui = new UIManager((h.ui as unknown as { app: never }).app);
    await ui.onInit();
  };
  let id = 0;
  const send = (look: number, morphs?: ("blink" | "talk")[]) => {
    ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "ui/beat",
      params: {
        messages: [{ jsonrpc: "2.0", id: `write-${++id}`, method: "ui/write-image", params: show(look, morphs) }],
        source: { uri: "file:///main.sd", range: { start: { line: look, character: 0 }, end: { line: look, character: 1 } } },
      },
    } as never);
  };
  const beat = async (look: number, morphs?: ("blink" | "talk")[]) => {
    const applied = work.applied;
    send(look, morphs);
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
  return { restart, work, send, beat, pass, order, shown };
}

describe("showing a beat in the stopped preview costs the page only the work that beat adds (#3489)", () => {
  test("looks shown before are shown again without drawing a file, a pose or a shadow outline again, and each beat is rehearsed once", async () => {
    const t = await setup();
    const first = await t.pass();
    expect(first).toMatchObject({ rest: LOOKS, outline: LOOKS, rehearsed: LOOKS, replicated: LOOKS, applied: LOOKS });
    expect(first.pose).toBeGreaterThanOrEqual(LOOKS);
    expect(t.shown()).toBe(1);
    expect(await t.pass()).toMatchObject({ rest: 0, pose: 0, outline: 0, rehearsed: LOOKS, replicated: LOOKS, applied: LOOKS });
  });

  test("the areas of a beat's prepared pictures are measured before its first write", async () => {
    const t = await setup();
    await t.beat(0);
    t.order.length = 0;
    await t.beat(1);
    expect(t.order.filter((step) => step === "measure").length).toBeGreaterThan(0);
    expect(t.order.lastIndexOf("measure")).toBeLessThan(t.order.indexOf("write"));
  });

  test("a pose still to be drawn waits for a task of its own when the poses before it were at hand", async () => {
    const opening: boolean[] = [];
    let sameTask = false;
    const t = await setup({
      pack: ({ pose }) => (pose === undefined || pose === 1 ? new Blob(["drawing"]) : undefined),
      onOpen: () => {
        sameTask = true;
        setTimeout(() => (sameTask = false), 0);
      },
      onPose: () => void opening.push(sameTask),
    });
    await t.beat(0, ["blink", "talk"]);
    expect(t.work.pose).toBeGreaterThan(2);
    await t.beat(1);
    await until(() => t.work.packed > 3, "the first look's drawings to be packed");
    await new Promise((resolve) => setTimeout(resolve, 50));
    opening.length = 0;
    await t.beat(0, ["blink", "talk"]);
    expect(opening.length).toBeGreaterThan(0);
    expect(opening).not.toContain(true);
  });

  test("looks drawn for one interface are shown by the next one on the same overlay without being drawn again, a beat called off while drawing among them", async () => {
    let land: (() => void) | undefined;
    const t = await setup({ onRaster: (look) => (look === 1 ? new Promise<void>((resolve) => (land = resolve)) : undefined) });
    await t.beat(0);
    await t.beat(2);
    t.send(1);
    await until(() => !!land, "the second look's drawing to start");
    await t.restart();
    land!();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const drawn = t.work.rest;
    await t.beat(1);
    await t.beat(0);
    expect(t.work.rest).toBe(drawn);
  });
});
