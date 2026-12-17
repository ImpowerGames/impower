import { afterEach, describe, expect, test, vi } from "vitest";
import { BeginReconcileMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/BeginReconcileMessage";
import type { LayeredPicture, WriteImageParams } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { pictureViewOf } from "../../../spark-dom/src/utils/placePicture";
import { pendingBeatImageSrcs } from "../../src/app/managers/UIManager";
import { MorphPlayback, type PictureBitmap, type PictureCanvasContext } from "../../src/app/morph/MorphPlayback";
import type { SvgLayerRaster } from "../../src/app/morph/svgLayerFile";
import { createDOMHarness, flushMicrotasks, untilShown } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const SOURCE = `layout main {
  stage {
    other {
      image
    }
    sigil {
      image
      mask
    }
  }
  textbox {
    dialogue #clear {
      text
    }
  }
}

scene start
  Nothing yet.
end
`;

const BOX = { width: 400, height: 225 };
const SVG = { text: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"/>', viewBox: true };
const vector = (src: string): PictureBitmap => ({ image: { src } as never, width: 160, height: 90, vector: { ...SVG, src } as never });

const picture = (name: string, src: string): LayeredPicture => ({
  layer: 0,
  span: 1,
  name,
  vector: true,
  files: [{ src, name: src.slice(src.lastIndexOf("/") + 1) }],
});

const show = (
  target: string,
  name: string,
  src: string,
  previousHideAnimations?: unknown[],
): WriteImageParams => ({
  target,
  instant: false,
  instructions: [
    {
      control: "show",
      content: {
        background: `url("${src}")`,
        imageNames: name,
        srcs: [src],
        pictures: [picture(name, src)],
        ...(previousHideAnimations ? { previousHideAnimations: previousHideAnimations as never } : {}),
      },
    },
  ],
});

interface Asked {
  src: string;
  width: number;
  height: number;
  resolve: (raster: SvgLayerRaster | undefined) => void;
}

interface AskedOutline {
  width: number;
  height: number;
  resolve: (encoded: { url: string; release(): void } | undefined) => void;
}

const raster = (src: string, width: number, height: number): SvgLayerRaster => ({ image: { src: `raster ${src} ${width}x${height}` } as never, release: vi.fn() });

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

async function setup() {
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
  sheet.textContent = `.instance { width: ${BOX.width}px !important; height: ${BOX.height}px !important; background-size: 100% 100% !important; background-position: 0% 0% !important; background-repeat: no-repeat !important; mask-size: 100% 100% !important; } [style*="display: none"] .instance { width: auto !important; height: auto !important; }`;
  win.document.head.appendChild(sheet);
  const proto = win.HTMLElement.prototype as HTMLElement;
  const laidOut = (el: HTMLElement) => {
    for (let at: HTMLElement | null = el; at; at = at.parentElement) if (at.style.getPropertyValue("display") === "none") return false;
    return el.classList.contains("instance");
  };
  const width = Object.getOwnPropertyDescriptor(proto, "offsetWidth");
  const height = Object.getOwnPropertyDescriptor(proto, "offsetHeight");
  const rect = Object.getOwnPropertyDescriptor(proto, "getBoundingClientRect");
  Object.defineProperty(proto, "offsetWidth", { configurable: true, get(this: HTMLElement) { return laidOut(this) ? BOX.width : 0; } });
  Object.defineProperty(proto, "offsetHeight", { configurable: true, get(this: HTMLElement) { return laidOut(this) ? BOX.height : 0; } });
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
  const rasters: Asked[] = [];
  const outlines: AskedOutline[] = [];
  const playback = MorphPlayback.for(h.overlay);
  playback.configure({
    requestFrame: (callback) => win.setTimeout(() => callback(win.performance.now()), 16) as unknown as number,
    cancelFrame: (handle) => win.clearTimeout(handle),
    pictureCanvas: () => ({ globalAlpha: 1, imageSmoothingEnabled: true, setTransform: () => {}, clearRect: () => {}, drawImage: () => {} }) as PictureCanvasContext,
    loadPicture: async (src) => vector(src),
    rasterizeSvgLayer: (source, _natural, w, hgt) =>
      new Promise((resolve) => rasters.push({ width: w, height: hgt, src: (source as unknown as { src?: string }).src ?? "svg", resolve })),
    encodeOutline: (canvas) =>
      new Promise((resolve) => outlines.push({ width: canvas.width, height: canvas.height, resolve })),
  });
  playback.placeholders = true;
  playback.reportStill = vi.fn();
  const ui = h.ui as unknown as { applyBeat: (...args: unknown[]) => void; _drawTimeout: number; _pins: unknown[] };
  const apply = ui.applyBeat.bind(h.ui);
  ui.applyBeat = (...args: unknown[]) => {
    events.push(`applied ${(args[0] as { source?: { range: { start: { line: number } } } }).source?.range.start.line}`);
    apply(...args);
  };
  const send = (
    line: number,
    messages: { id?: string | null; method: string; params: unknown }[],
    waitsForPictures?: { id: string; method: string; params: unknown }[],
    beatLine: number | null = 1,
    settled: { settledBy?: { id?: string; method: string; params: unknown }[]; settledPictures?: { id: string; method: string; params: unknown }[] } = {},
  ) => {
    h.ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "ui/beat",
      params: {
        messages: messages.map(({ id, ...message }, i) => (id === null ? { jsonrpc: "2.0", ...message } : { jsonrpc: "2.0", id: id ?? `op-${line}-${i}`, ...message })),
        ...(waitsForPictures ? { waitsForPictures: waitsForPictures.map((message) => ({ jsonrpc: "2.0", ...message })) } : {}),
        ...(settled.settledBy ? { settledBy: settled.settledBy.map((message) => ({ jsonrpc: "2.0", ...message })) } : {}),
        ...(settled.settledPictures ? { settledPictures: settled.settledPictures.map((message) => ({ jsonrpc: "2.0", ...message })) } : {}),
        ...(beatLine !== null ? { line: beatLine } : {}),
        source: { uri: "file:///main.sd", range: { start: { line, character: 0 }, end: { line, character: 1 } } },
      },
    } as never);
  };
  const idOf = (selector: string) => (h.overlay.querySelector(selector) as HTMLElement & { __sdId?: string }).__sdId;
  const frame = () => (h.overlay.ownerDocument.querySelector("iframe[aria-hidden='true']") as HTMLIFrameElement).contentDocument!;
  const laterLayers = () =>
    [...(playback as unknown as { layers: Set<{ span: HTMLElement; active: boolean }> }).layers].filter((layer) => layer.span.ownerDocument !== h.overlay.ownerDocument && layer.active);
  const pins = () => ui._pins.length;
  cleanup = () => {
    h.ui.onDispose();
    if (width) Object.defineProperty(proto, "offsetWidth", width);
    else delete (proto as unknown as Record<string, unknown>)["offsetWidth"];
    if (height) Object.defineProperty(proto, "offsetHeight", height);
    else delete (proto as unknown as Record<string, unknown>)["offsetHeight"];
    if (rect) Object.defineProperty(proto, "getBoundingClientRect", rect);
  };
  return { h, ui, playback, events, rasters, outlines, send, idOf, frame, laterLayers, pins };
}

type T = Awaited<ReturnType<typeof setup>>;

const boxChange = (t: T) => ({ method: "ui/update", params: { element: t.idOf(".dialogue"), attributes: { class: "dialogue speaking" }, breakpoints: {} } });

function widenInExchange(t: T): () => void {
  const wide = (el: Element) => el.closest('[data-showing~="exchange"]') !== null;
  const restore: (() => void)[] = [];
  for (const doc of [t.h.overlay.ownerDocument, t.frame()]) {
    const sheet = doc.createElement("style");
    sheet.textContent = `[data-showing~="exchange"] .instance { width: ${BOX.width * 1.5}px !important; }`;
    doc.head.appendChild(sheet);
    restore.push(() => sheet.remove());
  }
  for (const view of [t.h.overlay.ownerDocument.defaultView!, t.frame().defaultView!]) {
    const proto = view.HTMLElement.prototype as HTMLElement;
    for (const key of ["offsetWidth", "getBoundingClientRect"] as const) {
      const before = Object.getOwnPropertyDescriptor(proto, key);
      if (!before) continue;
      restore.push(() => Object.defineProperty(proto, key, before));
      if (key === "offsetWidth") {
        Object.defineProperty(proto, key, {
          configurable: true,
          get(this: HTMLElement) {
            const width = before.get!.call(this) as number;
            return width > 0 && wide(this) ? width * 1.5 : width;
          },
        });
      } else {
        Object.defineProperty(proto, key, {
          configurable: true,
          value(this: HTMLElement) {
            const box = (before.value as () => DOMRect).call(this);
            return wide(this) && box.width > 0 ? { ...box, width: box.width * 1.5, right: box.right * 1.5 } : box;
          },
        });
      }
    }
  }
  return () => {
    for (const undo of restore) undo();
  };
}

describe("what a beat draws for its settled stage lives until the line uses it (#3546)", () => {
  test("a settled picture that replaces a resized shown picture with a hide animation leaves the resized copy drawing, so the first beat waits for both and the resize does not wait again", async () => {
    const t = await setup();
    const restore = widenInExchange(t);
    try {
      const view = t.frame().defaultView!;
      const computed = view.getComputedStyle.bind(view);
      view.getComputedStyle = ((el: Element, pseudo?: string | null) =>
        new Proxy(computed(el, pseudo), {
          get(target, key) {
            if (key === "getPropertyValue") {
              return (name: string) =>
                name === "--image" && el.classList.contains("other")
                  ? el.closest('[data-showing~="exchange"]')
                    ? '"box:header.on"'
                    : '"box:plain"'
                  : target.getPropertyValue(name);
            }
            return Reflect.get(target, key);
          },
        })) as typeof view.getComputedStyle;

      const holder = t.idOf(".other");
      t.send(10, [{ id: "initial-box", method: "ui/write-image", params: { ...show("other", "box:plain", "/src/box-plain.svg"), elements: [holder] } }]);
      await until(() => t.rasters.length === 1, "initial box raster");
      t.rasters[0]!.resolve(raster("/src/box-plain.svg", BOX.width, BOX.height));
      await until(() => t.events.length === 1, "initial box applied");

      const hideAnim = [{ keyframes: [{ opacity: 1 }, { opacity: 0 }], timing: { duration: 0.2 } }];
      const boxArt = (name: string, src: string) => ({
        id: `art-${name}`,
        method: "ui/write-image",
        params: { ...show("other", name, src, hideAnim), elements: [holder] },
      });

      t.send(20, [boxChange(t)], undefined, 2, {
        settledBy: [{ method: "ui/showing", params: { changes: { exchange: 1 }, reset: true } }],
        settledPictures: [boxArt("box:header.on", "/src/box-header.svg")],
      });
      await until(() => t.rasters.length >= 2 || t.events.length > 1, "settled rasters");
      await flushMicrotasks(40);
      await new Promise((r) => setTimeout(r, 30));

      const headerRaster = t.rasters.find((r, i) => i > 0 && r.src === "/src/box-header.svg");
      const plainResized = t.rasters.find((r, i) => i > 0 && r.src === "/src/box-plain.svg");
      expect(headerRaster).toBeDefined();
      expect(plainResized).toBeDefined();

      headerRaster!.resolve(raster("/src/box-header.svg", BOX.width * 1.5, BOX.height));
      await flushMicrotasks(40);
      await new Promise((r) => setTimeout(r, 30));
      expect(t.events).toEqual(["applied 10"]);

      plainResized!.resolve(raster("/src/box-plain.svg", BOX.width * 1.5, BOX.height));
      await until(() => t.events.includes("applied 20"), "the first beat once both drawings are done");
      const asked = t.rasters.length;

      t.send(22, [{ id: null, method: "ui/showing", params: { changes: { exchange: 1 } } }], undefined, 2);
      await until(() => t.events.includes("applied 22"), "the resize");
      expect(t.rasters).toHaveLength(asked);
    } finally {
      restore();
    }
  });

  test("a resized shown picture with a mask layer has its resized mask outline drawn before the first beat fires", async () => {
    const t = await setup();
    const restore = widenInExchange(t);
    try {
      t.send(100, [{ id: "shown-write", method: "ui/write-image", params: show("sigil", "mia", "/src/mia.svg") }]);
      await until(() => t.rasters.length === 1, "initial raster");
      t.rasters[0]!.resolve(raster("/src/mia.svg", BOX.width, BOX.height));
      await until(() => t.outlines.length === 1, "initial mask outline");
      expect([t.outlines[0]!.width, t.outlines[0]!.height]).toEqual([BOX.width, BOX.height]);
      t.outlines[0]!.resolve({ url: "blob:outline-400", release: vi.fn() });
      await until(() => t.events.length === 1, "initial beat applied");

      t.send(102, [boxChange(t)], undefined, 2, {
        settledBy: [{ method: "ui/showing", params: { changes: { exchange: 1 }, reset: true } }],
      });
      await until(() => t.rasters.length === 2, "resized background raster");
      t.rasters[1]!.resolve(raster("/src/mia.svg", BOX.width * 1.5, BOX.height));
      await flushMicrotasks(40);
      await new Promise((r) => setTimeout(r, 30));
      const outlinesAfterBeat1Bg = t.outlines.map((o) => [o.width, o.height]);
      const eventsAfterBeat1Bg = [...t.events];

      t.send(104, [{ id: null, method: "ui/showing", params: { changes: { exchange: 1 } } }], undefined, 2);
      await until(() => t.events.length === 3, "move beat applied");
      await until(() => t.outlines.length === 2, "mid-line mask outline");
      const outlinesAfterMove = t.outlines.map((o) => [o.width, o.height]);
      t.outlines[1]!.resolve({ url: "blob:outline-600", release: vi.fn() });

      expect({ outlinesAfterBeat1Bg, eventsAfterBeat1Bg, outlinesAfterMove }).toEqual({
        outlinesAfterBeat1Bg: [
          [BOX.width, BOX.height],
          [BOX.width * 1.5, BOX.height],
        ],
        eventsAfterBeat1Bg: ["applied 100"],
        outlinesAfterMove: [
          [BOX.width, BOX.height],
          [BOX.width * 1.5, BOX.height],
        ],
      });
    } finally {
      restore();
    }
  });

  test("dispose during the wait and a reconcile after the beat let go of the settled drawings, their pins and their sources", async () => {
    const t = await setup();
    const view = t.frame().defaultView!;
    const computed = view.getComputedStyle.bind(view);
    view.getComputedStyle = ((el: Element, pseudo?: string | null) =>
      new Proxy(computed(el, pseudo), {
        get(target, key) {
          if (key === "getPropertyValue") {
            return (name: string) =>
              name === "--image" && el.classList.contains("other")
                ? el.closest('[data-showing~="exchange"]')
                  ? '"box:header.on"'
                  : '"box:plain"'
                : target.getPropertyValue(name);
          }
          return Reflect.get(target, key);
        },
      })) as typeof view.getComputedStyle;
    const holder = t.idOf(".other");
    const boxArt = (name: string, src: string) => ({ id: `art-${name}`, method: "ui/write-image", params: { ...show("other", name, src), elements: [holder] } });

    t.send(200, [boxChange(t)], undefined, 2, {
      settledBy: [{ method: "ui/showing", params: { changes: { exchange: 1 }, reset: true } }],
      settledPictures: [boxArt("box:header.on", "/src/box-header.svg")],
    });
    await until(() => t.rasters.length === 1, "box header raster");
    expect(t.laterLayers().length).toBeGreaterThan(0);
    expect(pendingBeatImageSrcs(t.h.overlay)).toContain("/src/box-header.svg");

    t.rasters[0]!.resolve(raster("/src/box-header.svg", BOX.width, BOX.height));
    await until(() => t.events.length === 1, "beat 200 applied");
    expect(t.laterLayers()).toHaveLength(0);
    expect(t.pins()).toBe(1);
    expect(pendingBeatImageSrcs(t.h.overlay)).toContain("/src/box-header.svg");

    t.h.ui.onReceiveNotification(BeginReconcileMessage.type.notification({ content: true }));
    expect(t.pins()).toBe(0);
    expect(pendingBeatImageSrcs(t.h.overlay)).toEqual([]);

    t.send(202, [boxChange(t)], undefined, 3, {
      settledBy: [{ method: "ui/showing", params: { changes: { exchange: 1 }, reset: true } }],
      settledPictures: [boxArt("box:header.on", "/src/box-header-2.svg")],
    });
    await until(() => t.rasters.length === 2, "second box header raster");
    expect(t.laterLayers().length).toBeGreaterThan(0);
    t.h.ui.onDispose();
    expect(t.laterLayers()).toHaveLength(0);
    expect(t.pins()).toBe(0);
    expect(pendingBeatImageSrcs(t.h.overlay)).toEqual([]);
  });
});
