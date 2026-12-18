import { afterEach, describe, expect, test, vi } from "vitest";
import { BeginReconcileMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/BeginReconcileMessage";
import type { LayeredPicture, WriteImageParams } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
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
  framing?: { x: number; y: number; zoom: number },
  previousHideAnimations?: unknown[],
): WriteImageParams => ({
  target,
  instant: false,
  instructions: [
    {
      control: "show",
      ...(framing ? { framing } : {}),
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

async function until(check: () => boolean, what: string, maxSteps = 2000) {
  for (let i = 0; i < maxSteps; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

function patchRealGeometry(views: (Window & typeof globalThis)[]): () => void {
  const restore: (() => void)[] = [];
  const laidOut = (el: HTMLElement) => {
    for (let at: HTMLElement | null = el; at; at = at.parentElement) {
      if (at.style.getPropertyValue("display") === "none") return false;
    }
    return el.classList.contains("instance");
  };
  const cssPx = (el: HTMLElement, prop: "width" | "height", fallback: number) => {
    const view = el.ownerDocument.defaultView;
    const raw = view?.getComputedStyle(el).getPropertyValue(prop) ?? "";
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };
  for (const view of views) {
    const proto = view.HTMLElement.prototype as HTMLElement;
    const width = Object.getOwnPropertyDescriptor(proto, "offsetWidth");
    const height = Object.getOwnPropertyDescriptor(proto, "offsetHeight");
    const rect = Object.getOwnPropertyDescriptor(proto, "getBoundingClientRect");
    restore.push(() => {
      if (width) Object.defineProperty(proto, "offsetWidth", width);
      else delete (proto as unknown as Record<string, unknown>)["offsetWidth"];
      if (height) Object.defineProperty(proto, "offsetHeight", height);
      else delete (proto as unknown as Record<string, unknown>)["offsetHeight"];
      if (rect) Object.defineProperty(proto, "getBoundingClientRect", rect);
    });
    Object.defineProperty(proto, "offsetWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return laidOut(this) ? cssPx(this, "width", BOX.width) : 0;
      },
    });
    Object.defineProperty(proto, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        return laidOut(this) ? cssPx(this, "height", BOX.height) : 0;
      },
    });
    Object.defineProperty(proto, "getBoundingClientRect", {
      configurable: true,
      value(this: HTMLElement) {
        if (!laidOut(this)) {
          return { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON() {} };
        }
        const cssScale = Number.parseFloat(this.style.getPropertyValue("scale"));
        const scale = Number.isFinite(cssScale) && cssScale > 0 ? cssScale : 1;
        const across = cssPx(this, "width", BOX.width) * scale;
        const down = cssPx(this, "height", BOX.height) * scale;
        return { x: 0, y: 0, left: 0, top: 0, right: across, bottom: down, width: across, height: down, toJSON() {} };
      },
    });
  }
  return () => {
    for (const undo of restore) undo();
  };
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
  const unpatchMain = patchRealGeometry([win]);
  let unpatchFrame: (() => void) | undefined;
  const syncFrameGeometry = () => {
    if (!unpatchFrame) {
      const fwin = frame().defaultView as Window & typeof globalThis;
      Object.defineProperty(fwin, "devicePixelRatio", { configurable: true, value: 1 });
      unpatchFrame = patchRealGeometry([fwin]);
    }
  };
  const addCss = (css: string) => {
    const sheets: HTMLStyleElement[] = [];
    for (const doc of [h.overlay.ownerDocument, frame()]) {
      const s = doc.createElement("style");
      s.textContent = css;
      doc.head.appendChild(s);
      sheets.push(s);
    }
    return () => {
      for (const s of sheets) s.remove();
    };
  };
  cleanup = () => {
    h.ui.onDispose();
    unpatchFrame?.();
    unpatchMain();
  };
  const laterLayers = () =>
    [...(playback as unknown as { layers: Set<{ span: HTMLElement; active: boolean }> }).layers].filter((layer) => layer.span.ownerDocument !== h.overlay.ownerDocument && layer.active);
  const pins = () => ui._pins.length;
  syncFrameGeometry();
  return { h, ui, playback, events, rasters, outlines, send, idOf, frame, addCss, laterLayers, pins };
}

type T = Awaited<ReturnType<typeof setup>>;

const boxChange = (t: T) => ({ method: "ui/update", params: { element: t.idOf(".dialogue"), attributes: { class: "dialogue speaking" }, breakpoints: {} } });

const wideInExchange = `[data-showing~="exchange"] .instance { width: ${BOX.width * 1.5}px !important; }`;

const exchange = { method: "ui/showing", params: { changes: { exchange: 1 }, reset: true } };

const shownIn = (t: T, selector: string) => ({ method: "ui/update", params: { element: t.idOf(selector), style: { display: null }, breakpoints: {} } });

const styledBox = (t: T) => {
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
};

describe("what a beat draws for its settled stage is drawn at its settled size and lives until the line uses it (#3546)", () => {
  test("a beat whose line settles on another layout waits for the box picture that layout's style gives, drawn there, and the box's later write finds it drawn", async () => {
    const t = await setup();
    styledBox(t);
    t.send(348, [shownIn(t, ".other")]);
    await until(() => t.events.length === 1, "the box shown");
    const holder = t.idOf(".other");
    const boxArt = (name: string, src: string) => ({ id: `art-${name}`, method: "ui/write-image", params: { ...show("other", name, src), elements: [holder] } });
    t.send(350, [boxChange(t)], undefined, 2, {
      settledBy: [exchange],
      settledPictures: [boxArt("box:plain", "/src/box-plain.svg"), boxArt("box:header.on", "/src/box-header.svg")],
    });
    await until(() => t.rasters.length === 1 || t.events.length > 1, "the settled box picture's raster");
    await flushMicrotasks(20);
    expect(t.events).toEqual(["applied 348"]);
    expect(pendingBeatImageSrcs(t.h.overlay)).toContain("/src/box-header.svg");
    expect(t.rasters.map((asked) => [asked.src, asked.width, asked.height])).toEqual([["/src/box-header.svg", BOX.width, BOX.height]]);

    t.rasters[0]!.resolve(raster("/src/box-header.svg", BOX.width, BOX.height));
    await until(() => t.events.length === 2, "the beat that changes the box");
    expect(t.events).toEqual(["applied 348", "applied 350"]);

    t.send(352, [boxArt("box:header.on", "/src/box-header.svg")], undefined, 2);
    await until(() => t.events.length === 3, "the box's picture write");
    expect(t.rasters).toHaveLength(1);
  });

  test("a settled picture that replaces a resized shown picture with a hide animation leaves the resized copy drawing, so the first beat waits for both and the resize does not wait again", async () => {
    const t = await setup();
    styledBox(t);
    const removeCss = t.addCss(wideInExchange);
    try {
      const holder = t.idOf(".other");
      t.send(10, [shownIn(t, ".other"), { id: "initial-box", method: "ui/write-image", params: { ...show("other", "box:plain", "/src/box-plain.svg"), elements: [holder] } }]);
      await until(() => t.rasters.length === 1, "the shown box picture's raster");
      t.rasters[0]!.resolve(raster("/src/box-plain.svg", BOX.width, BOX.height));
      await until(() => t.events.length === 1, "the shown box picture");

      const hide = [{ keyframes: [{ opacity: 1 }, { opacity: 0 }], timing: { duration: 0.2 } }];
      const boxArt = (name: string, src: string) => ({ id: `art-${name}`, method: "ui/write-image", params: { ...show("other", name, src, undefined, hide), elements: [holder] } });
      t.send(20, [boxChange(t)], undefined, 2, { settledBy: [exchange], settledPictures: [boxArt("box:header.on", "/src/box-header.svg")] });
      await until(() => t.rasters.length >= 3 || t.events.length > 1, "the settled rasters");
      await flushMicrotasks(40);
      const header = t.rasters.find((asked, i) => i > 0 && asked.src === "/src/box-header.svg");
      const resized = t.rasters.find((asked, i) => i > 0 && asked.src === "/src/box-plain.svg");
      expect([header?.width, resized?.width]).toEqual([BOX.width * 1.5, BOX.width * 1.5]);

      header!.resolve(raster("/src/box-header.svg", BOX.width * 1.5, BOX.height));
      await flushMicrotasks(40);
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(t.events).toEqual(["applied 10"]);

      resized!.resolve(raster("/src/box-plain.svg", BOX.width * 1.5, BOX.height));
      await until(() => t.events.includes("applied 20"), "the first beat once both drawings are done");
      const asked = t.rasters.length;
      t.send(22, [{ id: null, method: "ui/showing", params: { changes: { exchange: 1 } } }], undefined, 2);
      await until(() => t.events.includes("applied 22"), "the resize");
      expect(t.rasters).toHaveLength(asked);
    } finally {
      removeCss();
    }
  });

  test("a resized shown picture with a mask layer has its resized mask outline drawn before the first beat fires, and the resize asks for no new outline", async () => {
    const t = await setup();
    const removeCss = t.addCss(wideInExchange);
    try {
      t.send(100, [shownIn(t, ".sigil"), { id: "shown-write", method: "ui/write-image", params: show("sigil", "mia", "/src/mia.svg") }]);
      await until(() => t.rasters.length === 1, "the shown picture's raster");
      t.rasters[0]!.resolve(raster("/src/mia.svg", BOX.width, BOX.height));
      await until(() => t.outlines.length === 1, "the shown picture's mask outline");
      t.outlines[0]!.resolve({ url: "blob:outline-400", release: vi.fn() });
      await until(() => t.events.length === 1, "the shown picture");

      t.send(102, [boxChange(t)], undefined, 2, { settledBy: [exchange] });
      await until(() => t.rasters.length === 2, "the resized raster");
      t.rasters[1]!.resolve(raster("/src/mia.svg", BOX.width * 1.5, BOX.height));
      await until(() => t.outlines.length === 2, "the resized mask outline");
      expect([t.outlines[1]!.width, t.outlines[1]!.height]).toEqual([BOX.width * 1.5, BOX.height]);
      await flushMicrotasks(40);
      expect(t.events).toEqual(["applied 100"]);

      t.outlines[1]!.resolve({ url: "blob:outline-600", release: vi.fn() });
      await until(() => t.events.length === 2, "the first beat once the outline is drawn");
      t.send(104, [{ id: null, method: "ui/showing", params: { changes: { exchange: 1 } } }], undefined, 2);
      await until(() => t.events.length === 3, "the resize");
      expect(t.outlines).toHaveLength(2);
      expect(t.rasters).toHaveLength(2);
    } finally {
      removeCss();
    }
  });

  test("a slot the settled stage hides stays hidden in the rehearsal, so a picture that widens because of it is drawn at its settled size first", async () => {
    const t = await setup();
    t.send(10, [
      shownIn(t, ".other"),
      shownIn(t, ".sigil"),
      { id: "w-other", method: "ui/write-image", params: show("other", "badge", "/src/badge.svg") },
      { id: "w-sigil", method: "ui/write-image", params: show("sigil", "mia", "/src/mia.svg") },
    ]);
    await until(() => t.rasters.length === 2, "the two shown pictures' rasters");
    for (const asked of t.rasters) asked.resolve(raster(asked.src, asked.width, asked.height));
    await until(() => t.outlines.length === 1, "the shown mask outline");
    t.outlines[0]!.resolve({ url: "blob:o1", release: vi.fn() });
    await until(() => t.events.length === 1, "the shown pictures");

    const removeCss = t.addCss(`.other[style*="display: none"] ~ .sigil .instance { width: ${BOX.width * 1.5}px !important; }`);
    try {
      const otherId = t.idOf(".other");
      t.send(20, [boxChange(t)], undefined, 2, {
        settledBy: [{ id: "settle-other", method: "ui/update", params: { element: otherId, style: { display: "none" }, breakpoints: {} } }],
      });
      await until(() => t.rasters.length === 3 || t.events.length > 1, "the widened picture's raster");
      await flushMicrotasks(40);
      expect(t.events).toEqual(["applied 10"]);
      expect(t.rasters.slice(2).map((asked) => [asked.src, asked.width, asked.height])).toEqual([["/src/mia.svg", BOX.width * 1.5, BOX.height]]);
      t.rasters[2]!.resolve(raster("/src/mia.svg", BOX.width * 1.5, BOX.height));
      await until(() => t.outlines.length === 2, "the widened mask outline");
      t.outlines[1]!.resolve({ url: "blob:o2", release: vi.fn() });
      await until(() => t.events.length === 2, "the first beat");

      t.send(22, [
        { method: "ui/update", params: { element: otherId, style: { display: "none" }, breakpoints: {} } },
        { method: "ui/write-image", params: { target: "other", instant: true, instructions: [], elements: [otherId] } },
      ], undefined, 2);
      await until(() => t.events.length === 3, "the beat that hides the slot");
      expect(t.rasters).toHaveLength(3);
    } finally {
      removeCss();
    }
  });

  test("a style-picture holder the settled stage hides is skipped rather than revealed, so a sibling picture still measures at its widened settled size", async () => {
    const t = await setup();
    styledBox(t);
    t.send(10, [
      shownIn(t, ".other"),
      shownIn(t, ".sigil"),
      { id: "w-sigil", method: "ui/write-image", params: show("sigil", "mia", "/src/mia.svg") },
    ]);
    await until(() => t.rasters.length === 1, "the shown picture's raster");
    t.rasters[0]!.resolve(raster("/src/mia.svg", BOX.width, BOX.height));
    await until(() => t.outlines.length === 1, "the shown mask outline");
    t.outlines[0]!.resolve({ url: "blob:o-hidden-1", release: vi.fn() });
    await until(() => t.events.length === 1, "the shown picture");

    const removeCss = t.addCss(`.other[style*="display: none"] ~ .sigil .instance { width: ${BOX.width * 1.5}px !important; }`);
    try {
      const otherId = t.idOf(".other");
      const boxArt = (name: string, src: string) => ({ id: `art-${name}`, method: "ui/write-image", params: { ...show("other", name, src), elements: [otherId] } });
      t.send(20, [boxChange(t)], undefined, 2, {
        settledBy: [{ id: "settle-other", method: "ui/update", params: { element: otherId, style: { display: "none" }, breakpoints: {} } }],
        settledPictures: [boxArt("box:plain", "/src/box-plain.svg"), boxArt("box:header.on", "/src/box-header.svg")],
      });
      await until(() => t.rasters.length === 2 || t.events.length > 1, "the widened sibling's raster");
      await flushMicrotasks(40);
      expect(t.events).toEqual(["applied 10"]);
      expect(t.rasters.slice(1).map((asked) => [asked.src, asked.width, asked.height])).toEqual([["/src/mia.svg", BOX.width * 1.5, BOX.height]]);
      t.rasters[1]!.resolve(raster("/src/mia.svg", BOX.width * 1.5, BOX.height));
      await until(() => t.outlines.length === 2, "the widened mask outline");
      t.outlines[1]!.resolve({ url: "blob:o-hidden-2", release: vi.fn() });
      await until(() => t.events.length === 2, "the first beat");
    } finally {
      removeCss();
    }
  });

  test("a framed shown picture the settled stage widens is drawn at its framing's zoom once, and the resize finds it drawn", async () => {
    const t = await setup();
    t.send(40, [shownIn(t, ".other"), { id: "w-zoom", method: "ui/write-image", params: show("other", "hero", "/src/hero.svg", { x: 0.5, y: 0.5, zoom: 2 }) }]);
    await until(() => t.rasters.length === 1, "the framed picture's raster");
    expect([t.rasters[0]!.width, t.rasters[0]!.height]).toEqual([BOX.width * 2, BOX.height * 2]);
    t.rasters[0]!.resolve(raster("/src/hero.svg", BOX.width * 2, BOX.height * 2));
    await until(() => t.events.length === 1, "the framed picture");

    const removeCss = t.addCss(wideInExchange);
    try {
      t.send(42, [boxChange(t)], undefined, 2, { settledBy: [exchange] });
      await until(() => t.rasters.length === 2, "the settled raster");
      expect([t.rasters[1]!.width, t.rasters[1]!.height]).toEqual([BOX.width * 1.5 * 2, BOX.height * 2]);
      t.rasters[1]!.resolve(raster("/src/hero.svg", t.rasters[1]!.width, t.rasters[1]!.height));
      await until(() => t.events.length === 2, "the first beat");

      t.send(44, [{ id: null, method: "ui/showing", params: { changes: { exchange: 1 } } }], undefined, 2);
      await until(() => t.events.length === 3, "the resize");
      expect(t.rasters).toHaveLength(2);
    } finally {
      removeCss();
    }
  });

  test("when the wait for a picture the settled stage resizes runs out, the resize marks it late after the grace instead of waiting the limit out again", async () => {
    const t = await setup();
    const removeCss = t.addCss(wideInExchange);
    try {
      t.ui._drawTimeout = 1.5;
      t.send(370, [shownIn(t, ".other"), { id: "shown-write", method: "ui/write-image", params: show("other", "hero", "/src/hero.svg") }]);
      await until(() => t.rasters.length === 1, "the shown picture's raster");
      t.rasters[0]!.resolve(raster("/src/hero.svg", BOX.width, BOX.height));
      await until(() => t.events.length === 1, "the shown picture");

      t.send(372, [boxChange(t)], undefined, 2, { settledBy: [exchange] });
      await until(() => t.rasters.length === 2, "the settled size's raster");
      await until(() => t.events.length === 2, "the first beat after the time limit");

      const sent = performance.now();
      t.send(374, [{ id: null, method: "ui/showing", params: { changes: { exchange: 1 } } }], undefined, 2);
      await until(() => t.events.length === 3, "the resize");
      expect(performance.now() - sent).toBeLessThan(750);
      expect(t.rasters).toHaveLength(2);

      const sentHeld = performance.now();
      t.send(
        376,
        [{ id: "held-text", method: "ui/write-text", params: { target: "dialogue", instructions: [{ text: "Come on.", speed: 1 }], instant: true } }],
        undefined,
        2,
      );
      await until(() => t.events.length === 4, "the held text beat on the same line");
      expect(performance.now() - sentHeld).toBeLessThan(750);
      expect(t.rasters).toHaveLength(2);
    } finally {
      removeCss();
    }
  });

  test("dispose during the wait and a reconcile after the beat let go of the settled drawings, their pins and their sources", async () => {
    const t = await setup();
    styledBox(t);
    t.send(198, [shownIn(t, ".other")]);
    await until(() => t.events.length === 1, "the box shown");
    const holder = t.idOf(".other");
    const boxArt = (name: string, src: string) => ({ id: `art-${name}`, method: "ui/write-image", params: { ...show("other", name, src), elements: [holder] } });

    t.send(200, [boxChange(t)], undefined, 2, { settledBy: [exchange], settledPictures: [boxArt("box:header.on", "/src/box-header.svg")] });
    await until(() => t.rasters.length === 1, "the settled box picture's raster");
    expect(t.laterLayers().length).toBeGreaterThan(0);
    expect(pendingBeatImageSrcs(t.h.overlay)).toContain("/src/box-header.svg");

    t.rasters[0]!.resolve(raster("/src/box-header.svg", BOX.width, BOX.height));
    await until(() => t.events.length === 2, "the first beat");
    expect(t.laterLayers()).toHaveLength(0);
    expect(t.pins()).toBe(1);
    expect(pendingBeatImageSrcs(t.h.overlay)).toContain("/src/box-header.svg");

    t.h.ui.onReceiveNotification(BeginReconcileMessage.type.notification({ content: true }));
    expect(t.pins()).toBe(0);
    expect(pendingBeatImageSrcs(t.h.overlay)).toEqual([]);

    t.send(202, [boxChange(t)], undefined, 3, { settledBy: [exchange], settledPictures: [boxArt("box:header.on", "/src/box-header-2.svg")] });
    await until(() => t.rasters.length === 2, "the second settled box picture's raster");
    expect(t.laterLayers().length).toBeGreaterThan(0);
    t.h.ui.onDispose();
    expect(t.laterLayers()).toHaveLength(0);
    expect(t.pins()).toBe(0);
    expect(pendingBeatImageSrcs(t.h.overlay)).toEqual([]);
  });
});
