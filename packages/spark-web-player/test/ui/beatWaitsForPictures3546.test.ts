import { afterEach, describe, expect, test, vi } from "vitest";
import type { LayeredPicture, WriteImageParams } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { pictureViewOf } from "../../../spark-dom/src/utils/placePicture";
import { pendingBeatImageSrcs } from "../../src/app/managers/UIManager";
import { MorphLayer, MorphPlayback, type PictureBitmap, type PictureCanvasContext } from "../../src/app/morph/MorphPlayback";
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

const show = (target: string, name: string, src: string): WriteImageParams => ({
  target,
  instant: false,
  instructions: [{ control: "show", content: { background: `url("${src}")`, imageNames: name, srcs: [src], pictures: [picture(name, src)] } }],
});

interface Asked {
  src: string;
  width: number;
  height: number;
  resolve: (raster: SvgLayerRaster | undefined) => void;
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
  sheet.textContent = `.instance { width: ${BOX.width}px !important; height: ${BOX.height}px !important; background-size: 100% 100% !important; background-position: 0% 0% !important; background-repeat: no-repeat !important; } [style*="display: none"] .instance { width: auto !important; height: auto !important; }`;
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
  const playback = MorphPlayback.for(h.overlay);
  playback.configure({
    requestFrame: (callback) => win.setTimeout(() => callback(win.performance.now()), 16) as unknown as number,
    cancelFrame: (handle) => win.clearTimeout(handle),
    pictureCanvas: () => ({ globalAlpha: 1, imageSmoothingEnabled: true, setTransform: () => {}, clearRect: () => {}, drawImage: () => {} }) as PictureCanvasContext,
    loadPicture: async (src) => vector(src),
    rasterizeSvgLayer: (source, _natural, w, hgt) =>
      new Promise((resolve) => rasters.push({ width: w, height: hgt, src: (source as unknown as { src?: string }).src ?? "svg", resolve })),
  });
  playback.placeholders = true;
  playback.reportStill = vi.fn();
  const ui = h.ui as unknown as { applyBeat: (...args: unknown[]) => void; _drawTimeout: number };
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
  const pending = () => (h.overlay as HTMLElement & { __sdBeat?: unknown }).__sdBeat !== undefined;
  const spanOf = (target: string) => (Array.from(h.overlay.querySelectorAll(`.${target} > .image > .instance`)) as HTMLElement[]).at(-1);
  cleanup = () => {
    h.ui.onDispose();
    if (width) Object.defineProperty(proto, "offsetWidth", width);
    else delete (proto as unknown as Record<string, unknown>)["offsetWidth"];
    if (height) Object.defineProperty(proto, "offsetHeight", height);
    else delete (proto as unknown as Record<string, unknown>)["offsetHeight"];
    if (rect) Object.defineProperty(proto, "getBoundingClientRect", rect);
  };
  const frame = () => (h.overlay.ownerDocument.querySelector("iframe[aria-hidden='true']") as HTMLIFrameElement).contentDocument!;
  const laterLayers = () =>
    [...(playback as unknown as { layers: Set<{ span: HTMLElement; active: boolean }> }).layers].filter((layer) => layer.span.ownerDocument !== h.overlay.ownerDocument && layer.active);
  const pins = () => (h.ui as unknown as { _pins: unknown[] })._pins.length;
  return { h, ui, playback, events, rasters, send, idOf, pending, spanOf, frame, laterLayers, pins };
}

type T = Awaited<ReturnType<typeof setup>>;

const resolveRaster = (asked: Asked) => {
  const made = raster(asked.src, asked.width, asked.height);
  asked.resolve(made);
  return made;
};

const boxChange = (t: T) => ({ method: "ui/update", params: { element: t.idOf(".dialogue"), attributes: { class: "dialogue speaking" }, breakpoints: {} } });

const portrait = { id: "portrait-write", method: "ui/write-image", params: show("sigil", "mia", "/src/mia.svg") };

describe("a beat that changes the box waits for the pictures its line shows in a later beat (#3546)", () => {
  test("the box change fires only once the later picture is drawn, and the later beat then fires without drawing it again", async () => {
    const t = await setup();
    t.send(10, [boxChange(t)], [portrait]);
    await until(() => t.rasters.length === 1 || t.events.length > 0, "the later picture's raster");
    await flushMicrotasks(20);
    expect(t.events).toEqual([]);
    expect(t.pending()).toBe(true);
    expect(t.h.overlay.querySelector(".dialogue")?.classList.contains("speaking")).toBe(false);
    expect(t.spanOf("sigil")).toBeUndefined();

    resolveRaster(t.rasters[0]!);
    await until(() => t.events.length === 1, "the box change");
    expect(t.events).toEqual(["applied 10"]);
    expect(t.h.overlay.querySelector(".dialogue")?.classList.contains("speaking")).toBe(true);
    expect(t.spanOf("sigil")).toBeUndefined();

    t.send(12, [portrait]);
    await until(() => t.events.length === 2, "the picture's beat");
    expect(t.events).toEqual(["applied 10", "applied 12"]);
    expect(t.rasters).toHaveLength(1);
    expect(t.spanOf("sigil")?.style.getPropertyValue("visibility")).toBe("");
  });

  test("the drawing time limit bounds the wait, and the later beat does not wait the limit out again", async () => {
    const t = await setup();
    t.ui._drawTimeout = 1.5;
    const changed = performance.now();
    t.send(20, [boxChange(t)], [portrait]);
    await until(() => t.rasters.length === 1 || t.events.length > 0, "the later picture's raster");
    expect(t.events).toEqual([]);
    await until(() => t.events.length === 1, "the box change after the time limit");
    expect(t.events).toEqual(["applied 20"]);
    expect(performance.now() - changed).toBeGreaterThanOrEqual(1400);

    const sent = performance.now();
    t.send(22, [portrait]);
    await until(() => t.events.length === 2, "the picture's beat");
    expect(performance.now() - sent).toBeLessThan(750);
  });

  test("a picture for an element the box change creates is drawn at that element before the box change fires", async () => {
    const t = await setup();
    const stage = t.idOf(".stage");
    t.send(
      30,
      [
        boxChange(t),
        { method: "ui/create", params: { parent: stage, element: "made-actor", type: "div", name: "actor", breakpoints: {} } },
        { method: "ui/create", params: { parent: "made-actor", element: "made-actor-image", type: "div", name: "image", breakpoints: {} } },
      ],
      [{ id: "actor-write", method: "ui/write-image", params: show("actor", "bunny", "/src/bunny.svg") }],
    );
    await until(() => t.rasters.length === 1 || t.events.length > 0, "the joining entry's raster");
    await flushMicrotasks(20);
    expect(t.events).toEqual([]);
    expect([t.rasters[0]!.width, t.rasters[0]!.height]).toEqual([BOX.width, BOX.height]);
    expect(t.h.overlay.querySelector(".actor")).toBeNull();

    resolveRaster(t.rasters[0]!);
    await until(() => t.events.length === 1, "the box change");
    expect(t.h.overlay.querySelector(".actor")).not.toBeNull();

    t.send(32, [{ id: "actor-write", method: "ui/write-image", params: show("actor", "bunny", "/src/bunny.svg") }]);
    await until(() => t.events.length === 2, "the picture's beat");
    expect(t.rasters).toHaveLength(1);
  });

  test("a beat that clears the box's words for a line whose new picture comes later keeps the old words until that picture is drawn", async () => {
    const t = await setup();
    const words = (text: string, held = false) => ({
      method: "ui/write-text",
      params: { target: "dialogue", instant: !held, instructions: [...text].map((letter) => ({ text: letter })), ...(held ? { held: true } : {}) },
    });
    const shown = () => (t.h.overlay.querySelector(".dialogue > .text")?.textContent ?? "").trim();
    t.send(40, [words("What?")]);
    await until(() => t.events.length === 1, "the first line");
    expect(shown()).toBe("What?");

    t.send(42, [words("Go?", true)], [portrait]);
    await until(() => t.rasters.length === 1 || t.events.length > 1, "the later picture's raster");
    await flushMicrotasks(20);
    expect(t.events).toEqual(["applied 40"]);
    expect(shown()).toBe("What?");

    resolveRaster(t.rasters[0]!);
    await until(() => t.events.length === 2, "the clearing beat");
    expect(shown()).not.toBe("What?");
  });

  test("a full drawing budget does not stop the box change from waiting, and the later beat still fires without drawing again", async () => {
    const t = await setup();
    t.playback.frameBudget = () => 0;
    t.send(50, [boxChange(t)], [portrait]);
    await until(() => t.rasters.length === 1 || t.events.length > 0, "the later picture's raster");
    await flushMicrotasks(20);
    expect(t.events).toEqual([]);
    resolveRaster(t.rasters[0]!);
    await until(() => t.events.length === 1, "the box change");
    t.send(52, [portrait]);
    await until(() => t.events.length === 2, "the picture's beat");
    expect(t.rasters).toHaveLength(1);
  });

  test("a box change that adds a stylesheet keeps that sheet in the measure frame while it waits for the later picture", async () => {
    const t = await setup();
    t.send(80, [{ id: "shown", method: "ui/write-image", params: show("other", "prev", "/src/prev.svg") }]);
    await until(() => t.rasters.length === 1, "the shown picture's raster");
    resolveRaster(t.rasters[0]!);
    await until(() => t.events.length === 1, "the shown picture");
    const css = ".sigil > .image > .instance { outline-width: 3px; }";
    t.send(82, [{ method: "ui/create", params: { parent: t.idOf(".stage"), element: "added-style", type: "style", name: "added-style", content: css, breakpoints: {} } }], [portrait]);
    await until(() => t.rasters.length === 2 || t.events.length > 1, "the later picture's raster");
    expect(t.pending()).toBe(true);
    expect(Array.from(t.frame().head.querySelectorAll("style")).some((sheet) => (sheet.textContent ?? "").includes("outline-width: 3px"))).toBe(true);
    resolveRaster(t.rasters[1]!);
    await until(() => t.events.length === 2, "the box change");
  });

  test("the later picture's sources stay pinned while the box change waits, and its rehearsal and layers leave once the box change fires", async () => {
    const t = await setup();
    t.send(90, [boxChange(t)], [portrait]);
    await until(() => t.rasters.length === 1, "the later picture's raster");
    expect(pendingBeatImageSrcs(t.h.overlay)).toEqual(["/src/mia.svg"]);
    expect(t.frame().body.querySelectorAll(".stage")).toHaveLength(1);
    expect(t.laterLayers()).toHaveLength(1);
    resolveRaster(t.rasters[0]!);
    await until(() => t.events.length === 1, "the box change");
    expect(t.frame().body.querySelectorAll(".stage")).toHaveLength(0);
    expect(t.laterLayers()).toHaveLength(0);
    expect(pendingBeatImageSrcs(t.h.overlay)).toEqual(["/src/mia.svg"]);
    t.send(92, [portrait]);
    await until(() => t.events.length === 2, "the picture's beat");
    expect(t.rasters).toHaveLength(1);
  });

  test("disposing the player while the box change waits lets go of the later picture's layers and rehearsal", async () => {
    const t = await setup();
    t.send(100, [boxChange(t)], [portrait]);
    await until(() => t.rasters.length === 1, "the later picture's raster");
    expect(t.laterLayers()).toHaveLength(1);
    const frame = t.frame();
    expect(frame.body.querySelectorAll(".stage")).toHaveLength(1);
    t.h.ui.onDispose();
    expect(t.laterLayers()).toHaveLength(0);
    expect(frame.body.querySelectorAll(".stage")).toHaveLength(0);
  });

  test("a settle beat after the box change's wait ran out does not wait the time limit again", async () => {
    const t = await setup();
    t.ui._drawTimeout = 1.5;
    t.send(120, [boxChange(t)], [portrait]);
    await until(() => t.rasters.length === 1 || t.events.length > 0, "the later picture's raster");
    await until(() => t.events.length === 1, "the box change after the time limit");
    const sent = performance.now();
    t.send(122, [{ id: "settle-write", method: "ui/write-image", params: { ...show("sigil", "mia", "/src/mia.svg"), instant: true } }]);
    await until(() => t.events.length === 2, "the settle beat");
    expect(performance.now() - sent).toBeLessThan(750);
  });

  test("two beats of one line that each wait for a picture keep both drawings for the beat that shows them", async () => {
    const t = await setup();
    const other = { id: "other-write", method: "ui/write-image", params: show("other", "bunny", "/src/bunny.svg") };
    t.send(130, [boxChange(t)], [portrait], 7);
    await until(() => t.rasters.length === 1, "mia's raster");
    resolveRaster(t.rasters[0]!);
    await until(() => t.events.length === 1, "the box change");
    t.send(131, [{ method: "ui/update", params: { element: t.idOf(".dialogue"), attributes: { class: "dialogue joined" }, breakpoints: {} } }], [other], 7);
    await until(() => t.rasters.length === 2, "bunny's raster");
    resolveRaster(t.rasters[1]!);
    await until(() => t.events.length === 2, "the joined beat");
    t.send(132, [portrait, other], undefined, 7);
    await until(() => t.events.length === 3, "the pictures' beat");
    expect(t.rasters).toHaveLength(2);
  });

  test("a picture whose wait ran out is not shown late by a beat after a reconcile", async () => {
    const t = await setup();
    t.ui._drawTimeout = 1.5;
    t.send(150, [boxChange(t)], [portrait]);
    await until(() => t.rasters.length === 1 || t.events.length > 0, "the later picture's raster");
    await until(() => t.events.length === 1, "the box change after the time limit");
    t.h.ui.beginReconcilePass();
    t.send(152, [portrait]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(t.events).toEqual(["applied 150"]);
    for (const asked of t.rasters) resolveRaster(asked);
    await until(() => t.events.length === 2, "the picture's beat once drawn");
  });

  test("a beat that adds a stylesheet and draws its own picture keeps that sheet for its own drawing when its waited-for picture has nowhere to draw", async () => {
    const t = await setup();
    const css = ".other > .image > .instance { outline-width: 4px; }";
    t.send(
      160,
      [
        { method: "ui/create", params: { parent: t.idOf(".stage"), element: "own-style", type: "style", name: "own-style", content: css, breakpoints: {} } },
        { id: "own-write", method: "ui/write-image", params: show("other", "prev", "/src/prev.svg") },
      ],
      [{ id: "ghost-write", method: "ui/write-image", params: show("ghost", "mia", "/src/mia.svg") }],
    );
    await until(() => t.rasters.length === 1 || t.events.length > 0, "the beat's own raster");
    expect(t.events).toEqual([]);
    expect(Array.from(t.frame().head.querySelectorAll("style")).some((sheet) => (sheet.textContent ?? "").includes("outline-width: 4px"))).toBe(true);
    resolveRaster(t.rasters[0]!);
    await until(() => t.events.length === 1, "the beat");
  });

  test("a beat that adds a stylesheet and draws its own picture keeps that sheet for its own drawing after its waited-for picture's rehearsal goes", async () => {
    const t = await setup();
    const css = ".other > .image > .instance { outline-width: 5px; }";
    const styled: boolean[] = [];
    const ui = t.h.ui as unknown as { holdPreparedAreas: () => void };
    const hold = ui.holdPreparedAreas.bind(t.h.ui);
    ui.holdPreparedAreas = () => {
      styled.push(Array.from(t.frame().head.querySelectorAll("style")).some((sheet) => (sheet.textContent ?? "").includes("outline-width: 5px")));
      hold();
    };
    t.send(
      170,
      [
        { method: "ui/create", params: { parent: t.idOf(".stage"), element: "own-style", type: "style", name: "own-style", content: css, breakpoints: {} } },
        { id: "own-write", method: "ui/write-image", params: show("other", "prev", "/src/prev.svg") },
      ],
      [portrait],
    );
    await until(() => t.rasters.length === 2 || t.events.length > 0, "both rasters");
    for (const asked of t.rasters) resolveRaster(asked);
    await until(() => t.events.length === 1, "the beat");
    expect(styled).toEqual([true]);
  });

  test("a beat that waits for two pictures keeps the second one's drawing when a beat shows only the first", async () => {
    const t = await setup();
    const other = { id: "other-write", method: "ui/write-image", params: show("other", "bunny", "/src/bunny.svg") };
    t.send(180, [boxChange(t)], [portrait, other]);
    await until(() => t.rasters.length === 2, "both rasters");
    for (const asked of t.rasters) resolveRaster(asked);
    await until(() => t.events.length === 1, "the box change");
    t.send(182, [portrait]);
    await until(() => t.events.length === 2, "the first picture's beat");
    t.send(184, [other]);
    await until(() => t.events.length === 3, "the second picture's beat");
    expect(t.rasters).toHaveLength(2);
  });

  test("a line skipped before its picture shows lets that picture's drawing go when the next line's waiting beat fires", async () => {
    const t = await setup();
    const other = { id: "other-write", method: "ui/write-image", params: show("other", "bunny", "/src/bunny.svg") };
    t.send(200, [boxChange(t)], [portrait], 1);
    await until(() => t.rasters.length === 1, "mia's raster");
    resolveRaster(t.rasters[0]!);
    await until(() => t.events.length === 1, "the first line's box change");
    t.send(210, [{ method: "ui/update", params: { element: t.idOf(".dialogue"), attributes: { class: "dialogue next" }, breakpoints: {} } }], [other], 2);
    await until(() => t.rasters.length === 2, "bunny's raster");
    resolveRaster(t.rasters[1]!);
    await until(() => t.events.length === 2, "the next line's box change");
    expect(t.pins()).toBe(1);
    t.send(212, [portrait]);
    await until(() => t.rasters.length === 3 || t.events.length > 2, "mia drawn again");
    expect(t.rasters.map((asked) => asked.src)).toEqual(["/src/mia.svg", "/src/bunny.svg", "/src/mia.svg"]);
    resolveRaster(t.rasters[2]!);
    await until(() => t.events.length === 3, "mia's beat");
  });

  test("a drawing the box change waited for is let go, pin and all, once the next line clears the picture it served", async () => {
    const t = await setup();
    t.send(60, [boxChange(t)], [portrait], 1);
    await until(() => t.rasters.length === 1, "mia's raster");
    const mia = resolveRaster(t.rasters[0]!);
    await until(() => t.events.length === 1, "the box change");
    t.send(62, [portrait], undefined, 1);
    await until(() => t.events.length === 2, "mia's beat");
    expect(t.pins()).toBe(1);
    t.send(64, [{ method: "ui/write-image", params: { target: "sigil", instant: true, instructions: [] } }], undefined, 2);
    await until(() => t.events.length === 3, "the next line's clear");
    await flushMicrotasks(20);
    expect(t.pins()).toBe(0);
    expect(pendingBeatImageSrcs(t.h.overlay)).toEqual([]);
    expect(mia.release).toHaveBeenCalled();
  });

  test("a pause longer than the drawing time limit between a line's two beats keeps the drawing for the later beat", async () => {
    const t = await setup();
    t.ui._drawTimeout = 0.3;
    t.send(140, [boxChange(t)], [portrait], 1);
    await until(() => t.rasters.length === 1, "the later picture's raster");
    resolveRaster(t.rasters[0]!);
    await until(() => t.events.length === 1, "the box change");
    t.h.ui.onPause();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    t.h.ui.onUnpause();
    t.send(142, [portrait], undefined, 1);
    await until(() => t.events.length === 2, "the picture's beat");
    expect(t.rasters).toHaveLength(1);
  });

  test("a line with no picture to wait for, after a waiting one, lets the waiting line's pin go", async () => {
    const t = await setup();
    t.send(220, [boxChange(t)], [portrait], 1);
    await until(() => t.rasters.length === 1, "mia's raster");
    resolveRaster(t.rasters[0]!);
    await until(() => t.events.length === 1, "the box change");
    t.send(222, [portrait], undefined, 1);
    await until(() => t.events.length === 2, "mia's beat");
    expect(t.pins()).toBe(1);
    t.send(230, [{ method: "ui/update", params: { element: t.idOf(".dialogue"), attributes: { class: "dialogue plain" }, breakpoints: {} } }], undefined, 2);
    await until(() => t.events.length === 3, "the next line");
    expect(t.pins()).toBe(0);
    expect(pendingBeatImageSrcs(t.h.overlay)).toEqual([]);
  });

  test("a step back, whose first beat carries a line number no pin holds, lets the pin go", async () => {
    const t = await setup();
    t.send(240, [boxChange(t)], [portrait], 4);
    await until(() => t.rasters.length === 1, "mia's raster");
    resolveRaster(t.rasters[0]!);
    await until(() => t.events.length === 1, "the box change");
    expect(t.pins()).toBe(1);
    t.send(244, [{ method: "ui/update", params: { element: t.idOf(".dialogue"), attributes: { class: "dialogue restored" }, breakpoints: {} } }], undefined, 9);
    await until(() => t.events.length === 2, "the first beat after the step back");
    expect(t.pins()).toBe(0);
    t.send(246, [portrait], undefined, 9);
    await until(() => t.rasters.length === 2 || t.events.length > 2, "mia drawn again");
    expect(t.rasters).toHaveLength(2);
    resolveRaster(t.rasters[1]!);
    await until(() => t.events.length === 3, "mia's beat");
  });

  test("a settle beat of the line uses its pinned drawing, and the next line's first beat lets the pin go", async () => {
    const t = await setup();
    t.send(110, [boxChange(t)], [portrait], 3);
    await until(() => t.rasters.length === 1, "the later picture's raster");
    resolveRaster(t.rasters[0]!);
    await until(() => t.events.length === 1, "the box change");
    t.send(112, [{ id: "settle-write", method: "ui/write-image", params: { ...show("sigil", "mia", "/src/mia.svg"), instant: true } }], undefined, 3);
    await until(() => t.events.length === 2, "the settle beat");
    expect(t.rasters).toHaveLength(1);
    expect(t.pins()).toBe(1);
    t.send(114, [{ method: "ui/update", params: { element: t.idOf(".dialogue"), attributes: { class: "dialogue after" }, breakpoints: {} } }], undefined, 4);
    await until(() => t.events.length === 3, "the next line");
    expect(t.pins()).toBe(0);
  });

  test("a beat showing a late picture and an on-time one marks only the late one late", async () => {
    const t = await setup();
    const overdue: string[] = [];
    const original = MorphLayer.prototype.overdue;
    MorphLayer.prototype.overdue = function (this: MorphLayer) {
      overdue.push(this.span.closest(".sigil") ? "sigil" : this.span.closest(".other") ? "other" : "?");
      return original.call(this);
    };
    try {
      t.ui._drawTimeout = 1.5;
      const other = { id: "other-write", method: "ui/write-image", params: show("other", "bunny", "/src/bunny.svg") };
      t.send(250, [boxChange(t)], [other], 5);
      await until(() => t.rasters.length === 1, "bunny's raster");
      await until(() => t.events.length === 1, "the box change after the time limit");
      overdue.length = 0;
      t.send(252, [portrait, other], undefined, 5);
      await until(() => t.rasters.some((asked) => asked.src === "/src/mia.svg"), "mia's raster");
      await new Promise((resolve) => setTimeout(resolve, 220));
      resolveRaster(t.rasters.find((asked) => asked.src === "/src/mia.svg")!);
      await until(() => t.events.length === 2, "the pictures' beat");
      expect(overdue).toEqual(["other"]);
    } finally {
      MorphLayer.prototype.overdue = original;
    }
  });

  test("a drawing still in progress when the wait runs out is kept, and shown on time, by the later beat once it lands", async () => {
    const t = await setup();
    const overdue: string[] = [];
    const original = MorphLayer.prototype.overdue;
    try {
      t.ui._drawTimeout = 1.5;
      t.send(190, [boxChange(t)], [portrait], 6);
      await until(() => t.rasters.length === 1 || t.events.length > 0, "the later picture's raster");
      await until(() => t.events.length === 1, "the box change after the time limit");
      resolveRaster(t.rasters[0]!);
      await flushMicrotasks(20);
      MorphLayer.prototype.overdue = function (this: MorphLayer) {
        overdue.push("later");
        return original.call(this);
      };
      t.send(192, [portrait], undefined, 6);
      await until(() => t.events.length === 2, "the picture's beat");
      expect(t.rasters).toHaveLength(1);
      expect(overdue).toEqual([]);
    } finally {
      MorphLayer.prototype.overdue = original;
    }
  });

  test("a beat that adds a stylesheet with its own media keeps that media for its own drawing after its waited-for picture's rehearsal goes", async () => {
    const t = await setup();
    const css = ".other > .image > .instance { outline-width: 8px; }";
    let observed: string | null | undefined;
    const ui = t.h.ui as unknown as { holdPreparedAreas: () => void };
    const hold = ui.holdPreparedAreas.bind(t.h.ui);
    ui.holdPreparedAreas = () => {
      const sheet = Array.from(t.frame().head.querySelectorAll("style")).find((candidate) => (candidate.textContent ?? "").includes("outline-width: 8px"));
      observed = sheet ? sheet.getAttribute("media") : undefined;
      hold();
    };
    t.send(
      260,
      [
        { method: "ui/create", params: { parent: t.idOf(".stage"), element: "media-style", type: "style", name: "media-style", content: css, attributes: { media: "(min-width: 1px)" }, breakpoints: {} } },
        { id: "own-write", method: "ui/write-image", params: show("other", "prev", "/src/prev.svg") },
      ],
      [portrait],
    );
    await until(() => t.rasters.length === 2 || t.events.length > 0, "both rasters");
    for (const asked of t.rasters) resolveRaster(asked);
    await until(() => t.events.length === 1, "the beat");
    expect(observed).toBe("(min-width: 1px)");
  });

  test("a beat that changes a stylesheet's media keeps the new media for its own drawing after its waited-for picture's rehearsal goes", async () => {
    const t = await setup();
    const css = ".other > .image > .instance { outline-width: 9px; }";
    t.send(270, [{ method: "ui/create", params: { parent: t.idOf(".stage"), element: "changed-style", type: "style", name: "changed-style", content: css, attributes: { media: "print" }, breakpoints: {} } }]);
    await until(() => t.events.length === 1, "the stylesheet");
    let observed: string | null | undefined;
    const ui = t.h.ui as unknown as { holdPreparedAreas: () => void };
    const hold = ui.holdPreparedAreas.bind(t.h.ui);
    ui.holdPreparedAreas = () => {
      const sheet = Array.from(t.frame().head.querySelectorAll("style")).find((candidate) => (candidate.textContent ?? "").includes("outline-width: 9px"));
      observed = sheet ? sheet.getAttribute("media") : undefined;
      hold();
    };
    t.send(
      272,
      [
        { method: "ui/update", params: { element: "changed-style", attributes: { media: "screen" }, breakpoints: {} } },
        { id: "own-write", method: "ui/write-image", params: show("other", "prev", "/src/prev.svg") },
      ],
      [portrait],
    );
    await until(() => t.rasters.length === 2 || t.events.length > 1, "both rasters");
    for (const asked of t.rasters) resolveRaster(asked);
    await until(() => t.events.length === 2, "the beat");
    expect(observed).toBe("screen");
  });

  test("a beat whose waited-for picture's rehearsal fails keeps its own stylesheet for its own drawing", async () => {
    const t = await setup();
    const css = ".other > .image > .instance { outline-width: 7px; }";
    const ui = t.h.ui as unknown as { rehearse: (...args: unknown[]) => unknown };
    const rehearse = ui.rehearse.bind(t.h.ui);
    ui.rehearse = (...args: unknown[]) => {
      const made = rehearse(...args) as { replica: { dispose: () => void } } | undefined;
      if ((args[2] as { id?: unknown }[]).some((op) => op.id === portrait.id)) {
        made?.replica.dispose();
        return undefined;
      }
      return made;
    };
    t.send(
      280,
      [
        { method: "ui/create", params: { parent: t.idOf(".stage"), element: "failing-style", type: "style", name: "failing-style", content: css, breakpoints: {} } },
        { id: "own-write", method: "ui/write-image", params: show("other", "prev", "/src/prev.svg") },
      ],
      [portrait],
    );
    await until(() => t.rasters.length === 1 || t.events.length > 0, "the beat's own raster");
    expect(t.events).toEqual([]);
    expect(Array.from(t.frame().head.querySelectorAll("style")).some((sheet) => (sheet.textContent ?? "").includes("outline-width: 7px"))).toBe(true);
    resolveRaster(t.rasters[0]!);
    await until(() => t.events.length === 1, "the beat");
  });

  test("a veiled later beat does not mark late a waited-for drawing that lands from the cache", async () => {
    const t = await setup();
    for (const target of [".sigil", ".other"]) (t.h.overlay.querySelector(target) as HTMLElement).style.removeProperty("display");
    const overdue: string[] = [];
    const original = MorphLayer.prototype.overdue;
    try {
      t.ui._drawTimeout = 0.25;
      t.send(300, [boxChange(t)], [portrait], 5);
      await until(() => t.rasters.length === 1, "mia's raster");
      await until(() => t.events.length === 1, "the box change after the time limit");
      resolveRaster(t.rasters[0]!);
      await flushMicrotasks(20);
      MorphLayer.prototype.overdue = function (this: MorphLayer) {
        overdue.push(this.span.closest(".sigil") ? "sigil" : "?");
        return original.call(this);
      };
      (t.h.ui as unknown as { rehearse: () => undefined }).rehearse = () => undefined;
      let veiled = false;
      const apply = t.ui.applyBeat;
      t.ui.applyBeat = (...args: unknown[]) => {
        apply(...args);
        veiled ||= (t.h.ui as unknown as { _veil?: unknown })._veil !== undefined;
      };
      t.send(302, [portrait], undefined, 5);
      await until(() => t.events.length === 2, "the veiled picture beat");
      expect(veiled).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(t.rasters).toHaveLength(1);
      expect(overdue).toEqual([]);
    } finally {
      MorphLayer.prototype.overdue = original;
    }
  });

  test("a veiled later beat marks its late picture late after the grace, and its other pictures not at all", async () => {
    const t = await setup();
    for (const target of [".sigil", ".other"]) (t.h.overlay.querySelector(target) as HTMLElement).style.removeProperty("display");
    const overdue: string[] = [];
    const original = MorphLayer.prototype.overdue;
    try {
      t.ui._drawTimeout = 0.25;
      const other = { id: "other-write", method: "ui/write-image", params: show("other", "bunny", "/src/bunny.svg") };
      t.send(310, [boxChange(t)], [other], 6);
      await until(() => t.rasters.length === 1, "bunny's raster");
      await until(() => t.events.length === 1, "the box change after the time limit");
      MorphLayer.prototype.overdue = function (this: MorphLayer) {
        overdue.push(this.span.closest(".sigil") ? "sigil" : this.span.closest(".other") ? "other" : "?");
        return original.call(this);
      };
      (t.h.ui as unknown as { rehearse: () => undefined }).rehearse = () => undefined;
      t.ui._drawTimeout = 1.5;
      t.send(312, [portrait, other], undefined, 6);
      await until(() => t.events.length === 2, "the veiled pictures' beat");
      expect((t.h.ui as unknown as { _veil?: unknown })._veil).toBeDefined();
      expect(overdue).toEqual([]);
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(overdue).toEqual(["other"]);
    } finally {
      MorphLayer.prototype.overdue = original;
    }
  });

  test("a beat that begins a reconcile does not show a picture late, even one its line recorded late", async () => {
    const t = await setup();
    const overdue: string[] = [];
    const original = MorphLayer.prototype.overdue;
    try {
      t.ui._drawTimeout = 0.5;
      t.send(320, [boxChange(t)], [portrait], 7);
      await until(() => t.rasters.length === 1, "mia's raster");
      await until(() => t.events.length === 1, "the box change after the time limit");
      MorphLayer.prototype.overdue = function (this: MorphLayer) {
        overdue.push("sigil");
        return original.call(this);
      };
      t.h.ui.onReceiveNotification({
        jsonrpc: "2.0",
        method: "ui/beat",
        params: {
          messages: [{ jsonrpc: "2.0", method: "ui/reconcile-begin", params: {} }, { jsonrpc: "2.0", ...portrait }],
          line: 7,
          source: { uri: "file:///main.sd", range: { start: { line: 322, character: 0 }, end: { line: 322, character: 1 } } },
        },
      } as never);
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(overdue).toEqual([]);
    } finally {
      MorphLayer.prototype.overdue = original;
    }
  });

  test("a beat without a line number pins nothing and lets every pin go", async () => {
    const t = await setup();
    const other = { id: "other-write", method: "ui/write-image", params: show("other", "bunny", "/src/bunny.svg") };
    t.send(330, [boxChange(t)], [portrait], 8);
    await until(() => t.rasters.length === 1, "mia's raster");
    resolveRaster(t.rasters[0]!);
    await until(() => t.events.length === 1, "the numbered box change");
    expect(t.pins()).toBe(1);
    t.send(332, [{ method: "ui/update", params: { element: t.idOf(".dialogue"), attributes: { class: "dialogue plain" }, breakpoints: {} } }], undefined, null);
    await until(() => t.events.length === 2, "the beat without a number");
    expect(t.pins()).toBe(0);
    t.send(334, [boxChange(t)], [other], null);
    await until(() => t.rasters.length === 2, "bunny's raster");
    resolveRaster(t.rasters[1]!);
    await until(() => t.events.length === 3, "the waiting beat without a number");
    expect(t.pins()).toBe(0);
  });

  test("a beat that adds a stylesheet and waits for a picture leaves no copy of that sheet in the measure frame once the sheet is gone", async () => {
    const t = await setup();
    const css = ".other > .image > .instance { outline-width: 5px; }";
    const copies = () => Array.from(t.frame().head.querySelectorAll("style")).filter((sheet) => (sheet.textContent ?? "").includes("outline-width: 5px")).length;
    t.send(
      340,
      [
        { method: "ui/create", params: { parent: t.idOf(".stage"), element: "own-style", type: "style", name: "own-style", content: css, breakpoints: {} } },
        { id: "own-write", method: "ui/write-image", params: show("other", "prev", "/src/prev.svg") },
      ],
      [portrait],
      1,
    );
    await until(() => t.rasters.length === 2 || t.events.length > 0, "both rasters");
    expect(copies()).toBeLessThanOrEqual(1);
    for (const asked of t.rasters) resolveRaster(asked);
    await until(() => t.events.length === 1, "the beat");
    expect(copies()).toBe(0);
    t.send(342, [{ method: "ui/destroy", params: { element: "own-style" } }], undefined, 2);
    await until(() => t.events.length === 2, "the sheet's removal");
    t.send(344, [{ id: "sync-write", method: "ui/write-image", params: show("sigil", "mia2", "/src/mia2.svg") }], undefined, 3);
    await until(() => t.rasters.length === 3, "the next picture's raster");
    expect(copies()).toBe(0);
    resolveRaster(t.rasters[2]!);
    await until(() => t.events.length === 3, "the next picture's beat");
  });

  test("a beat whose line settles on another layout waits for the box picture that layout's style gives, drawn there, and the box's later write finds it drawn", async () => {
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
    t.send(350, [boxChange(t)], undefined, 1, {
      settledBy: [{ method: "ui/showing", params: { changes: { exchange: 1 }, reset: true } }],
      settledPictures: [boxArt("box:plain", "/src/box-plain.svg"), boxArt("box:header.on", "/src/box-header.svg")],
    });
    await until(() => t.rasters.length === 1 || t.events.length > 0, "the settled box picture's raster");
    await flushMicrotasks(20);
    expect(t.events).toEqual([]);
    expect(pendingBeatImageSrcs(t.h.overlay)).toContain("/src/box-header.svg");
    expect(t.rasters.map((asked) => [asked.src, asked.width, asked.height])).toEqual([["/src/box-header.svg", BOX.width, BOX.height]]);

    resolveRaster(t.rasters[0]!);
    await until(() => t.events.length === 1, "the beat that changes the box");
    expect(t.events).toEqual(["applied 350"]);

    t.send(352, [boxArt("box:header.on", "/src/box-header.svg")]);
    await until(() => t.events.length === 2, "the box's picture write");
    expect(t.rasters).toHaveLength(1);
  });

  test("a beat whose line settles on a layout that resizes a shown picture waits for that picture drawn at its settled size, and the resize then finds it drawn", async () => {
    const t = await setup();
    const restore = widenInExchange(t);
    try {
      t.send(360, [{ id: "shown-write", method: "ui/write-image", params: show("sigil", "mia", "/src/mia.svg") }]);
      await until(() => t.rasters.length === 1, "the shown picture's raster");
      resolveRaster(t.rasters[0]!);
      await until(() => t.events.length === 1, "the shown picture");
      expect(t.rasters.map((asked) => [asked.width, asked.height])).toEqual([[BOX.width, BOX.height]]);

      t.send(362, [boxChange(t)], undefined, 2, { settledBy: [{ method: "ui/showing", params: { changes: { exchange: 1 }, reset: true } }] });
      await until(() => t.rasters.length === 2 || t.events.length > 1, "the settled size's raster");
      await flushMicrotasks(20);
      expect(t.events).toEqual(["applied 360"]);
      expect(t.rasters.map((asked) => [asked.width, asked.height])).toEqual([
        [BOX.width, BOX.height],
        [BOX.width * 1.5, BOX.height],
      ]);
      resolveRaster(t.rasters[1]!);
      await until(() => t.events.length === 2, "the beat that changes the box");

      t.send(364, [{ id: null, method: "ui/showing", params: { changes: { exchange: 1 } } }], undefined, 2);
      await until(() => t.events.length === 3, "the beat that resizes the picture");
      await flushMicrotasks(40);
      expect(t.h.overlay.getAttribute("data-showing")).toBe("exchange");
      expect(t.rasters).toHaveLength(2);
      expect(t.spanOf("sigil")?.style.getPropertyValue("visibility")).toBe("");
    } finally {
      restore();
    }
  });

  test("when the wait for a picture the settled layout resizes runs out, the resize marks it late after the grace instead of waiting the limit out again", async () => {
    const t = await setup();
    const restore = widenInExchange(t);
    try {
      t.ui._drawTimeout = 1.5;
      t.send(370, [{ id: "shown-write", method: "ui/write-image", params: show("sigil", "mia", "/src/mia.svg") }]);
      await until(() => t.rasters.length === 1, "the shown picture's raster");
      resolveRaster(t.rasters[0]!);
      await until(() => t.events.length === 1, "the shown picture");

      t.send(372, [boxChange(t)], undefined, 2, { settledBy: [{ method: "ui/showing", params: { changes: { exchange: 1 }, reset: true } }] });
      await until(() => t.rasters.length === 2, "the settled size's raster");
      await until(() => t.events.length === 2, "the box change after the time limit");

      const sent = performance.now();
      t.send(374, [{ id: null, method: "ui/showing", params: { changes: { exchange: 1 } } }], undefined, 2);
      await until(() => t.events.length === 3, "the beat that resizes the picture");
      expect(performance.now() - sent).toBeLessThan(750);
      expect(t.rasters).toHaveLength(2);
    } finally {
      restore();
    }
  });
});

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
