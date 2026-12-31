import { afterEach, describe, expect, test, vi } from "vitest";
import type { LayeredPicture, WriteImageParams } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { pictureViewOf } from "../../../spark-dom/src/utils/placePicture";
import { fixedSize, MorphPlayback, type PictureBitmap, type PictureCanvasContext } from "../../src/app/morph/MorphPlayback";
import type { SvgLayerRaster } from "../../src/app/morph/svgLayerFile";
import { createDOMHarness, untilShown } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const SOURCE = `replace layout stage {
  backdrop {
    image
  }
}
replace layout main {
  talkbox {
    content #kind=dialogue {
      text
    }
  }
}

scene start
  Nothing yet.
end
`;

const BOX = { width: 400, height: 225 };
const SCREEN = { width: 800, height: 450 };
const DPR = 2;

const vector = (src: string): PictureBitmap => ({
  image: { src } as never,
  width: 800,
  height: 450,
  vector: { text: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450"/>', viewBox: true, src } as never,
});

const picture = (name: string, src: string): LayeredPicture => ({
  layer: 0,
  span: 1,
  name,
  vector: true,
  files: [{ src, name: src.slice(src.lastIndexOf("/") + 1) }],
});

const show = (name: string, src: string, zoom?: number): WriteImageParams => ({
  target: "backdrop",
  instant: false,
  instructions: [
    {
      control: "show",
      ...(zoom ? { framing: { x: 0.5, y: 0.5, zoom } } : {}),
      content: { background: `url("${src}")`, imageNames: name, srcs: [src], pictures: [picture(name, src)] },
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

async function setup(options: { holdRasters?: boolean } = {}) {
  const h = createDOMHarness(SOURCE, 0, { compose: true });
  await h.ready;
  await h.rerender(SOURCE, 0);
  await untilShown(h.overlay);
  const win = h.overlay.ownerDocument.defaultView as Window & typeof globalThis;
  const effect = (win as unknown as { KeyframeEffect: { prototype: Record<string, unknown> } }).KeyframeEffect.prototype;
  effect["getTiming"] ??= () => ({ delay: 0, duration: 0 });
  effect["getComputedTiming"] ??= () => ({ progress: 0, endTime: 0 });
  Object.defineProperty(win, "devicePixelRatio", { configurable: true, value: DPR });
  Object.defineProperty(win, "screen", { configurable: true, value: SCREEN });
  const sheet = win.document.createElement("style");
  sheet.textContent = `.instance { width: ${BOX.width}px !important; height: ${BOX.height}px !important; background-size: 100% 100% !important; background-position: 0% 0% !important; background-repeat: no-repeat !important; }`;
  win.document.head.appendChild(sheet);
  const box = { ...BOX };
  const proto = win.HTMLElement.prototype as HTMLElement;
  const laidOut = (el: HTMLElement) => {
    for (let at: HTMLElement | null = el; at; at = at.parentElement) if (at.style.getPropertyValue("display") === "none") return false;
    return el.classList.contains("instance");
  };
  const width = Object.getOwnPropertyDescriptor(proto, "offsetWidth");
  const height = Object.getOwnPropertyDescriptor(proto, "offsetHeight");
  const rect = Object.getOwnPropertyDescriptor(proto, "getBoundingClientRect");
  Object.defineProperty(proto, "offsetWidth", { configurable: true, get: function (this: HTMLElement) { return laidOut(this) ? box.width : 0; } });
  Object.defineProperty(proto, "offsetHeight", { configurable: true, get: function (this: HTMLElement) { return laidOut(this) ? box.height : 0; } });
  Object.defineProperty(proto, "getBoundingClientRect", {
    configurable: true,
    value(this: HTMLElement) {
      const zoom = laidOut(this) ? pictureViewOf(this).zoom : 0;
      const across = box.width * zoom;
      const down = box.height * zoom;
      return { x: 0, y: 0, left: 0, top: 0, right: across, bottom: down, width: across, height: down, toJSON() {} };
    },
  });
  const events: string[] = [];
  const asked: { width: number; height: number; resolve: (raster: SvgLayerRaster | undefined) => void }[] = [];
  const playback = MorphPlayback.for(h.overlay);
  playback.configure({
    requestFrame: (callback) => win.setTimeout(() => callback(win.performance.now()), 16) as unknown as number,
    cancelFrame: (handle) => win.clearTimeout(handle),
    pictureCanvas: () => {
      const context: PictureCanvasContext = { globalAlpha: 1, imageSmoothingEnabled: true, setTransform: () => {}, clearRect: () => {}, drawImage() {} };
      return context;
    },
    loadPicture: async (src) => vector(src),
    rasterizeSvgLayer: (source, _natural, w, hgt) =>
      new Promise((resolve) => {
        const src = (source as unknown as { src?: string }).src ?? "svg";
        const entry = { width: w, height: hgt, resolve };
        asked.push(entry);
        if (!options.holdRasters) resolve({ image: { src: `raster ${src} ${w}x${hgt}` } as never, release: () => {} });
      }),
  });
  playback.placeholders = true;
  const ui = h.ui as unknown as { applyBatch: (...args: unknown[]) => void };
  const apply = ui.applyBatch.bind(h.ui);
  ui.applyBatch = (...args: unknown[]) => {
    events.push("applied");
    apply(...args);
  };
  let id = 0;
  let beatNumber = 0;
  const batch = (writes: WriteImageParams[], line = 20) => {
    h.ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "ui/batch",
      params: {
        beat: ++beatNumber,
        messages: writes.map((params) => ({ jsonrpc: "2.0", id: `write-${++id}`, method: "ui/write-image", params })),
        source: { uri: "file:///main.sd", range: { start: { line, character: 0 }, end: { line, character: 1 } } },
      },
    } as never);
  };
  const pending = () => (h.overlay as HTMLElement & { __sdBatch?: unknown }).__sdBatch !== undefined;
  cleanup = () => {
    h.ui.onDispose();
    if (width) Object.defineProperty(proto, "offsetWidth", width);
    else delete (proto as unknown as Record<string, unknown>)["offsetWidth"];
    if (height) Object.defineProperty(proto, "offsetHeight", height);
    else delete (proto as unknown as Record<string, unknown>)["offsetHeight"];
    if (rect) Object.defineProperty(proto, "getBoundingClientRect", rect);
  };
  return { h, win, events, asked, batch, pending, box };
}

const sizes = (asked: { width: number; height: number }[]) => asked.map(({ width, height }) => `${width}x${height}`);

describe("a picture is drawn at a fixed size: its art fitted into the screen in device pixels, times the zoom its beat predicts (#3670)", () => {
  test("a vector picture is drawn at the screen fit, whatever size its box has", async () => {
    const t = await setup();
    t.batch([show("dusk", "/src/dusk.svg")]);
    await until(() => t.events.includes("applied"), "the beat");
    expect(sizes(t.asked)).toEqual(["1600x900"]);
  });

  test("a beat that frames the picture at twice its size draws it at twice the screen fit", async () => {
    const t = await setup();
    t.batch([show("dusk", "/src/dusk.svg", 2)]);
    await until(() => t.events.includes("applied"), "the beat");
    expect(sizes(t.asked)).toEqual(["3200x1800"]);
  });

  test("a zoom past 4096 by 4096 pixels draws the picture at the largest size within that area, keeping its aspect", async () => {
    const t = await setup();
    t.batch([show("dusk", "/src/dusk.svg", 4)]);
    await until(() => t.events.includes("applied"), "the beat");
    expect(sizes(t.asked)).toEqual(["5461x3072"]);
  });

  test("a shown picture whose box changes size is placed again from the same drawing, never drawn again", async () => {
    const t = await setup();
    t.batch([show("dusk", "/src/dusk.svg")]);
    await until(() => t.events.includes("applied"), "the beat");
    const canvas = () => t.h.overlay.querySelector(".backdrop .instance > span.morph")?.shadowRoot?.querySelector("canvas");
    const before = canvas()?.width;
    t.box.width = 800;
    t.box.height = 450;
    const doc = t.h.overlay.ownerDocument;
    const wider = doc.createElement("style");
    wider.textContent = `.instance { width: 800px !important; height: 450px !important; }`;
    doc.head.appendChild(wider);
    MorphPlayback.for(t.h.overlay).requestRelayout();
    await until(() => canvas()?.width !== before, "the picture placed at its new size");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(sizes(t.asked)).toEqual(["1600x900"]);
  });

  test("while a beat waits for its picture, the page holds no copy of the stage", async () => {
    const t = await setup({ holdRasters: true });
    t.batch([show("dusk", "/src/dusk.svg")]);
    await until(() => t.asked.length === 1, "the drawing");
    expect(t.pending()).toBe(true);
    const doc = t.h.overlay.ownerDocument;
    expect(doc.querySelectorAll("iframe")).toHaveLength(0);
    expect(doc.querySelectorAll(".backdrop")).toHaveLength(1);
    t.asked[0]!.resolve({ image: { src: "raster" } as never, release: () => {} });
    await until(() => t.events.includes("applied"), "the beat");
  });
});

describe("the fixed size holds at its limits (#3670)", () => {
  const view = (devicePixelRatio: number, width: number, height: number) => ({ devicePixelRatio, screen: { width, height } }) as Window & typeof globalThis;
  const MAX = 4096 * 4096;

  test("a picture far wider than tall never takes more than 4096 by 4096 pixels", () => {
    const size = fixedSize({ width: 1e9, height: 1 }, view(1, 10000, 10000), 10000);
    expect(size.width * size.height).toBeLessThanOrEqual(MAX);
    expect(size.height).toBeGreaterThanOrEqual(1);
  });

  test("a picture smaller than a pixel is clamped to at least one pixel", () => {
    expect(fixedSize({ width: 0.5, height: 0.5 }, view(1, 1000, 1000))).toEqual({ width: 1, height: 1 });
  });

  test("a pixel ratio that is not a finite number counts as one", () => {
    expect(fixedSize({ width: 1600, height: 900 }, view(Infinity, 800, 450))).toEqual({ width: 800, height: 450 });
    expect(fixedSize({ width: 160, height: 90 }, view(Infinity, 800, 450))).toEqual({ width: 160, height: 90 });
  });

  test("an exact fit at a fractional pixel ratio is not cut short by a pixel", () => {
    expect(fixedSize({ width: 1000, height: 1000 }, view(1.15, 1000, 1000))).toEqual({ width: 1150, height: 1150 });
  });
});
