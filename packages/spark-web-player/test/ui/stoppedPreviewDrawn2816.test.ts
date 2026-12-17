import { afterEach, describe, expect, test, vi } from "vitest";
import { createMorphHost } from "@impower/sparkdown/src/morph/hosts";
import { serializeMorphRecipe } from "@impower/sparkdown/src/morph/recipe";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import type { MorphRecipe, MorphTiming } from "@impower/sparkdown/src/morph/types";
import { blink, talk, talkingPortrait } from "@impower/sparkdown/test/morph/fixtures";
import type { MorphLayerPlay, WriteImageParams } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { pictureViewOf } from "../../../spark-dom/src/utils/placePicture";
import UIManager from "../../src/app/managers/UIManager";
import { AssetCache, type LayerFile } from "../../src/app/assets/AssetCache";
import { MorphPlayback, type PictureBitmap, type PictureCanvasContext } from "../../src/app/morph/MorphPlayback";
import { createDOMHarness, flushMicrotasks, untilShown } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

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
const FILE = "/src/nova.svg";
const ART = talkingPortrait();
const NATURAL = { width: 160, height: 120 };

interface Drawn {
  src: string;
  text?: string;
}

const vector = (src: string): PictureBitmap => ({ image: { src } as never, ...NATURAL, vector: { text: ART, viewBox: true, src } as never });

const speech = (): MorphTiming =>
  ({ trigger: "speech", duration: 0.4, delay: 0, easing: "linear", iterations: 1, direction: "normal" }) as MorphTiming;

const play = (key: string): MorphLayerPlay => ({
  layer: 0,
  ref: { morphs: ["talk"], key, image: "nova", selection: "{}", groups: ["mouth", "eyes"] },
  morph: "talk",
  owner: "nova",
  timing: speech(),
  definition: "d",
});

const SHOW = { $type: "animation", $name: "show", keyframes: [], timing: { delay: 0, duration: 0 } };

const show = (key: string, epoch: number, duration: string | number = 0): WriteImageParams => ({
  target: "portrait",
  instant: false,
  instructions: [
    {
      control: "show",
      content: {
        background: `url("${FILE}")`,
        imageNames: "nova",
        srcs: [FILE],
        pictures: [{ layer: 0, span: 1, name: "nova", vector: true, files: [{ src: FILE, name: "nova.svg" }] }],
        morph: { plays: [play(key)], epoch },
        enterAnimations: [{ ...SHOW, timing: { delay: 0, duration } } as never],
        previousHideAnimations: [{ ...SHOW, $name: "hide", timing: { delay: 0, duration } } as never],
      },
    },
  ],
});

let cleanup: (() => void) | undefined;

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 2000; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const CUT = { talk: talk({ blend: "cut", clips: [] }), blink: blink({ blend: "cut", clips: [] }) };

async function setup(options: { load?: (src: string) => Promise<PictureBitmap> } = {}) {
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
  const width = Object.getOwnPropertyDescriptor(proto, "offsetWidth");
  const height = Object.getOwnPropertyDescriptor(proto, "offsetHeight");
  const rect = Object.getOwnPropertyDescriptor(proto, "getBoundingClientRect");
  const laidOut = (el: HTMLElement) => el.classList.contains("instance");
  Object.defineProperty(proto, "offsetWidth", { configurable: true, get: function (this: HTMLElement) { return laidOut(this) ? BOX.width : 0; } });
  Object.defineProperty(proto, "offsetHeight", { configurable: true, get: function (this: HTMLElement) { return laidOut(this) ? BOX.height : 0; } });
  Object.defineProperty(proto, "getBoundingClientRect", {
    configurable: true,
    value(this: HTMLElement) {
      const zoom = laidOut(this) ? pictureViewOf(this).zoom : 0;
      const across = BOX.width * zoom;
      const down = BOX.height * zoom;
      return { x: 0, y: 0, left: 0, top: 0, right: across, bottom: down, width: across, height: down, toJSON() {} };
    },
  });
  const events: string[] = [];
  const paints: { canvas: HTMLCanvasElement; draws: Drawn[] }[] = [];
  const rasterized: string[] = [];
  const playback = MorphPlayback.for(h.overlay);
  playback.configure({
    requestFrame: (callback) => win.setTimeout(() => callback(win.performance.now()), 16) as unknown as number,
    cancelFrame: (handle) => win.clearTimeout(handle),
    host: createMorphHost({
      service: new MorphBakeService(),
      channel: () => ({ recipes: Object.fromEntries(Object.entries(CUT as Record<string, MorphRecipe>).map(([name, recipe]) => [name, serializeMorphRecipe(recipe)])), variants: {} }),
      readSource: async () => ({ text: ART }),
    }),
    pictureCanvas: (canvas) => {
      const context: PictureCanvasContext = {
        globalAlpha: 1,
        imageSmoothingEnabled: true,
        setTransform: () => {},
        clearRect: () => {
          paints.push({ canvas, draws: [] });
        },
        drawImage(image) {
          paints.at(-1)?.draws.push(image as unknown as Drawn);
        },
      };
      return context;
    },
    loadPicture: options.load ?? (async (src) => vector(src)),
    rasterizeSvgLayer: (source, _natural, w, hgt) => {
      const src = (source as unknown as { src?: string }).src;
      rasterized.push(src ? `rest ${w}x${hgt}` : `pose ${w}x${hgt}`);
      events.push(src ? "rest" : "pose");
      return Promise.resolve({ image: (src ? { src } : { src: `pose ${rasterized.length}`, text: source.text }) as never, release: vi.fn() });
    },
  });
  playback.placeholders = true;
  const reports = vi.fn();
  playback.reportStill = reports;
  const app = (h.ui as unknown as { app: { previewing?: boolean } }).app;
  app.previewing = true;
  playback.setEnabled(false);
  let ui: UIManager = h.ui;
  const watch = (manager: UIManager) => {
    const target = manager as unknown as { applyBeat: (...args: unknown[]) => void };
    const apply = target.applyBeat.bind(manager);
    target.applyBeat = (...args: unknown[]) => {
      events.push("applied");
      apply(...args);
    };
  };
  watch(ui);
  let id = 0;
  const request = (method: string, params: unknown) => ({ jsonrpc: "2.0", id: `${method}-${++id}`, method, params });
  const beat = (writes: (WriteImageParams | { method: string; params: unknown })[], line = 20) => {
    ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "ui/beat",
      params: {
        messages: writes.map((entry) => ("method" in entry ? request(entry.method, entry.params) : request("ui/write-image", entry))),
        source: { uri: "file:///main.sd", range: { start: { line, character: 0 }, end: { line, character: 1 } } },
      },
    } as never);
  };
  const contentOf = (name: "image" | "mask") => h.overlay.querySelector(`.portrait > .${name}`) as HTMLElement;
  const pictureOf = (name: "image" | "mask") =>
    Array.from(contentOf(name).children).find((el) => (el as { __sdMorph?: unknown }).__sdMorph) as (HTMLElement & { __sdMorph?: any }) | undefined;
  const clear: WriteImageParams = { target: "portrait", instant: false, instructions: [] };
  const fresh = async () => {
    ui.onDispose();
    ui = new UIManager(app as never);
    watch(ui);
    await ui.onInit();
  };
  const switchGame = async (epoch: number, restored: "cleared" | "shown") => {
    await fresh();
    for (const name of ["image", "mask"] as const) {
      const parent = (contentOf(name) as { __sdId?: string }).__sdId!;
      await ui.onReceiveRequest(request("ui/create", { parent, element: `${parent}-instance-0`, type: "span", name: "instance" }) as never);
    }
    await ui.onReceiveRequest(request("ui/write-image", restored === "cleared" ? clear : show("nova-run", epoch)) as never);
    beat(restored === "cleared" ? [show("nova-run", epoch)] : [clear, show("nova-run", epoch)], 30);
    await untilShown(h.overlay);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await flushMicrotasks(10);
  };
  cleanup = () => {
    ui.onDispose();
    if (width) Object.defineProperty(proto, "offsetWidth", width);
    else delete (proto as unknown as Record<string, unknown>)["offsetWidth"];
    if (height) Object.defineProperty(proto, "offsetHeight", height);
    else delete (proto as unknown as Record<string, unknown>)["offsetHeight"];
    if (rect) Object.defineProperty(proto, "getBoundingClientRect", rect);
  };
  return { h, app: app as { previewing?: boolean; assetCache?: unknown; assets?: unknown }, ui: () => ui, events, paints, rasterized, reports, beat, playback, pictureOf, switchGame, fresh };
}

describe("the stopped preview shows a drawn picture from the same drawing as play (#2816)", () => {
  test("a drawn portrait written while the preview is stopped is shown from its rest-pose canvas, with no inline SVG and no CSS background of its files", async () => {
    const t = await setup();
    t.beat([show("nova-run", 0)]);
    await until(() => t.events.includes("applied"), "the beat");
    await flushMicrotasks(10);
    expect(t.playback.animating).toBe(false);
    expect(t.events.indexOf("rest")).toBeLessThan(t.events.indexOf("applied"));
    const span = t.pictureOf("image")!;
    const root = span.querySelector(":scope > .morph")!.shadowRoot!;
    expect(root.querySelectorAll("canvas")).toHaveLength(1);
    expect(root.querySelector("svg")).toBeNull();
    expect(span.style.getPropertyValue("background-image")).not.toContain(FILE);
    const canvas = root.querySelector("canvas");
    expect(t.paints.some((paint) => paint.canvas === canvas && paint.draws.some((drawn) => drawn.src === FILE))).toBe(true);
    expect(t.reports).not.toHaveBeenCalled();
  });

  test("starting and stopping play with the same picture on screen keeps its canvas and paints it no further time", async () => {
    const t = await setup();
    t.beat([show("nova-run", 0)]);
    await until(() => t.events.includes("applied"), "the beat");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const picture = t.pictureOf("image")!;
    const shadow = t.pictureOf("mask")!;
    const canvas = picture.querySelector(":scope > .morph")!.shadowRoot!.querySelector("canvas");
    expect(canvas).not.toBeNull();
    const painted = t.paints.length;
    const drawn = t.rasterized.length;

    t.playback.setPlaying(true);
    await t.switchGame(1, "cleared");
    expect(t.pictureOf("image")).toBe(picture);
    expect(t.pictureOf("mask")).toBe(shadow);
    expect(picture.querySelector(":scope > .morph")!.shadowRoot!.querySelector("canvas")).toBe(canvas);
    expect(t.rasterized.length).toBe(drawn);
    expect(t.paints.length).toBe(painted);

    t.playback.setPlaying(false);
    await t.switchGame(2, "shown");
    expect(t.pictureOf("image")).toBe(picture);
    expect(t.pictureOf("mask")).toBe(shadow);
    expect(picture.querySelector(":scope > .morph")!.shadowRoot!.querySelector("canvas")).toBe(canvas);
    expect(t.rasterized.length).toBe(drawn);
    expect(t.paints.length).toBe(painted);
    expect(t.reports).not.toHaveBeenCalled();
  });

  test("a new game's clear before its first beat keeps the picture on screen until that beat, which takes it away when it does not show it", async () => {
    const t = await setup();
    t.beat([show("nova-run", 0)]);
    await until(() => t.events.includes("applied"), "the beat");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const picture = t.pictureOf("image")!;
    await t.fresh();
    await t.ui().onReceiveRequest({ jsonrpc: "2.0", id: "clear-1", method: "ui/write-image", params: { target: "portrait", instant: false, instructions: [] } } as never);
    expect(t.pictureOf("image")).toBe(picture);
    expect(picture.isConnected).toBe(true);
    t.beat([], 40);
    await until(() => t.events.filter((event) => event === "applied").length === 2, "the next beat");
    await flushMicrotasks(10);
    expect(picture.isConnected).toBe(false);
    expect(t.pictureOf("image")).toBeUndefined();
    expect(t.pictureOf("mask")).toBeUndefined();
  });

  test("a new game replaced before its first beat leaves the inherited picture for the next game to keep", async () => {
    const t = await setup();
    t.beat([show("nova-run", 0)]);
    await until(() => t.events.includes("applied"), "the beat");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const picture = t.pictureOf("image")!;
    const canvas = picture.querySelector(":scope > .morph")!.shadowRoot!.querySelector("canvas");
    const painted = t.paints.length;
    await t.fresh();
    await t.ui().onReceiveRequest({ jsonrpc: "2.0", id: "clear-5", method: "ui/write-image", params: { target: "portrait", instant: false, instructions: [] } } as never);
    expect(picture.isConnected).toBe(true);
    await t.switchGame(2, "cleared");
    expect(t.pictureOf("image")).toBe(picture);
    expect(picture.querySelector(":scope > .morph")!.shadowRoot!.querySelector("canvas")).toBe(canvas);
    expect(t.paints.length).toBe(painted);
  });

  test("a show of the same picture whose instant entrance ends in a different state replaces it", async () => {
    const t = await setup();
    const faded = (key: string, opacity: string): WriteImageParams => {
      const write = show(key, 0);
      const content = write.instructions[0]!.content!;
      content.enterAnimations = [{ ...(content.enterAnimations![0] as object), keyframes: [{ opacity }], timing: { delay: 0, duration: 0, fill: "forwards" } } as never];
      return write;
    };
    t.beat([faded("nova-run", "0.2")]);
    await until(() => t.events.includes("applied"), "the beat");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const picture = t.pictureOf("image")!;
    t.beat([faded("nova-run", "1")], 31);
    await until(() => t.events.filter((event) => event === "applied").length === 2, "the second beat");
    await untilShown(t.h.overlay);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(t.pictureOf("image")).toBeDefined();
    expect(t.pictureOf("image")).not.toBe(picture);
  });

  test("a kept picture written with a new morph epoch restarts its morph from the start", async () => {
    const t = await setup();
    t.beat([show("nova-run", 0)]);
    await until(() => t.events.includes("applied"), "the beat");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const picture = t.pictureOf("image")!;
    const layer = picture.__sdMorph;
    expect(layer.occurrenceKeys.every((key: string) => key.endsWith("|0"))).toBe(true);
    const before = layer.occurrenceKeys.length;
    t.playback.advance(0.2);
    t.beat([{ target: "portrait", instant: false, instructions: [] }, show("nova-run", 1)], 31);
    await until(() => t.events.filter((event) => event === "applied").length === 2, "the second beat");
    await flushMicrotasks(10);
    expect(t.pictureOf("image")).toBe(picture);
    expect(picture.__sdMorph).toBe(layer);
    expect(layer.occurrenceKeys).toHaveLength(before);
    expect(layer.occurrenceKeys.every((key: string) => key.endsWith("|1"))).toBe(true);
    const occurrences = (t.playback as unknown as { occurrences: Map<string, { start: number }> }).occurrences;
    expect(layer.occurrenceKeys.every((key: string) => occurrences.get(key)!.start === t.playback.now)).toBe(true);
  });

  test("a new game that writes the shown picture unchanged owns it, so its own later clear takes it away at once", async () => {
    const t = await setup();
    t.beat([show("nova-run", 0)]);
    await until(() => t.events.includes("applied"), "the beat");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const picture = t.pictureOf("image")!;
    await t.fresh();
    await t.ui().onReceiveRequest({ jsonrpc: "2.0", id: "same-1", method: "ui/write-image", params: show("nova-run", 0) } as never);
    expect(t.pictureOf("image")).toBe(picture);
    await t.ui().onReceiveRequest({ jsonrpc: "2.0", id: "clear-4", method: "ui/write-image", params: { target: "portrait", instant: false, instructions: [] } } as never);
    expect(picture.isConnected).toBe(false);
    expect(t.pictureOf("image")).toBeUndefined();
  });

  test("a new game's held clear takes the picture away when no beat follows within the drawing timeouts", async () => {
    const t = await setup();
    t.beat([show("nova-run", 0)]);
    await until(() => t.events.includes("applied"), "the beat");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const picture = t.pictureOf("image")!;
    await t.fresh();
    t.ui().onReceiveNotification({
      jsonrpc: "2.0",
      method: "assets/configure",
      params: { predictBytes: 0, loadBytes: 0, trimLayers: true, beatTimeout: 0.05 },
    } as never);
    await t.ui().onReceiveRequest({ jsonrpc: "2.0", id: "clear-3", method: "ui/write-image", params: { target: "portrait", instant: false, instructions: [] } } as never);
    expect(picture.isConnected).toBe(true);
    await until(() => !picture.isConnected, "the held clear to settle");
    expect(t.pictureOf("image")).toBeUndefined();
    expect(t.pictureOf("mask")).toBeUndefined();
  });

  test("with a drawing timeout turned off, a new game's held clear waits for its first beat however long it takes", async () => {
    const t = await setup();
    t.beat([show("nova-run", 0)]);
    await until(() => t.events.includes("applied"), "the beat");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const picture = t.pictureOf("image")!;
    const canvas = picture.querySelector(":scope > .morph")!.shadowRoot!.querySelector("canvas");
    await t.fresh();
    t.ui().onReceiveNotification({
      jsonrpc: "2.0",
      method: "assets/configure",
      params: { predictBytes: 0, loadBytes: 0, trimLayers: true, beatTimeout: 0 },
    } as never);
    await t.ui().onReceiveRequest({ jsonrpc: "2.0", id: "clear-6", method: "ui/write-image", params: { target: "portrait", instant: false, instructions: [] } } as never);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(picture.isConnected).toBe(true);
    t.beat([show("nova-run", 1)], 32);
    await until(() => t.events.filter((event) => event === "applied").length === 2, "the first beat");
    await flushMicrotasks(10);
    expect(t.pictureOf("image")).toBe(picture);
    expect(picture.querySelector(":scope > .morph")!.shadowRoot!.querySelector("canvas")).toBe(canvas);
  });

  test("a new game's held clear stays until its first beat applies, even when that beat arrives and is still drawing at the fallback time", async () => {
    const OTHER = "/src/other.svg";
    const t = await setup({ load: (src) => (src === OTHER ? new Promise<PictureBitmap>(() => {}) : Promise.resolve(vector(src))) });
    t.beat([show("nova-run", 0)]);
    await until(() => t.events.includes("applied"), "the beat");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const picture = t.pictureOf("image")!;
    await t.fresh();
    t.ui().onReceiveNotification({
      jsonrpc: "2.0",
      method: "assets/configure",
      params: { predictBytes: 0, loadBytes: 0, trimLayers: true, beatTimeout: 0.4 },
    } as never);
    await t.ui().onReceiveRequest({ jsonrpc: "2.0", id: "clear-7", method: "ui/write-image", params: { target: "portrait", instant: false, instructions: [] } } as never);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const other = show("other-run", 1);
    const content = other.instructions[0]!.content!;
    content.background = `url("${OTHER}")`;
    content.imageNames = "other";
    content.srcs = [OTHER];
    content.pictures = [{ layer: 0, span: 1, name: "other", vector: true, files: [{ src: OTHER, name: "other.svg" }] }];
    content.morph = undefined;
    t.beat([other], 33);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(t.events.filter((event) => event === "applied")).toHaveLength(1);
    expect(picture.isConnected).toBe(true);
    await until(() => t.events.filter((event) => event === "applied").length === 2, "the first beat after its drawing wait");
    await flushMicrotasks(10);
    expect(picture.isConnected).toBe(false);
  });

  test("a clear whose exit the game awaits, sent after a new game's held clear, takes the held picture away at once", async () => {
    const t = await setup();
    t.beat([show("nova-run", 0)]);
    await until(() => t.events.includes("applied"), "the beat");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const picture = t.pictureOf("image")!;
    await t.fresh();
    await t.ui().onReceiveRequest({ jsonrpc: "2.0", id: "clear-8", method: "ui/write-image", params: { target: "portrait", instant: false, instructions: [] } } as never);
    expect(picture.isConnected).toBe(true);
    await t.ui().onReceiveRequest({
      jsonrpc: "2.0",
      id: "clear-9",
      method: "ui/write-image",
      params: { target: "portrait", instant: false, instructions: [], reportsExit: true },
    } as never);
    expect(picture.isConnected).toBe(false);
    expect(t.pictureOf("image")).toBeUndefined();
    expect(t.pictureOf("mask")).toBeUndefined();
  });

  test("a clear outside a beat once the game has applied a beat takes the picture away at once", async () => {
    const t = await setup();
    t.beat([show("nova-run", 0)]);
    await until(() => t.events.includes("applied"), "the beat");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const picture = t.pictureOf("image")!;
    await t.ui().onReceiveRequest({ jsonrpc: "2.0", id: "clear-2", method: "ui/write-image", params: { target: "portrait", instant: false, instructions: [] } } as never);
    await flushMicrotasks(10);
    expect(picture.isConnected).toBe(false);
    expect(t.pictureOf("image")).toBeUndefined();
    expect(t.pictureOf("mask")).toBeUndefined();
  });

  test("a new game's clear before its first beat whose exit the game waits for takes the picture away at once", async () => {
    const t = await setup();
    t.beat([show("nova-run", 0)]);
    await until(() => t.events.includes("applied"), "the beat");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const picture = t.pictureOf("image")!;
    await t.fresh();
    await t.ui().onReceiveRequest({
      jsonrpc: "2.0",
      id: "clear-exit-1",
      method: "ui/write-image",
      params: { target: "portrait", instant: false, instructions: [], reportsExit: true },
    } as never);
    expect(picture.isConnected).toBe(false);
    expect(t.pictureOf("image")).toBeUndefined();
  });

  test("a beat that creates an element, clears it and shows a picture in it applies with the picture shown", async () => {
    const t = await setup();
    const stage = (t.h.overlay.querySelector(".stage") as { __sdId?: string }).__sdId!;
    const made = { ...show("nova-made", 0), target: "extra", elements: ["e-made"] };
    t.beat([
      { method: "ui/create", params: { parent: stage, element: "e-made", type: "div", name: "extra" } },
      { method: "ui/create", params: { parent: "e-made", element: "e-made-image", type: "div", name: "image" } },
      { ...made, instructions: [] },
      made,
    ]);
    await until(() => t.events.includes("applied"), "the beat");
    await untilShown(t.h.overlay);
    const content = t.h.overlay.querySelector(".extra > .image")!;
    expect(Array.from(content.children).some((el) => (el as { __sdMorph?: unknown }).__sdMorph)).toBe(true);
  });

  test("a show of the same picture that plays an enter animation replaces it as before", async () => {
    const t = await setup();
    t.beat([show("nova-run", 0)]);
    await until(() => t.events.includes("applied"), "the beat");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const picture = t.pictureOf("image")!;
    t.beat([show("nova-run", 0, "0.2s")], 31);
    await untilShown(t.h.overlay);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.pictureOf("image")).toBeDefined();
    expect(t.pictureOf("image")).not.toBe(picture);
  });

  test("a beat does not wait for a picture the cache has given up on, and the picture shows with the next beat after it arrives", async () => {
    let stuck = true;
    const loads: string[] = [];
    const t = await setup({
      load: (src) => {
        loads.push(src);
        return stuck ? new Promise<PictureBitmap>(() => {}) : Promise.resolve(vector(src));
      },
    });
    t.app.assetCache = { hasGivenUp: (src: string) => src === FILE && stuck, picture: () => undefined, keepWhole: () => {}, predictionRoom: Infinity };
    const applied = () => t.events.filter((event) => event === "applied").length;
    const root = () => t.pictureOf("image")?.querySelector(":scope > .morph")?.shadowRoot;
    for (let update = 1; update < 4; update++) {
      t.beat([show("nova-stuck", update)], 20 + update);
      await flushMicrotasks(20);
      expect(applied()).toBe(update);
      expect(root()?.querySelector("canvas")).toBeNull();
    }
    expect(loads).toEqual([]);

    stuck = false;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(root()?.querySelector("canvas")).toBeNull();
    t.beat([show("nova-stuck", 4)], 24);
    await until(() => applied() === 4, "the next beat");
    expect(root()?.querySelector("canvas")).not.toBeNull();
    expect(root()?.querySelector("[data-undrawn]")).toBeNull();
  });

  test.each([
    ["writes the picture unchanged", () => [show("nova-stuck", 1)]],
    ["does not write the picture", () => []],
  ])("a left-out picture shows with the next beat after its file arrives when that beat %s", async (_, writes) => {
    let stuck = true;
    let finish = () => {};
    const t = await setup({
      load: (src) => new Promise((resolve) => (finish = () => resolve(vector(src)))),
    });
    t.app.assetCache = { hasGivenUp: (src: string) => src === FILE && stuck, picture: () => undefined, keepWhole: () => {}, predictionRoom: Infinity };
    const applied = () => t.events.filter((event) => event === "applied").length;
    const roots = () => Array.from(t.pictureOf("image")?.querySelectorAll(":scope > .morph") ?? []).map((el) => el.shadowRoot!);
    const placeholder = () => roots().some((root) => root.querySelector("[data-undrawn]"));
    t.beat([show("nova-stuck", 1)], 21);
    await flushMicrotasks(20);
    expect(applied()).toBe(1);
    expect(placeholder()).toBe(true);

    await t.fresh();
    stuck = false;
    t.beat(writes(), 22);
    await flushMicrotasks(20);
    expect(applied()).toBe(1);
    expect(placeholder()).toBe(true);
    finish();
    await until(() => applied() === 2, "the next beat");
    await flushMicrotasks(20);
    expect(placeholder()).toBe(false);
    expect(roots()).toHaveLength(1);
    expect(roots()[0]!.querySelector("canvas")).not.toBeNull();

    const layer = t.pictureOf("image")!.__sdMorph;
    expect(layer.drawn).toBe(true);
    t.beat(writes(), 23);
    await until(() => applied() === 3, "a later beat");
    expect(t.pictureOf("image")!.__sdMorph === layer).toBe(true);
  });

  test("a file loaded as a plain image, whose second read for a layered picture never answers, is not waited for again and shows with the next beat once it arrives", async () => {
    const loads: string[] = [];
    const t = await setup({
      load: (src) => {
        loads.push(src);
        return new Promise<PictureBitmap>(() => {});
      },
    });
    let answer = (_: LayerFile) => {};
    const cache = new AssetCache({
      createImage: () => {
        const img = {
          ...{ naturalWidth: NATURAL.width, naturalHeight: NATURAL.height },
          onload: null as ((ev: unknown) => void) | null,
          onerror: null,
          set src(_: string) {
            queueMicrotask(() => img.onload?.({}));
          },
        };
        return img as never;
      },
      inspectImage: () => new Promise((resolve) => (answer = resolve)),
    });
    t.app.assetCache = cache;
    const layered = { kind: "image" as const, src: FILE, layer: true as const };
    await cache.request([{ kind: "image", src: FILE }], 0, "line:1");
    const gate = cache.request([layered], 0, "preview:1");
    cache.giveUp("preview:1");
    const applied = () => t.events.filter((event) => event === "applied").length;
    const root = () => t.pictureOf("image")?.querySelector(":scope > .morph")?.shadowRoot;
    for (let update = 1; update < 4; update++) {
      await cache.request([layered], 0, `preview:${update + 1}`);
      t.beat([show("nova-stuck", 1)], 20 + update);
      const asked = performance.now();
      await until(() => applied() === update, `beat ${update}`);
      expect(performance.now() - asked).toBeLessThan(4000);
      expect(root()?.querySelector("[data-undrawn]")).not.toBeNull();
    }
    expect(loads).toEqual([]);

    answer({ ...vector(FILE), image: undefined } as never);
    await gate;
    t.beat([show("nova-stuck", 1)], 24);
    await until(() => applied() === 4, "the beat after the second read answers");
    expect(root()?.querySelector("[data-undrawn]")).toBeNull();
    expect(root()?.querySelector("canvas")).not.toBeNull();
    cache.dispose();
  });

  test("in the stopped preview a picture not drawn within `beat_timeout` shows the placeholder, and its drawing replaces it when it lands", async () => {
    let finish: (() => void) | undefined;
    const t = await setup({ load: (src) => new Promise((resolve) => (finish = () => resolve(vector(src)))) });
    t.ui().onReceiveNotification({
      jsonrpc: "2.0",
      method: "assets/configure",
      params: { predictBytes: 0, loadBytes: 0, trimLayers: true, beatTimeout: 0.05 },
    } as never);
    t.beat([show("nova-late", 0)]);
    await until(() => t.events.includes("applied"), "the beat after `beat_timeout`");
    const root = () => t.pictureOf("image")?.querySelector(":scope > .morph")?.shadowRoot;
    expect(root()?.querySelector("[data-undrawn]")?.getAttribute("data-undrawn")).toBe("late");
    expect(t.reports).toHaveBeenCalledWith({ image: "nova", file: "nova.svg", reason: "late", placeholder: true });
    finish!();
    await until(() => !!root()?.querySelector("canvas") && !root()?.querySelector("[data-undrawn]"), "the drawing");
    expect(root()!.querySelector("svg")).toBeNull();
    expect(t.reports).toHaveBeenCalledTimes(1);
  });
});

describe("a picture whose file arrives after its line stopped waiting for it shows the line again (#3542)", () => {
  const SECOND = "/src/twin.svg";

  const showFiles = (key: string, epoch: number, files: string[]): WriteImageParams => {
    const params = show(key, epoch);
    params.instructions[0]!.content = {
      ...params.instructions[0]!.content!,
      background: files.map((src) => `url("${src}")`).join(", "),
      srcs: files,
      pictures: [{ layer: 0, span: files.length, name: "nova", vector: true, files: files.map((src) => ({ src, name: src.split("/").pop()! })) }],
    } as never;
    return params;
  };

  const words = (text: string) => ({
    method: "ui/write-text",
    params: { target: "dialogue", instant: false, instructions: [...text].map((letter) => ({ text: letter })) },
  });

  function lateFiles(files: string[], failed: string[] = []) {
    const loading = new Set(files);
    const listeners = new Set<(src: string) => void>();
    const cache = {
      hasGivenUp: (src: string) => loading.has(src) || failed.includes(src),
      stateOf: (src: string) => (failed.includes(src) ? "failed" : loading.has(src) ? "loading" : "resident"),
      onSettle: (listener: (src: string) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      picture: () => undefined,
      keepWhole: () => {},
      predictionRoom: Infinity,
    };
    const arrive = (src: string) => {
      loading.delete(src);
      for (const listener of [...listeners]) listener(src);
    };
    const fail = (src: string) => {
      loading.delete(src);
      failed.push(src);
      for (const listener of [...listeners]) listener(src);
    };
    const retry = (src: string) => {
      failed.splice(failed.indexOf(src), 1);
      loading.add(src);
    };
    return { cache, arrive, fail, retry, listening: () => listeners.size };
  }

  async function lateSetup(previewing: boolean, files: string[] = [FILE], failed: string[] = [], options: Parameters<typeof setup>[0] = {}) {
    const t = await setup(options);
    t.app.previewing = previewing;
    t.playback.setEnabled(!previewing);
    const late = lateFiles(files, failed);
    t.app.assetCache = late.cache;
    const applied = () => t.events.filter((event) => event === "applied").length;
    const spans = () => Array.from(t.h.overlay.querySelector(".portrait > .image")?.children ?? []).filter((el) => (el as { __sdMorph?: unknown }).__sdMorph);
    const root = () => t.pictureOf("image")?.querySelector(":scope > .morph")?.shadowRoot;
    const state = () => {
      const shown = spans();
      const placeholder = root()?.querySelector("[data-undrawn]")?.getAttribute("data-undrawn") ?? "";
      return `${shown.length} ${placeholder || (root()?.querySelector("canvas") ? "canvas" : "none")}`;
    };
    const samples: string[] = [];
    const sampler = setInterval(() => samples.push(state()), 1);
    const stop = cleanup;
    cleanup = () => {
      clearInterval(sampler);
      stop?.();
    };
    return { ...t, ...late, applied, spans, root, state, samples };
  }

  const watchSwaps = (t: { pictureOf: (name: "image") => Element | undefined }, from: Element | undefined) => {
    const replaced = new Set<Element>();
    const watcher = setInterval(() => {
      const shown = t.pictureOf("image");
      if (shown && shown !== from) replaced.add(shown);
    }, 1);
    return { replaced, stop: () => clearInterval(watcher) };
  };

  test.each([
    ["the stopped preview", true],
    ["play", false],
  ])("in %s, the file arriving while its line is still shown shows the line again whole in one step, without a new beat or retyping", async (_, previewing) => {
    const t = await lateSetup(previewing);
    t.beat([show("nova-stuck", 1), words("Hi.")], 21);
    await until(() => t.applied() === 1 && t.state() === "1 loading", "the line with the placeholder");
    const text = t.h.overlay.querySelector(".dialogue > .text")!;
    const letters = Array.from(text.querySelectorAll("*"));
    const written = text.innerHTML;
    const placeheld = t.pictureOf("image");

    t.samples.length = 0;
    t.arrive(FILE);
    await until(() => t.state() === "1 canvas", "the line shown again with its picture");
    await flushMicrotasks(20);

    expect(t.pictureOf("image")).not.toBe(placeheld);
    expect(t.samples.every((sample) => sample === "1 loading" || sample === "1 canvas")).toBe(true);
    expect(t.samples.indexOf("1 canvas")).toBeGreaterThanOrEqual(0);
    expect(t.samples.slice(t.samples.indexOf("1 canvas")).every((sample) => sample === "1 canvas")).toBe(true);
    expect(t.applied()).toBe(1);
    expect(text.innerHTML).toBe(written);
    expect(Array.from(text.querySelectorAll("*")).every((el, i) => el === letters[i])).toBe(true);
  });

  test("when the author has moved to a line without the picture before the file arrives, nothing is shown again", async () => {
    const t = await lateSetup(true);
    t.beat([show("nova-stuck", 1)], 21);
    await until(() => t.state() === "1 loading", "the line with the placeholder");
    t.beat([{ target: "portrait", instant: false, instructions: [] }, words("Elsewhere.")], 40);
    await until(() => t.applied() === 2 && t.spans().length === 0, "the other line");
    const after = t.h.overlay.innerHTML;

    t.arrive(FILE);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await flushMicrotasks(20);
    expect(t.spans()).toHaveLength(0);
    expect(t.applied()).toBe(2);
    expect(t.h.overlay.innerHTML).toBe(after);
  });

  test("several files of one shown picture arriving one after another show the line again once, when the last of them arrives", async () => {
    const t = await lateSetup(true, [FILE, SECOND]);
    t.beat([showFiles("nova-stuck", 1, [FILE, SECOND])], 21);
    await until(() => t.state() === "1 loading", "the line with the placeholder");
    const placeheld = t.pictureOf("image");

    t.arrive(FILE);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await flushMicrotasks(20);
    expect(t.pictureOf("image")).toBe(placeheld);
    expect(t.state()).toBe("1 loading");

    const swaps = watchSwaps(t, placeheld);
    t.arrive(SECOND);
    await until(() => t.state() === "1 canvas", "the line shown again with its picture");
    await new Promise((resolve) => setTimeout(resolve, 100));
    swaps.stop();
    expect(swaps.replaced.size).toBe(1);
    expect(t.applied()).toBe(1);
  });

  test("several files arriving together show the line again once", async () => {
    const t = await lateSetup(true, [FILE, SECOND]);
    t.beat([showFiles("nova-stuck", 1, [FILE, SECOND])], 21);
    await until(() => t.state() === "1 loading", "the line with the placeholder");
    const swaps = watchSwaps(t, t.pictureOf("image"));
    t.arrive(FILE);
    t.arrive(SECOND);
    await until(() => t.state() === "1 canvas", "the line shown again with its picture");
    await new Promise((resolve) => setTimeout(resolve, 100));
    swaps.stop();
    expect(swaps.replaced.size).toBe(1);
  });

  test("the placeholder of a file still loading says so, and the one of a file that failed says it could not be read", async () => {
    const loading = await lateSetup(true);
    loading.beat([show("nova-stuck", 1)], 21);
    await until(() => loading.state() === "1 loading", "the loading placeholder");
    expect(loading.root()!.querySelector("[data-undrawn]")!.textContent).toContain("Its file is still loading.");
    expect(loading.reports).toHaveBeenCalledWith({ image: "nova", file: "nova.svg", reason: "late", placeholder: true });
    cleanup?.();
    cleanup = undefined;

    const failed = await lateSetup(true, [], [FILE]);
    failed.beat([show("nova-stuck", 1)], 21);
    await until(() => failed.state() === "1 unread", "the unread placeholder");
    expect(failed.root()!.querySelector("[data-undrawn]")!.textContent).toContain("Its file could not be read.");
    expect(failed.reports).toHaveBeenCalledWith({ image: "nova", file: "nova.svg", reason: "unread", placeholder: true });
  });

  test("a layered file whose second read arrives after the line stopped waiting shows the line again once that read answers", async () => {
    const t = await setup({ load: () => new Promise<PictureBitmap>(() => {}) });
    let answer = (_: LayerFile) => {};
    const cache = new AssetCache({
      createImage: () => {
        const img = {
          ...{ naturalWidth: NATURAL.width, naturalHeight: NATURAL.height },
          onload: null as ((ev: unknown) => void) | null,
          onerror: null,
          set src(_: string) {
            queueMicrotask(() => img.onload?.({}));
          },
        };
        return img as never;
      },
      inspectImage: () => new Promise((resolve) => (answer = resolve)),
    });
    t.app.assetCache = cache;
    const layered = { kind: "image" as const, src: FILE, layer: true as const };
    await cache.request([{ kind: "image", src: FILE }], 0, "line:1");
    const gate = cache.request([layered], 0, "preview:1");
    cache.giveUp("preview:1");
    const applied = () => t.events.filter((event) => event === "applied").length;
    const root = () => t.pictureOf("image")?.querySelector(":scope > .morph")?.shadowRoot;
    t.beat([show("nova-stuck", 1)], 21);
    await until(() => applied() === 1, "the line");
    expect(root()?.querySelector("[data-undrawn]")?.getAttribute("data-undrawn")).toBe("loading");

    answer({ ...vector(FILE), image: undefined } as never);
    await gate;
    await until(() => !!root()?.querySelector("canvas") && !root()?.querySelector("[data-undrawn]"), "the line shown again");
    expect(applied()).toBe(1);
    cache.dispose();
  });

  test("a file that fails after the line stopped waiting turns its placeholder from still loading to could not be read", async () => {
    const t = await lateSetup(true);
    t.beat([show("nova-stuck", 1)], 21);
    await until(() => t.state() === "1 loading", "the loading placeholder");
    t.fail(FILE);
    await until(() => t.state() === "1 unread", "the unread placeholder");
    expect(t.applied()).toBe(1);
  });

  test("when one file of a shown picture arrives and the other then fails, the line is shown again once, after the failure", async () => {
    const t = await lateSetup(true, [FILE, SECOND]);
    t.beat([showFiles("nova-stuck", 1, [FILE, SECOND])], 21);
    await until(() => t.state() === "1 loading", "the line with the placeholder");
    const placeheld = t.pictureOf("image");
    const swaps = watchSwaps(t, placeheld);
    t.arrive(FILE);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(t.pictureOf("image")).toBe(placeheld);
    t.fail(SECOND);
    await until(() => t.state() === "1 unread", "the line shown again");
    await new Promise((resolve) => setTimeout(resolve, 100));
    swaps.stop();
    expect(swaps.replaced.size).toBe(1);
    expect(t.applied()).toBe(1);
  });

  test("a file arriving while a beat is still in progress is shown once the beat pipeline goes idle", async () => {
    const t = await lateSetup(true);
    t.beat([show("nova-stuck", 1)], 21);
    await until(() => t.state() === "1 loading", "the line with the placeholder");
    const ui = t.ui() as unknown as { busy: () => boolean; drainWaiting: () => void };
    const busy = ui.busy.bind(ui);
    let held = true;
    ui.busy = () => held || busy();
    t.arrive(FILE);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(t.state()).toBe("1 loading");
    held = false;
    const idle = performance.now();
    ui.drainWaiting();
    await until(() => t.state() === "1 canvas", "the line shown again");
    expect(performance.now() - idle).toBeLessThan(900);
    expect(t.applied()).toBe(1);
  });

  test("a new manager taking over the overlay shows the line again when a file the previous one left out arrives", async () => {
    const t = await lateSetup(true);
    t.beat([show("nova-stuck", 1)], 21);
    await until(() => t.state() === "1 loading", "the line with the placeholder");
    await t.fresh();
    expect(t.listening()).toBe(1);
    t.arrive(FILE);
    await until(() => t.state() === "1 canvas", "the line shown again");
  });

  test("a new manager taking over the overlay while the arrived picture is still drawing shows the line again", async () => {
    let held = false;
    const finishes: (() => void)[] = [];
    const t = await lateSetup(true, [FILE], [], {
      load: (src) => (held ? new Promise((resolve) => finishes.push(() => resolve(vector(src)))) : Promise.resolve(vector(src))),
    });
    t.beat([show("nova-stuck", 1)], 21);
    await until(() => t.state() === "1 loading", "the line with the placeholder");
    held = true;
    t.arrive(FILE);
    await until(() => finishes.length > 0, "the arrived picture drawing");
    await t.fresh();
    held = false;
    for (const finish of finishes) finish();
    await until(() => t.state() === "1 canvas", "the line shown again");
    expect(t.applied()).toBe(1);
  });

  test("a failed file retried and shown as still loading turns to could not be read when the retry fails", async () => {
    const t = await lateSetup(true, [], [FILE]);
    t.beat([show("nova-stuck", 1)], 21);
    await until(() => t.state() === "1 unread", "the unread placeholder");
    t.beat([{ target: "portrait", instant: false, instructions: [] }, words("Elsewhere.")], 40);
    await until(() => t.applied() === 2 && t.spans().length === 0, "the other line");
    t.retry(FILE);
    t.beat([show("nova-stuck", 2)], 21);
    await until(() => t.applied() === 3 && t.state() === "1 loading", "the loading placeholder of the retry");
    t.fail(FILE);
    await until(() => t.state() === "1 unread", "the unread placeholder after the retry failed");
    expect(t.applied()).toBe(3);
  });

  test("a re-show that finds a beat in progress once its pictures are drawn lets them go, and shows them once the pipeline is idle", async () => {
    let held = false;
    const finishes: (() => void)[] = [];
    const t = await lateSetup(true, [FILE], [], {
      load: (src) => (held ? new Promise((resolve) => finishes.push(() => resolve(vector(src)))) : Promise.resolve(vector(src))),
    });
    t.beat([show("nova-stuck", 1)], 21);
    await until(() => t.state() === "1 loading", "the line with the placeholder");
    const ui = t.ui() as unknown as { busy: () => boolean; drainWaiting: () => void; morphs: { layers: Set<unknown>; layersIn: (root: Element) => unknown[] } };
    const extra = () => ui.morphs.layers.size - ui.morphs.layersIn(t.h.overlay).length;
    held = true;
    t.arrive(FILE);
    await until(() => finishes.length > 0, "the arrived picture drawing");
    expect(extra()).toBeGreaterThan(0);
    const busy = ui.busy.bind(ui);
    let stalled = true;
    ui.busy = () => stalled || busy();
    held = false;
    for (const finish of finishes) finish();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await flushMicrotasks(20);
    expect(t.state()).toBe("1 loading");
    expect(extra()).toBe(0);
    expect((ui as unknown as Internals)._replica).toBeUndefined();
    stalled = false;
    ui.drainWaiting();
    await until(() => t.state() === "1 canvas", "the line shown again");
    expect(extra()).toBe(0);
    expect(t.applied()).toBe(1);
  });

  test("a re-show whose picture was taken away outside a beat while it waited forgets that picture", async () => {
    let held = false;
    const finishes: (() => void)[] = [];
    const t = await lateSetup(true, [FILE], [], {
      load: (src) => (held ? new Promise((resolve) => finishes.push(() => resolve(vector(src)))) : Promise.resolve(vector(src))),
    });
    t.beat([show("nova-stuck", 1)], 21);
    await until(() => t.state() === "1 loading", "the line with the placeholder");
    const ui = t.ui() as unknown as { busy: () => boolean; drainWaiting: () => void };
    held = true;
    t.arrive(FILE);
    await until(() => finishes.length > 0, "the arrived picture drawing");
    const busy = ui.busy.bind(ui);
    let stalled = true;
    ui.busy = () => stalled || busy();
    held = false;
    for (const finish of finishes) finish();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await flushMicrotasks(20);
    await t.ui().onReceiveRequest({ jsonrpc: "2.0", id: "clear-2", method: "ui/write-image", params: { target: "portrait", instant: false, instructions: [] } } as never);
    await flushMicrotasks(10);
    expect(t.spans()).toHaveLength(0);
    stalled = false;
    ui.drainWaiting();
    await new Promise((resolve) => setTimeout(resolve, 200));
    await flushMicrotasks(20);
    await t.fresh();
    expect(t.listening()).toBe(0);
    expect(t.spans()).toHaveLength(0);
  });

  const heldDrawing = () => {
    const state = { held: false, finishes: [] as (() => void)[] };
    const load = (src: string) =>
      state.held ? new Promise<PictureBitmap>((resolve) => state.finishes.push(() => resolve(vector(src)))) : Promise.resolve(vector(src));
    const release = async () => {
      state.held = false;
      for (const finish of state.finishes.splice(0)) finish();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await flushMicrotasks(20);
    };
    return { state, load, release };
  };

  type Internals = {
    busy: () => boolean;
    onDispose: () => void;
    _replica?: unknown;
    _settles?: { stop: () => void };
    morphs: { layers: Set<unknown>; layersIn: (root: Element) => unknown[] };
  };

  test("a manager disposed while its re-show is still drawing leaves no held picture behind", async () => {
    const drawing = heldDrawing();
    const t = await lateSetup(true, [FILE], [], { load: drawing.load });
    t.beat([show("nova-stuck", 1)], 21);
    await until(() => t.state() === "1 loading", "the line with the placeholder");
    const ui = t.ui() as unknown as Internals;
    const morphs = ui.morphs;
    drawing.state.held = true;
    t.arrive(FILE);
    await until(() => drawing.state.finishes.length > 0, "the arrived picture drawing");
    expect(morphs.layers.size - morphs.layersIn(t.h.overlay).length).toBeGreaterThan(0);
    ui.onDispose();
    expect(morphs.layers.size - morphs.layersIn(t.h.overlay).length).toBe(0);
    await drawing.release();
    expect(morphs.layers.size - morphs.layersIn(t.h.overlay).length).toBe(0);
    expect(t.state()).toBe("1 loading");
  });

  test("a re-show overtaken by another file arriving while it draws lets go of its pictures, and the line is shown again once", async () => {
    const drawing = heldDrawing();
    const t = await lateSetup(true, [FILE], [SECOND], { load: drawing.load });
    t.beat([showFiles("nova-stuck", 1, [FILE, SECOND])], 21);
    await until(() => t.applied() === 1 && t.spans().length === 1 && t.state() !== "1 none", "the line with the placeholder");
    const ui = t.ui() as unknown as Internals;
    const extra = () => ui.morphs.layers.size - ui.morphs.layersIn(t.h.overlay).length;
    const swaps = watchSwaps(t, t.pictureOf("image"));
    drawing.state.held = true;
    t.arrive(FILE);
    await until(() => drawing.state.finishes.length > 0, "the first re-show drawing");
    const first = drawing.state.finishes.length;
    t.retry(SECOND);
    t.arrive(SECOND);
    await until(() => drawing.state.finishes.length > first, "the second re-show drawing");
    await drawing.release();
    await until(() => t.state() === "1 canvas", "the line shown again with both files");
    await new Promise((resolve) => setTimeout(resolve, 100));
    swaps.stop();
    expect(swaps.replaced.size).toBe(1);
    expect(extra()).toBe(0);
    expect(t.applied()).toBe(1);
  });

  test("a beat arriving while a re-show draws takes the arrived picture over and leaves no held picture behind", async () => {
    const drawing = heldDrawing();
    const t = await lateSetup(true, [FILE], [], { load: drawing.load });
    t.beat([show("nova-stuck", 1), words("Hi.")], 21);
    await until(() => t.applied() === 1 && t.state() === "1 loading", "the line with the placeholder");
    const ui = t.ui() as unknown as Internals;
    const extra = () => ui.morphs.layers.size - ui.morphs.layersIn(t.h.overlay).length;
    drawing.state.held = true;
    t.arrive(FILE);
    await until(() => drawing.state.finishes.length > 0, "the re-show drawing");
    t.beat([show("nova-stuck", 1), words("Next.")], 22);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await drawing.release();
    await until(() => t.applied() === 2 && t.state() === "1 canvas", "the next line with the picture");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(extra()).toBe(0);
    expect(ui._replica).toBeUndefined();
  });

  test("an earlier manager disposed after a new one has started re-showing the overlay leaves the new one's held pictures alone", async () => {
    const drawing = heldDrawing();
    const t = await lateSetup(true, [FILE], [], { load: drawing.load });
    t.beat([show("nova-stuck", 1)], 21);
    await until(() => t.state() === "1 loading", "the line with the placeholder");
    const earlier = t.ui() as unknown as Internals;
    const dispose = earlier.onDispose.bind(earlier);
    earlier.onDispose = () => {};
    await t.fresh();
    earlier._settles?.stop();
    drawing.state.held = true;
    t.arrive(FILE);
    await until(() => drawing.state.finishes.length > 0, "the new manager's re-show drawing");
    const morphs = earlier.morphs;
    const held = morphs.layers.size - morphs.layersIn(t.h.overlay).length;
    expect(held).toBeGreaterThan(0);
    dispose();
    expect(morphs.layers.size - morphs.layersIn(t.h.overlay).length).toBe(held);
    await drawing.release();
  });

  test("a manager that is disposed stops listening for arrivals", async () => {
    const t = await lateSetup(true);
    t.beat([show("nova-stuck", 1)], 21);
    await until(() => t.state() === "1 loading", "the line with the placeholder");
    expect(t.listening()).toBe(1);
    t.ui().onDispose();
    expect(t.listening()).toBe(0);
  });
});
