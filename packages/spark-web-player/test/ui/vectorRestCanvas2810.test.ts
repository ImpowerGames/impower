import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createMorphHost, layeredMorphSource } from "@impower/sparkdown/src/morph/hosts";
import { buildMorphRecipe, serializeMorphRecipe } from "@impower/sparkdown/src/morph/recipe";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { talk, talkingPortrait } from "@impower/sparkdown/test/morph/fixtures";
import type { MorphImageContent } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import type { LayeredPicture, WriteImageParams } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import type { Animation } from "@impower/spark-engine/src/game/modules/ui/types/Animation";
import { pictureViewOf, scheduleTravel } from "../../../spark-dom/src/utils/placePicture";
import { MorphPlayback, type PictureBitmap, type PictureCanvasContext } from "../../src/app/morph/MorphPlayback";
import { MeasureFrame } from "../../src/app/utils/replicate";
import type { SvgLayerRaster } from "../../src/app/morph/svgLayerFile";
import { createDOMHarness, flushMicrotasks, untilShown } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const SOURCE = `layout main {
  stage {
    backdrop #clear {
      image
    }
    sigil #clear {
      image
    }
    badge #clear {
      image
    }
  }
  textbox {
    dialogue #clear {
      text
    }
    action #clear {
      text
    }
  }
}

scene start
  Nothing yet.
end
`;

const BOX = { width: 400, height: 225 };
const STYLE_SCALE = 1.5;
const DPR = 2;

const SVG = { text: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"/>', viewBox: true };

const vector = (src: string): PictureBitmap => ({ image: { src } as never, width: 160, height: 90, vector: { ...SVG, src } as never });
const bitmap = (src: string): PictureBitmap => ({ image: { src } as never, width: 160, height: 90 });

const picture = (name: string, srcs: string[], vectorPicture = true): LayeredPicture => ({
  layer: 0,
  span: srcs.length,
  name,
  ...(vectorPicture ? { vector: true as const } : {}),
  files: srcs.map((src) => ({ src, name: src.slice(src.lastIndexOf("/") + 1) })),
});

const show = (
  target: string,
  name: string,
  srcs: string[],
  options: { framing?: { x: number; y: number; zoom: number }; enter?: Animation; vector?: boolean } = {},
): WriteImageParams => ({
  target,
  instant: false,
  instructions: [
    {
      control: "show",
      ...(options.framing ? { framing: options.framing } : {}),
      content: {
        background: [...srcs].reverse().map((src) => `url("${src}")`).join(", "),
        imageNames: name,
        srcs,
        pictures: [picture(name, srcs, options.vector ?? true)],
        ...(options.enter ? { enterAnimations: [options.enter] } : {}),
      },
    },
  ],
});

const grow: Animation = {
  $type: "animation",
  $name: "grow",
  target: { $type: "layer", $name: "self" },
  keyframes: [{ scale: "1" }, { scale: "1.25" }],
  timing: { duration: "0.4s" },
} as unknown as Animation;

interface Deferred {
  width: number;
  height: number;
  src: string;
  resolve: (raster: SvgLayerRaster | undefined) => void;
}

const raster = (src: string, width: number, height: number): SvgLayerRaster => ({ image: { src: `raster ${src} ${width}x${height}` } as never, release: vi.fn() });

let cleanup: (() => void) | undefined;

const clearBeatEntries = () => {
  for (const entry of [...performance.getEntriesByType("mark"), ...performance.getEntriesByType("measure")]) {
    if (entry.name.startsWith("beat ")) {
      performance.clearMarks(entry.name);
      performance.clearMeasures(entry.name);
    }
  }
};

beforeEach(clearBeatEntries);

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  clearBeatEntries();
});

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 2000; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

async function setup(
  options: {
    placeholders?: boolean;
    holdRasters?: boolean;
    refuse?: (src: string) => boolean;
    load?: (src: string) => Promise<PictureBitmap | undefined>;
    stretch?: { x: number; y: number };
    stretchOf?: (el: HTMLElement) => { x: number; y: number } | undefined;
    timed?: boolean;
  } = {},
) {
  const stretch = options.stretch ?? { x: STYLE_SCALE, y: STYLE_SCALE };
  const h = createDOMHarness(SOURCE, 0, { compose: true });
  await h.ready;
  await h.rerender(SOURCE, 0);
  await untilShown(h.overlay);
  const win = h.overlay.ownerDocument.defaultView as Window & typeof globalThis;
  const effect = (win as unknown as { KeyframeEffect: { prototype: Record<string, unknown> } }).KeyframeEffect.prototype;
  effect["getTiming"] ??= () => ({ delay: 0, duration: 0 });
  effect["getComputedTiming"] ??= () => ({ progress: 0, endTime: 0 });
  effect["setKeyframes"] ??= () => {};
  const untimed = effect["getTiming"];
  const clocks: [Document, PropertyDescriptor | undefined][] = [];
  if (options.timed) {
    effect["getTiming"] = function (this: { options?: EffectTiming }) {
      return { delay: Number(this.options?.delay ?? 0), duration: Number(this.options?.duration ?? 0) };
    };
    for (const doc of [win.document, MeasureFrame.for(h.overlay).document]) {
      clocks.push([doc, Object.getOwnPropertyDescriptor(doc, "timeline")]);
      Object.defineProperty(doc, "timeline", { configurable: true, value: { get currentTime() { return win.performance.now(); } } });
    }
  }
  Object.defineProperty(win, "devicePixelRatio", { configurable: true, value: DPR });
  const sheet = win.document.createElement("style");
  sheet.textContent = `.instance { width: ${BOX.width}px !important; height: ${BOX.height}px !important; background-size: 100% 100% !important; background-position: 0% 0% !important; background-repeat: no-repeat !important; } [style*="display: none"] .instance { width: auto !important; height: auto !important; } .sigil.wide .instance { width: 800px !important; height: 450px !important; } .sigil.half .instance { background-size: 50% 50% !important; } .plaque.wide .instance { width: 800px !important; height: 450px !important; } .backdrop.expanded ~ .sigil .instance { width: 800px !important; height: 450px !important; } .sigil.big .instance { width: 800px !important; height: 450px !important; } .stage > .backdrop[style*="position: absolute"] ~ .sigil .instance { width: 800px !important; height: 450px !important; } .stage > .sigil:first-child .instance { width: 800px !important; height: 450px !important; } .badge.wide .instance { width: 800px !important; height: 450px !important; } .badge.mid .instance:not(.framed) { width: 600px !important; height: 300px !important; } .badge .instance.framed { width: 800px !important; height: 450px !important; } .stage:has(.badge .instance.framed) .sigil.linked .instance { width: 800px !important; height: 450px !important; } .stage:has(.sigil .instance.framed) .badge .instance.framed { width: 1000px !important; height: 500px !important; } .dialogue > .text:not(:empty) ~ .plate .instance { width: 800px !important; height: 450px !important; } .stage > .badge:first-child .instance { width: 800px !important; height: 450px !important; } .stage > .fitted .instance:not(:has(> img.object[style*="aspect-ratio"])) { width: 0px !important; } .stage > .fitted .instance:has(> img.object[style*="aspect-ratio"]) { width: 600px !important; height: 300px !important; }`;
  win.document.head.appendChild(sheet);
  const proto = win.HTMLElement.prototype as HTMLElement;
  const laidOut = (el: HTMLElement) => {
    for (let at: HTMLElement | null = el; at; at = at.parentElement) if (at.style.getPropertyValue("display") === "none") return false;
    return el.classList.contains("instance");
  };
  const width = Object.getOwnPropertyDescriptor(proto, "offsetWidth");
  const rect = Object.getOwnPropertyDescriptor(proto, "getBoundingClientRect");
  Object.defineProperty(proto, "offsetWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return laidOut(this) ? BOX.width : 0;
    },
  });
  const height = Object.getOwnPropertyDescriptor(proto, "offsetHeight");
  Object.defineProperty(proto, "offsetHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return laidOut(this) ? BOX.height : 0;
    },
  });
  Object.defineProperty(proto, "getBoundingClientRect", {
    configurable: true,
    value(this: HTMLElement) {
      const zoom = laidOut(this) ? pictureViewOf(this).zoom : 0;
      const factor = options.stretchOf?.(this) ?? stretch;
      const across = BOX.width * factor.x * zoom;
      const down = BOX.height * factor.y * zoom;
      return { x: 0, y: 0, left: 0, top: 0, right: across, bottom: down, width: across, height: down, toJSON() {} };
    },
  });
  const events: string[] = [];
  const paints: { canvas: HTMLCanvasElement; width: number; height: number; draws: string[]; at: number }[] = [];
  const rasters: Deferred[] = [];
  const playback = MorphPlayback.for(h.overlay);
  playback.configure({
    requestFrame: (callback) => win.setTimeout(() => callback(win.performance.now()), 16) as unknown as number,
    cancelFrame: (handle) => win.clearTimeout(handle),
    pictureCanvas: (canvas) => {
      const context: PictureCanvasContext = {
        globalAlpha: 1,
        imageSmoothingEnabled: true,
        setTransform: () => {},
        clearRect: () => {
          paints.push({ canvas, width: canvas.width, height: canvas.height, draws: [], at: performance.now() });
          events.push(`paint ${canvas.width}x${canvas.height}`);
        },
        drawImage(image, _x, _y, w, h) {
          paints.at(-1)?.draws.push(`${(image as unknown as { src: string }).src} @${w}x${h}`);
        },
      };
      return context;
    },
    loadPicture: options.load ?? (async (src) => (src.endsWith(".svg") ? vector(src) : bitmap(src))),
    rasterizeSvgLayer: (source, _natural, w, h) => {
      const src = (source as unknown as { src?: string }).src ?? "svg";
      if (options.refuse?.(src)) return Promise.resolve(undefined);
      if (!options.holdRasters) return Promise.resolve(raster(src, w, h));
      return new Promise((resolve) => rasters.push({ width: w, height: h, src, resolve }));
    },
  });
  playback.placeholders = options.placeholders ?? true;
  const reports = vi.fn();
  playback.reportStill = reports;
  const ui = h.ui as unknown as { applyBeat: (...args: unknown[]) => void };
  const apply = ui.applyBeat.bind(h.ui);
  ui.applyBeat = (...args: unknown[]) => {
    events.push("applied");
    apply(...args);
  };
  let id = 0;
  const beat = (writes: WriteImageParams[], line = 20, before: { method: string; params: unknown }[] = []) => {
    h.ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "ui/beat",
      params: {
        messages: [
          ...before.map((message) => ({ jsonrpc: "2.0", id: `op-${++id}`, ...message })),
          ...writes.map((params) => ({ jsonrpc: "2.0", id: `write-${++id}`, method: "ui/write-image", params })),
        ],
        source: { uri: "file:///main.sd", range: { start: { line, character: 0 }, end: { line, character: 1 } } },
      },
    } as never);
  };
  const spanOf = (target: string) => (Array.from(h.overlay.querySelectorAll(`.${target} > .image > .instance`)) as HTMLElement[]).at(-1);
  const shadowOf = (target: string) => spanOf(target)?.querySelector(":scope > span.morph")?.shadowRoot ?? null;
  const pending = () => (h.overlay as HTMLElement & { __sdBeat?: unknown }).__sdBeat !== undefined;
  cleanup = () => {
    h.ui.onDispose();
    effect["getTiming"] = untimed;
    for (const [doc, timeline] of clocks) {
      if (timeline) Object.defineProperty(doc, "timeline", timeline);
      else delete (doc as unknown as Record<string, unknown>)["timeline"];
    }
    if (width) Object.defineProperty(proto, "offsetWidth", width);
    else delete (proto as unknown as Record<string, unknown>)["offsetWidth"];
    if (height) Object.defineProperty(proto, "offsetHeight", height);
    else delete (proto as unknown as Record<string, unknown>)["offsetHeight"];
    if (rect) Object.defineProperty(proto, "getBoundingClientRect", rect);
  };
  return { h, win, events, paints, rasters, reports, beat, spanOf, shadowOf, pending, playback };
}

const marks = (line: number) =>
  Object.fromEntries(
    performance
      .getEntriesByType("mark")
      .filter((entry) => entry.name.includes(`main.sd:${line + 1} #`))
      .map((entry) => [entry.name.split(" ")[1], entry.startTime]),
  );

describe("a vector picture's rest pose is drawn on a canvas before its beat fires (#2810)", () => {
  test("it is painted once before the beat is applied, at its box, pixel ratio, framing at both ends of a move, style scale and scale keyframes, and not again when the move starts", async () => {
    const t = await setup();
    const lift = { ...grow, $name: "lift", keyframes: [{ transform: "scale(1)" }, { transform: "scale(1.2, 1.1)" }] } as unknown as Animation;
    t.beat([
      {
        ...show("backdrop", "dusk", ["/src/dusk.svg"], { framing: { x: 0.5, y: 0.5, zoom: 2 }, enter: grow }),
        instructions: [
          { ...show("backdrop", "dusk", ["/src/dusk.svg"], { framing: { x: 0.5, y: 0.5, zoom: 2 }, enter: grow }).instructions[0]!, targetAnimations: [lift] },
          { control: "animate", travel: { framing: { x: 0.5, y: 0.5, zoom: 3 }, timing: { delay: "0s", duration: "2s", easing: "linear" } } },
        ],
      },
    ]);
    await until(() => t.events.includes("applied"), "the beat");
    const width = Math.round(BOX.width * DPR * 3 * STYLE_SCALE * 1.25 * 1.2);
    const height = Math.round(BOX.height * DPR * 3 * STYLE_SCALE * 1.25 * 1.2);
    expect(t.events).toEqual([`paint ${width}x${height}`, "applied"]);
    expect(t.paints[0]!.draws).toEqual([`raster /src/dusk.svg ${width}x${height} @${width}x${height}`]);
    const span = t.spanOf("backdrop")!;
    expect(span.style.getPropertyValue("visibility")).toBe("");
    expect(span.style.getPropertyValue("background-image")).toBe("none");
    expect(t.shadowOf("backdrop")!.querySelectorAll("canvas")).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.events).toEqual([`paint ${width}x${height}`, "applied"]);
  });

  test("the beat is applied only after every canvas it shows is painted, and its ready mark follows the last paint", async () => {
    const waiting = new Map<string, (value: PictureBitmap) => void>();
    const t = await setup({
      holdRasters: true,
      load: (src) => (src.endsWith(".png") ? new Promise((resolve) => waiting.set(src, resolve)) : Promise.resolve(vector(src))),
    });
    t.beat(
      [
        show("backdrop", "dusk", ["/src/dusk.svg"]),
        show("sigil", "emblem", ["/src/emblem.svg"]),
        show("badge", "hall", ["/src/hall sky.png", "/src/hall towers.png"], { vector: false }),
      ],
      30,
    );
    await until(() => t.rasters.length === 2, "both rasters to be asked for");
    expect(t.pending()).toBe(true);
    t.rasters[0]!.resolve(raster(t.rasters[0]!.src, t.rasters[0]!.width, t.rasters[0]!.height));
    await flushMicrotasks(10);
    t.rasters[1]!.resolve(raster(t.rasters[1]!.src, t.rasters[1]!.width, t.rasters[1]!.height));
    await flushMicrotasks(10);
    expect(t.events.filter((event) => event.startsWith("paint"))).toHaveLength(2);
    expect(t.events).not.toContain("applied");
    expect(t.pending()).toBe(true);
    expect(marks(30)["ready"]).toBeUndefined();
    await until(() => waiting.size === 2, "the bitmap layer loads");
    for (const [src, resolve] of waiting) resolve(bitmap(src));
    await until(() => t.events.includes("applied"), "the beat");
    expect(t.events.at(-1)).toBe("applied");
    expect(t.events.filter((event) => event.startsWith("paint"))).toHaveLength(3);
    const entries = marks(30);
    expect(entries["ready"]).toBeGreaterThanOrEqual(Math.max(...t.paints.map((paint) => paint.at)));
    expect(entries["fired"]).toBeGreaterThanOrEqual(entries["ready"]!);
  });
});

describe("the beat's drawing barrier holds against what follows it, and sizes from the beat's own layout (#2810)", () => {
  test("a beat that arrives while an earlier beat waits for its drawing waits behind it, and each fires only once drawn", async () => {
    const t = await setup({ holdRasters: true });
    t.beat([show("backdrop", "dusk", ["/src/dusk.svg"])], 50);
    await until(() => t.rasters.length === 1, "the first raster");
    t.beat([show("sigil", "emblem", ["/src/emblem.svg"])], 52);
    await flushMicrotasks(20);
    expect(t.events).toEqual([]);
    expect(marks(52)["received"]).toBeDefined();
    const first = t.rasters[0]!;
    first.resolve(raster(first.src, first.width, first.height));
    await until(() => t.rasters.length === 2, "the second beat's raster");
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied"]);
    expect(t.spanOf("sigil")).toBeUndefined();
    const second = t.rasters[1]!;
    second.resolve(raster(second.src, second.width, second.height));
    await until(() => t.events.filter((event) => event === "applied").length === 2, "the second beat");
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied", `paint ${second.width}x${second.height}`, "applied"]);
  });

  test("a beat that arrives while an earlier beat waits for the picture of an element it creates waits too", async () => {
    const t = await setup({ holdRasters: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    t.beat([show("plaque", "emblem", ["/src/emblem.svg"])], 54, [
      { method: "ui/create", params: { parent: stage.__sdId, element: "made-plaque", type: "div", name: "plaque", breakpoints: {} } },
      { method: "ui/create", params: { parent: "made-plaque", element: "made-plaque-image", type: "div", name: "image", breakpoints: {} } },
    ]);
    await until(() => t.rasters.length === 1, "the first beat's raster");
    t.beat([show("backdrop", "dusk", ["/src/dusk.svg"])], 56);
    await flushMicrotasks(20);
    expect(t.h.overlay.querySelector(".plaque")).toBeNull();
    expect(t.events).toEqual([]);
    const asked = t.rasters[0]!;
    asked.resolve(raster(asked.src, asked.width, asked.height));
    await until(() => t.events.includes("applied"), "the first beat");
    expect((t.h.overlay.querySelector(".plaque") as HTMLElement).style.getPropertyValue("visibility")).toBe("");
    await until(() => t.rasters.length === 2, "the second beat's raster");
  });

  test("a beat that changes the target's picture styles before its write draws the picture with the new styles before it fires, and not again after", async () => {
    const t = await setup({ holdRasters: true });
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    sigil.className = "sigil half";
    t.beat([show("sigil", "emblem", ["/src/emblem.svg"])], 64, [{ method: "ui/update", params: { element: sigil.__sdId, attributes: { class: "sigil" }, breakpoints: {} } }]);
    await until(() => t.rasters.length === 1, "the raster");
    const asked = t.rasters[0]!;
    expect([asked.width, asked.height]).toEqual([Math.round(BOX.width * DPR * STYLE_SCALE), Math.round(BOX.height * DPR * STYLE_SCALE)]);
    asked.resolve(raster(asked.src, asked.width, asked.height));
    await until(() => t.events.includes("applied"), "the beat");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.events).toEqual([`paint ${asked.width}x${asked.height}`, "applied"]);
    expect(t.rasters).toHaveLength(1);
  });

  test("a style that magnifies the picture more in one direction draws it at the larger magnification", async () => {
    const t = await setup({ stretch: { x: 1, y: 2 } });
    t.beat([show("backdrop", "dusk", ["/src/dusk.svg"])], 66);
    await until(() => t.events.includes("applied"), "the beat");
    expect(t.events).toEqual([`paint ${BOX.width * DPR * 2}x${BOX.height * DPR * 2}`, "applied"]);
  });

  test("a UI message that arrives while a beat waits for its drawing applies it with its undrawn picture marked late, never as drawn", async () => {
    const t = await setup({ holdRasters: true, placeholders: true });
    t.beat([show("backdrop", "dusk", ["/src/dusk.svg"])], 58);
    await until(() => t.rasters.length === 1, "the raster");
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    await t.h.ui.onReceiveRequest({ jsonrpc: "2.0", id: "lone-update", method: "ui/update", params: { element: sigil.__sdId, style: { opacity: "0.5" }, breakpoints: {} } } as never);
    expect(t.events).toEqual(["applied"]);
    expect(t.shadowOf("backdrop")!.querySelector("[data-undrawn]")?.getAttribute("data-undrawn")).toBe("late");
    expect(t.reports).toHaveBeenCalledWith({ image: "dusk", file: "dusk.svg", reason: "late", placeholder: true });
  });

  test("a beat that widens the target before its write prepares the picture at the new size and paints it once", async () => {
    const t = await setup({ holdRasters: true });
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    t.beat([show("sigil", "emblem", ["/src/emblem.svg"])], 60, [{ method: "ui/update", params: { element: sigil.__sdId, attributes: { class: "sigil wide" }, breakpoints: {} } }]);
    await until(() => t.rasters.length === 1, "the raster");
    expect(sigil.className).toBe("sigil");
    const asked = t.rasters[0]!;
    expect([asked.width, asked.height]).toEqual([Math.round(800 * DPR * STYLE_SCALE), Math.round(450 * DPR * STYLE_SCALE)]);
    asked.resolve(raster(asked.src, asked.width, asked.height));
    await until(() => t.events.includes("applied"), "the beat");
    expect(sigil.className).toBe("sigil wide");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.events).toEqual([`paint ${asked.width}x${asked.height}`, "applied"]);
  });

  test("scale functions in one keyframe compose", async () => {
    const t = await setup();
    const twice = { ...grow, $name: "twice", keyframes: [{ transform: "scale(1)" }, { transform: "scale(2) scale(1.5)", scale: "1.1" }] } as unknown as Animation;
    t.beat([show("backdrop", "dusk", ["/src/dusk.svg"], { enter: twice })], 62);
    await until(() => t.events.includes("applied"), "the beat");
    const width = Math.round(BOX.width * DPR * STYLE_SCALE * 3.3);
    const height = Math.round(BOX.height * DPR * STYLE_SCALE * 3.3);
    expect(t.events).toEqual([`paint ${width}x${height}`, "applied"]);
  });
});

const plaque = (stage: string, style?: Record<string, string>) => [
  { method: "ui/create", params: { parent: stage, element: "made-plaque", type: "div", name: "plaque", ...(style ? { style } : {}), breakpoints: {} } },
  { method: "ui/create", params: { parent: "made-plaque", element: "made-plaque-image", type: "div", name: "image", breakpoints: {} } },
];

describe("a beat's created targets are made, measured and shown with the beat (#2810)", () => {
  test("a write to an existing target and one the beat creates waits for both pictures", async () => {
    const t = await setup({ holdRasters: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    t.beat([show("sigil", "emblem", ["/src/emblem.svg"])], 70, [
      { method: "ui/create", params: { parent: stage.__sdId, element: "made-sigil", type: "div", name: "sigil", breakpoints: {} } },
      { method: "ui/create", params: { parent: "made-sigil", element: "made-sigil-image", type: "div", name: "image", breakpoints: {} } },
    ]);
    await until(() => t.rasters.length === 1, "the raster both pictures share");
    await flushMicrotasks(20);
    expect(t.rasters).toHaveLength(1);
    expect(t.events.includes("applied")).toBe(false);
    expect(t.h.overlay.querySelectorAll(".sigil")).toHaveLength(1);
    t.rasters[0]!.resolve(raster(t.rasters[0]!.src, t.rasters[0]!.width, t.rasters[0]!.height));
    await until(() => t.events.includes("applied"), "the beat");
    expect(t.events.filter((event) => event.startsWith("paint"))).toHaveLength(2);
    expect(t.events.at(-1)).toBe("applied");
    expect(t.h.overlay.querySelectorAll(".sigil > .image > .instance")).toHaveLength(2);
  });

  test("a beat torn down before it fires leaves nothing of itself in the stage, beside it or in its measuring frame", async () => {
    const t = await setup({ holdRasters: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    const parent = t.h.overlay.parentElement!;
    const page = t.h.overlay.ownerDocument;
    const frames = () => Array.from(page.querySelectorAll("iframe"));
    const around = () => Array.from(parent.children).filter((el) => el !== t.h.overlay);
    const before = around();
    t.beat([show("plaque", "emblem", ["/src/emblem.svg"])], 72, plaque(stage.__sdId!));
    await until(() => t.rasters.length === 1, "the raster");
    expect(t.h.overlay.querySelector(".plaque")).toBeNull();
    expect(frames()).toHaveLength(1);
    const measuring = frames()[0]!;
    expect(measuring.contentDocument!.querySelector(".plaque")).not.toBeNull();
    t.h.ui.onDispose();
    expect(t.h.overlay.querySelector(".plaque")).toBeNull();
    expect(measuring.isConnected).toBe(false);
    expect(frames()).toHaveLength(0);
    expect(around()).toEqual(before);
  });

  test("a target the beat makes hidden in its own style stays hidden once the beat fires", async () => {
    const t = await setup();
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    t.beat([show("plaque", "emblem", ["/src/emblem.svg"])], 74, plaque(stage.__sdId!, { visibility: "hidden" }));
    await until(() => t.events.includes("applied"), "the beat");
    expect((t.h.overlay.querySelector(".plaque") as HTMLElement).style.getPropertyValue("visibility")).toBe("hidden");
  });

  test("a beat that repeats an existing element's create and creates a picture target under it leaves the existing element as it is while it waits", async () => {
    const t = await setup({ holdRasters: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    const holder = { method: "ui/create", params: { parent: stage.__sdId, element: "made-holder", type: "div", name: "holder", breakpoints: {} } };
    await t.h.ui.onReceiveRequest({ jsonrpc: "2.0", id: "holder", ...holder } as never);
    const made = t.h.overlay.querySelector(".holder") as HTMLElement;
    t.beat([show("plaque", "emblem", ["/src/emblem.svg"])], 98, [
      holder,
      { method: "ui/create", params: { parent: "made-holder", element: "made-plaque", type: "div", name: "plaque", breakpoints: {} } },
      { method: "ui/create", params: { parent: "made-plaque", element: "made-plaque-image", type: "div", name: "image", breakpoints: {} } },
    ]);
    await until(() => t.rasters.length === 1, "the raster");
    expect(t.events).toEqual([]);
    expect(made.style.getPropertyValue("visibility")).toBe("");
    expect(made.children).toHaveLength(0);
    expect(t.h.overlay.querySelector(".plaque")).toBeNull();
    t.rasters[0]!.resolve(raster(t.rasters[0]!.src, t.rasters[0]!.width, t.rasters[0]!.height));
    await until(() => t.events.includes("applied"), "the beat");
    expect(made.querySelector(".plaque > .image > .instance")).not.toBeNull();
  });

  test("a beat that creates the image element of an existing target waits for the picture written there", async () => {
    const t = await setup({ holdRasters: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    await t.h.ui.onReceiveRequest({
      jsonrpc: "2.0",
      id: "bare",
      method: "ui/create",
      params: { parent: stage.__sdId, element: "made-bare", type: "div", name: "bare", breakpoints: {} },
    } as never);
    t.beat([show("bare", "emblem", ["/src/emblem.svg"])], 100, [
      { method: "ui/create", params: { parent: "made-bare", element: "made-bare-image", type: "div", name: "image", breakpoints: {} } },
    ]);
    await until(() => t.rasters.length === 1, "the raster");
    await flushMicrotasks(20);
    expect(t.events).toEqual([]);
    expect(t.pending()).toBe(true);
    const asked = t.rasters[0]!;
    asked.resolve(raster(asked.src, asked.width, asked.height));
    await until(() => t.events.includes("applied"), "the beat");
    expect(t.events).toEqual([`paint ${asked.width}x${asked.height}`, "applied"]);
    expect((t.h.overlay.querySelector(".bare > .image") as HTMLElement).style.getPropertyValue("visibility")).toBe("");
  });

  test("a target the beat makes and then widens is drawn at its widened size", async () => {
    const t = await setup({ holdRasters: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    t.beat([show("plaque", "emblem", ["/src/emblem.svg"])], 76, [
      ...plaque(stage.__sdId!),
      { method: "ui/update", params: { element: "made-plaque", attributes: { class: "plaque wide" }, breakpoints: {} } },
    ]);
    await until(() => t.rasters.length === 1, "the raster");
    expect([t.rasters[0]!.width, t.rasters[0]!.height]).toEqual([Math.round(800 * DPR * STYLE_SCALE), Math.round(450 * DPR * STYLE_SCALE)]);
  });

  test("a target the beat makes and then scales up is drawn at its scaled size", async () => {
    const t = await setup({ holdRasters: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    const double = { ...grow, $name: "double", keyframes: [{ scale: "1" }, { scale: "2" }] } as unknown as Animation;
    t.beat([show("plaque", "emblem", ["/src/emblem.svg"])], 78, [
      ...plaque(stage.__sdId!),
      { method: "ui/animate", params: { effects: [{ element: "made-plaque", animations: [double] }] } },
    ]);
    await until(() => t.rasters.length === 1, "the raster");
    expect([t.rasters[0]!.width, t.rasters[0]!.height]).toEqual([Math.round(BOX.width * DPR * STYLE_SCALE * 2), Math.round(BOX.height * DPR * STYLE_SCALE * 2)]);
  });
});

const shown = async (t: Awaited<ReturnType<typeof setup>>, line: number) => {
  t.beat([show("sigil", "emblem", ["/src/emblem.svg"])], line);
  await until(() => t.rasters.length === 1, "the first raster");
  const first = t.rasters[0]!;
  first.resolve(raster(first.src, first.width, first.height));
  await until(() => t.events.includes("applied"), "the first beat");
  await new Promise((resolve) => setTimeout(resolve, 50));
  return { first, canvas: t.shadowOf("sigil")!.querySelector("canvas")! };
};

describe("a later beat that redraws a shown picture keeps it shown until the new drawing is ready (#2810)", () => {
  test("a beat that zooms a shown picture keeps its drawing on the canvas until the larger drawing is painted, then fires", async () => {
    const t = await setup({ holdRasters: true });
    const { first, canvas } = await shown(t, 90);
    t.beat(
      [
        {
          target: "sigil",
          instant: false,
          instructions: [{ control: "animate", travel: { framing: { x: 0.5, y: 0.5, zoom: 2 }, timing: { delay: "0s", duration: "1s", easing: "linear" } } }],
        } as never,
      ],
      92,
    );
    await until(() => t.rasters.length === 2, "the zoomed raster");
    await flushMicrotasks(20);
    const second = t.rasters[1]!;
    expect([second.width, second.height]).toEqual([first.width * 2, first.height * 2]);
    expect([canvas.width, canvas.height]).toEqual([first.width, first.height]);
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied"]);
    second.resolve(raster(second.src, second.width, second.height));
    await until(() => t.events.filter((event) => event === "applied").length === 2, "the zooming beat");
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied", `paint ${second.width}x${second.height}`, "applied"]);
    expect([canvas.width, canvas.height]).toEqual([second.width, second.height]);
  });

  test("a beat that widens a shown picture's target draws it at the new size before it fires, and shows it at that size as it fires", async () => {
    const t = await setup({ holdRasters: true });
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    const { first, canvas } = await shown(t, 94);
    t.beat([show("sigil", "emblem", ["/src/emblem.svg"])], 96, [{ method: "ui/update", params: { element: sigil.__sdId, attributes: { class: "sigil wide" }, breakpoints: {} } }]);
    await until(() => t.rasters.length === 2, "the wider raster");
    await flushMicrotasks(20);
    const second = t.rasters[1]!;
    expect([second.width, second.height]).toEqual([Math.round(800 * DPR * STYLE_SCALE), Math.round(450 * DPR * STYLE_SCALE)]);
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied"]);
    expect(sigil.className).toBe("sigil");
    expect([canvas.width, canvas.height]).toEqual([first.width, first.height]);
    second.resolve(raster(second.src, second.width, second.height));
    await until(() => t.events.filter((event) => event === "applied").length === 2, "the widening beat");
    expect(sigil.className).toBe("sigil wide");
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied", "applied", `paint ${second.width}x${second.height}`]);
    expect([canvas.width, canvas.height]).toEqual([second.width, second.height]);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.rasters).toHaveLength(2);
    expect(t.events.filter((event) => event.startsWith("paint"))).toHaveLength(2);
  });
});

describe("a beat that changes a shown picture's framing draws it at its new place before it fires (#2888)", () => {
  test("the picture is drawn at the box its new framing gives it before the beat fires, shown at that size as it fires, and not stretched or drawn again after", async () => {
    const t = await setup({ holdRasters: true });
    t.beat([show("badge", "emblem", ["/src/emblem.svg"])], 140);
    await until(() => t.rasters.length === 1, "the first raster");
    const first = t.rasters[0]!;
    first.resolve(raster(first.src, first.width, first.height));
    await until(() => t.events.includes("applied"), "the first beat");
    await new Promise((resolve) => setTimeout(resolve, 50));
    const span = t.spanOf("badge")!;
    const canvas = t.shadowOf("badge")!.querySelector("canvas")!;
    t.beat([show("badge", "emblem", ["/src/emblem.svg"], { framing: { x: 0, y: 0.5, zoom: 1 } })], 142);
    await until(() => t.rasters.length === 2, "the raster at the framed size");
    await flushMicrotasks(20);
    const second = t.rasters[1]!;
    expect([second.width, second.height]).toEqual([Math.round(800 * DPR * STYLE_SCALE), Math.round(450 * DPR * STYLE_SCALE)]);
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied"]);
    expect(span.classList.contains("framed")).toBe(false);
    expect(span.style.getPropertyValue("translate")).toBe("");
    expect([canvas.width, canvas.height]).toEqual([first.width, first.height]);
    second.resolve(raster(second.src, second.width, second.height));
    await until(() => t.events.filter((event) => event === "applied").length === 2, "the framing beat");
    expect(t.spanOf("badge")).toBe(span);
    expect(span.classList.contains("framed")).toBe(true);
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied", "applied", `paint ${second.width}x${second.height}`]);
    expect([canvas.width, canvas.height]).toEqual([second.width, second.height]);
    expect((canvas.parentElement!.getAttribute("style") ?? "").includes("width:800px;height:450px")).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.rasters).toHaveLength(2);
    expect(t.events.filter((event) => event.startsWith("paint"))).toHaveLength(2);
  });

  test("a later instruction of the beat that resizes the picture while the beat waits leaves the shown canvas at its current box", async () => {
    const t = await setup({ holdRasters: true });
    t.beat([show("badge", "emblem", ["/src/emblem.svg"])], 144);
    await until(() => t.rasters.length === 1, "the first raster");
    const first = t.rasters[0]!;
    first.resolve(raster(first.src, first.width, first.height));
    await until(() => t.events.includes("applied"), "the first beat");
    await new Promise((resolve) => setTimeout(resolve, 50));
    const span = t.spanOf("badge")!;
    const canvas = t.shadowOf("badge")!.querySelector("canvas")!;
    const style = canvas.parentElement!.getAttribute("style");
    const reframe = show("badge", "emblem", ["/src/emblem.svg"], { framing: { x: 0, y: 0.5, zoom: 1 } });
    reframe.instructions.push({ control: "animate", travel: { framing: { x: 1, y: 0.5, zoom: 2 }, timing: { delay: "0s", duration: "2s", easing: "linear" } } } as never);
    t.beat([reframe], 146);
    expect(t.events.filter((event) => event === "applied")).toHaveLength(1);
    expect(span.classList.contains("framed")).toBe(false);
    expect(canvas.parentElement!.getAttribute("style")).toBe(style);
    expect([canvas.width, canvas.height]).toEqual([first.width, first.height]);
  });

  test("a move that starts as the beat applies, on a picture shown without framing, draws it at the box the move frames it in before the beat fires", async () => {
    const t = await setup({ holdRasters: true });
    t.beat([show("badge", "emblem", ["/src/emblem.svg"])], 148);
    await until(() => t.rasters.length === 1, "the first raster");
    const first = t.rasters[0]!;
    first.resolve(raster(first.src, first.width, first.height));
    await until(() => t.events.includes("applied"), "the first beat");
    await new Promise((resolve) => setTimeout(resolve, 50));
    const span = t.spanOf("badge")!;
    const canvas = t.shadowOf("badge")!.querySelector("canvas")!;
    t.beat(
      [
        {
          target: "badge",
          instant: false,
          instructions: [{ control: "animate", travel: { framing: { x: 0, y: 0.5, zoom: 1 }, timing: { delay: "0s", duration: "1s", easing: "linear" } } }],
        } as never,
      ],
      150,
    );
    await until(() => t.rasters.length === 2, "the raster at the framed size");
    await flushMicrotasks(20);
    const second = t.rasters[1]!;
    expect([second.width, second.height]).toEqual([Math.round(800 * DPR * STYLE_SCALE), Math.round(450 * DPR * STYLE_SCALE)]);
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied"]);
    expect(span.classList.contains("framed")).toBe(false);
    second.resolve(raster(second.src, second.width, second.height));
    await until(() => t.events.filter((event) => event === "applied").length === 2, "the moving beat");
    expect(span.classList.contains("framed")).toBe(true);
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied", "applied", `paint ${second.width}x${second.height}`]);
    expect([canvas.width, canvas.height]).toEqual([second.width, second.height]);
  });

  const moveNow = (framing?: { x: number; y: number; zoom: number }) =>
    ({
      target: "badge",
      instant: false,
      instructions: [{ control: "animate", travel: { framing, timing: { delay: "0s", duration: "1s", easing: "linear" } } }],
    }) as never;

  const shownUnframed = async (line: number, timed = false) => {
    const t = await setup({ holdRasters: true, timed });
    t.beat([show("badge", "emblem", ["/src/emblem.svg"])], line);
    await until(() => t.rasters.length === 1, "the first raster");
    const first = t.rasters[0]!;
    first.resolve(raster(first.src, first.width, first.height));
    await until(() => t.events.includes("applied"), "the first beat");
    await new Promise((resolve) => setTimeout(resolve, 50));
    return { t, first, span: t.spanOf("badge")!, canvas: t.shadowOf("badge")!.querySelector("canvas")! };
  };

  const drawnBeforeMoving = async ({ t, first, span, canvas }: Awaited<ReturnType<typeof shownUnframed>>) => {
    await until(() => t.rasters.length === 2 || t.events.filter((event) => event === "applied").length === 2, "the raster at the framed size or the moving beat");
    await flushMicrotasks(20);
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied"]);
    const second = t.rasters[1]!;
    expect([second.width, second.height]).toEqual([Math.round(800 * DPR * STYLE_SCALE), Math.round(450 * DPR * STYLE_SCALE)]);
    second.resolve(raster(second.src, second.width, second.height));
    await until(() => t.events.filter((event) => event === "applied").length === 2, "the moving beat");
    expect(span.classList.contains("framed")).toBe(true);
    expect([canvas.width, canvas.height]).toEqual([second.width, second.height]);
  };

  test("a move to the centre that starts as the beat applies frames the picture too, and draws it at that box before the beat fires", async () => {
    const shown = await shownUnframed(156);
    shown.t.beat([moveNow()], 158);
    await drawnBeforeMoving(shown);
  });

  test("a move that starts as the beat applies, replacing a scheduled move to the same place that has not started, draws the picture at its framed box before the beat fires", async () => {
    const shown = await shownUnframed(160);
    const framing = { x: 0, y: 0.5, zoom: 1 };
    const waiting = {
      startTime: 0,
      playState: "running",
      effect: { getTiming: () => ({ delay: 10000 }), getComputedTiming: () => ({ progress: null }) },
      cancel: vi.fn(),
    } as unknown as globalThis.Animation;
    scheduleTravel(shown.span, framing, { animation: waiting, drop: vi.fn() }, {});
    expect(shown.span.classList.contains("framed")).toBe(false);
    shown.t.beat([moveNow(framing)], 162);
    await drawnBeforeMoving(shown);
  });

  const moveLater = (delay: string, target = "badge") =>
    ({
      target,
      instant: false,
      instructions: [{ control: "animate", travel: { framing: { x: 0, y: 0.5, zoom: 1 }, timing: { delay, duration: "1s", easing: "linear" } } }],
    }) as never;

  const drawnWhenStarting = async ({ t, span, canvas }: Awaited<ReturnType<typeof shownUnframed>>, framed: Deferred) => {
    expect(span.classList.contains("framed")).toBe(false);
    await until(() => span.classList.contains("framed"), "the move to start");
    await flushMicrotasks(20);
    expect([canvas.width, canvas.height]).toEqual([framed.width, framed.height]);
    expect((canvas.parentElement!.getAttribute("style") ?? "").includes("width:800px;height:450px")).toBe(true);
  };

  test("a move that starts after a delay, on a picture shown without framing, draws it at the box the move frames it in before the beat fires, and shows that drawing when the move starts (#2895)", async () => {
    const shown = await shownUnframed(166, true);
    const { t, first, canvas } = shown;
    t.beat([moveLater("0.3s")], 168);
    await until(() => t.rasters.length === 2 || t.events.filter((event) => event === "applied").length === 2, "the raster at the framed size or the moving beat");
    await flushMicrotasks(20);
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied"]);
    const second = t.rasters[1]!;
    expect([second.width, second.height]).toEqual([Math.round(800 * DPR * STYLE_SCALE), Math.round(450 * DPR * STYLE_SCALE)]);
    second.resolve(raster(second.src, second.width, second.height));
    await until(() => t.events.filter((event) => event === "applied").length === 2, "the moving beat");
    await flushMicrotasks(20);
    expect([canvas.width, canvas.height]).toEqual([first.width, first.height]);
    await drawnWhenStarting(shown, second);
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied", "applied", `paint ${second.width}x${second.height}`]);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.rasters).toHaveLength(2);
    expect(t.events.filter((event) => event.startsWith("paint"))).toHaveLength(2);
  });

  test("a later beat that arrives before a delayed move starts keeps the picture's drawing at the box the move frames it in, and it is shown when the move starts (#2895)", async () => {
    const shown = await shownUnframed(170, true);
    const { t } = shown;
    const applied = () => t.events.filter((event) => event === "applied").length;
    t.beat([moveLater("1s")], 172);
    await until(() => t.rasters.length === 2 || applied() === 2, "the raster at the framed size or the moving beat");
    const framed = t.rasters[1]!;
    expect([framed.width, framed.height]).toEqual([Math.round(800 * DPR * STYLE_SCALE), Math.round(450 * DPR * STYLE_SCALE)]);
    framed.resolve(raster(framed.src, framed.width, framed.height));
    await until(() => applied() === 2, "the moving beat");
    t.beat([show("sigil", "emblem", ["/src/sigil.svg"])], 174);
    await until(() => t.rasters.length === 3, "the later beat's raster");
    const later = t.rasters[2]!;
    expect(later.src).toBe("/src/sigil.svg");
    later.resolve(raster(later.src, later.width, later.height));
    await until(() => applied() === 3, "the later beat");
    await drawnWhenStarting(shown, framed);
    expect(t.rasters.filter((made) => made.src === "/src/emblem.svg")).toHaveLength(2);
  });

  test("a later beat that resizes a picture before its delayed move starts draws it at the size that beat gives it before it fires, and shows it at that size as it fires (#2895)", async () => {
    const { t, span, canvas } = await shownUnframed(176, true);
    const badge = t.h.overlay.querySelector(".badge") as HTMLElement & { __sdId?: string };
    const applied = () => t.events.filter((event) => event === "applied").length;
    t.beat([moveLater("2s")], 178);
    await until(() => t.rasters.length === 2 || applied() === 2, "the raster at the framed size or the moving beat");
    const framed = t.rasters[1]!;
    framed.resolve(raster(framed.src, framed.width, framed.height));
    await until(() => applied() === 2, "the moving beat");
    t.beat([], 180, [{ method: "ui/update", params: { element: badge.__sdId, attributes: { class: "badge mid" }, breakpoints: {} } }]);
    await until(() => t.rasters.length === 3 || applied() === 3, "the raster at the resized size or the resizing beat");
    await flushMicrotasks(20);
    expect(applied()).toBe(2);
    const resized = t.rasters[2]!;
    expect([resized.width, resized.height]).toEqual([Math.round(600 * DPR * STYLE_SCALE), Math.round(300 * DPR * STYLE_SCALE)]);
    resized.resolve(raster(resized.src, resized.width, resized.height));
    await until(() => applied() === 3, "the resizing beat");
    await flushMicrotasks(20);
    expect(span.classList.contains("framed")).toBe(false);
    expect([canvas.width, canvas.height]).toEqual([resized.width, resized.height]);
    expect((canvas.parentElement!.getAttribute("style") ?? "").includes("width:600px;height:300px")).toBe(true);
  });

  test("a later beat that resizes a picture before its delayed move starts keeps the drawing at the box the move frames it in, and shows it when the move starts (#2913)", async () => {
    const { t, span, canvas } = await shownUnframed(300, true);
    const badge = t.h.overlay.querySelector(".badge") as HTMLElement & { __sdId?: string };
    const applied = () => t.events.filter((event) => event === "applied").length;
    t.beat([moveLater("2s")], 302);
    await until(() => t.rasters.length === 2 || applied() === 2, "the raster at the framed size or the moving beat");
    const framed = t.rasters[1]!;
    const framedMade = raster(framed.src, framed.width, framed.height);
    framed.resolve(framedMade);
    await until(() => applied() === 2, "the moving beat");
    t.beat([], 304, [{ method: "ui/update", params: { element: badge.__sdId, attributes: { class: "badge mid" }, breakpoints: {} } }]);
    await until(() => t.rasters.length === 3 || applied() === 3, "the raster at the resized size or the resizing beat");
    await flushMicrotasks(20);
    const resized = t.rasters[2]!;
    expect([resized.width, resized.height]).toEqual([Math.round(600 * DPR * STYLE_SCALE), Math.round(300 * DPR * STYLE_SCALE)]);
    const resizedMade = raster(resized.src, resized.width, resized.height);
    resized.resolve(resizedMade);
    await until(() => applied() === 3, "the resizing beat");
    await flushMicrotasks(20);
    expect([canvas.width, canvas.height]).toEqual([resized.width, resized.height]);
    expect(framedMade.release).not.toHaveBeenCalled();
    await drawnWhenStarting({ t, first: t.rasters[0]!, span, canvas }, framed);
    expect(resizedMade.release).toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.rasters).toHaveLength(3);
    expect([canvas.width, canvas.height]).toEqual([framed.width, framed.height]);
  });

  test("a picture the beat shows and moves after a delay in the same write is drawn at the box the move frames it in before the beat fires, and shows that drawing when the move starts (#2913)", async () => {
    const t = await setup({ holdRasters: true, timed: true });
    const framed = [Math.round(800 * DPR * STYLE_SCALE), Math.round(450 * DPR * STYLE_SCALE)];
    const write = show("badge", "emblem", ["/src/emblem.svg"]);
    write.instructions.push({ control: "animate", travel: { framing: { x: 0, y: 0.5, zoom: 1 }, timing: { delay: "0.3s", duration: "1s", easing: "linear" } } } as never);
    t.beat([write], 306);
    await until(() => t.rasters.length > 0, "the first raster");
    await flushMicrotasks(20);
    expect(t.rasters.map(({ width, height }) => [width, height])).toContainEqual(framed);
    for (const held of t.rasters.filter(({ width, height }) => width !== framed[0] || height !== framed[1])) held.resolve(raster(held.src, held.width, held.height));
    await flushMicrotasks(20);
    expect(t.events).not.toContain("applied");
    const count = t.rasters.length;
    for (const held of t.rasters.filter(({ width, height }) => width === framed[0] && height === framed[1])) held.resolve(raster(held.src, held.width, held.height));
    await until(() => t.events.includes("applied"), "the beat");
    const span = t.spanOf("badge")!;
    const canvas = t.shadowOf("badge")!.querySelector("canvas")!;
    expect(span.classList.contains("framed")).toBe(false);
    await until(() => span.classList.contains("framed"), "the move to start");
    await flushMicrotasks(20);
    expect([canvas.width, canvas.height]).toEqual(framed);
    expect((canvas.parentElement!.getAttribute("style") ?? "").includes("width:800px;height:450px")).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.rasters).toHaveLength(count);
  });

  test("a picture's drawing prepared for a delayed move is released when a later beat replaces the move, and when the picture is disposed (#2913)", async () => {
    const { t } = await shownUnframed(308, true);
    const applied = () => t.events.filter((event) => event === "applied").length;
    t.beat([moveLater("2s")], 310);
    await until(() => t.rasters.length === 2 || applied() === 2, "the raster at the framed size or the moving beat");
    const framed = t.rasters[1]!;
    const framedMade = raster(framed.src, framed.width, framed.height);
    framed.resolve(framedMade);
    await until(() => applied() === 2, "the moving beat");
    const replacing = {
      target: "badge",
      instant: false,
      instructions: [{ control: "animate", travel: { framing: { x: 1, y: 0.5, zoom: 1.5 }, timing: { delay: "3s", duration: "1s", easing: "linear" } } }],
    } as never;
    t.beat([replacing], 312);
    const zoomed = [Math.round(800 * DPR * STYLE_SCALE * 1.5), Math.round(450 * DPR * STYLE_SCALE * 1.5)];
    await until(() => t.rasters.some(({ width, height }) => width === zoomed[0] && height === zoomed[1]), "the raster for the replacing move");
    await flushMicrotasks(20);
    expect(framedMade.release).not.toHaveBeenCalled();
    const made = new Map<Deferred, SvgLayerRaster>();
    for (let i = 0; i < 400 && applied() < 3; i++) {
      for (const held of t.rasters.slice(2)) {
        if (!made.has(held)) {
          made.set(held, raster(held.src, held.width, held.height));
          held.resolve(made.get(held));
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(applied()).toBe(3);
    await flushMicrotasks(20);
    const replacedMade = [...made].find(([held]) => held.width === zoomed[0] && held.height === zoomed[1])![1];
    expect(framedMade.release).toHaveBeenCalled();
    expect(replacedMade.release).not.toHaveBeenCalled();
    t.playback.releaseWithin(t.h.overlay);
    expect(replacedMade.release).toHaveBeenCalledTimes(1);
  });

  test("no drawing prepared for a picture outlives the move it was prepared for or the beat that drops it (#2913)", async () => {
    const { t, span, canvas } = await shownUnframed(314, true);
    const badge = t.h.overlay.querySelector(".badge") as HTMLElement & { __sdId?: string };
    const applied = () => t.events.filter((event) => event === "applied").length;
    const made = new Map<Deferred, SvgLayerRaster>();
    let resolving = true;
    const resolveHeld = (async () => {
      while (resolving) {
        for (const held of t.rasters.slice(1)) {
          if (!made.has(held)) {
            made.set(held, raster(held.src, held.width, held.height));
            held.resolve(made.get(held));
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    })();
    const sized = (scale: number, width: number, height: number) => [Math.round(width * DPR * STYLE_SCALE * scale), Math.round(height * DPR * STYLE_SCALE * scale)];
    const madeAt = ([width, height]: number[]) => [...made].find(([held]) => held.width === width && held.height === height)?.[1];
    try {
      t.beat([moveLater("1s")], 316);
      await until(() => applied() === 2, "the moving beat");
      const replacing = {
        target: "badge",
        instant: false,
        instructions: [{ control: "animate", travel: { framing: { x: 1, y: 0.5, zoom: 1.5 }, timing: { delay: "2s", duration: "1s", easing: "linear" } } }],
      } as never;
      t.beat([replacing], 318);
      await until(() => applied() === 3, "the replacing beat");
      await flushMicrotasks(20);
      const dropped = madeAt(sized(1, 800, 450))!;
      expect(dropped.release).toHaveBeenCalledTimes(1);
      t.beat([], 320, [{ method: "ui/update", params: { element: badge.__sdId, attributes: { class: "badge mid" }, breakpoints: {} } }]);
      await until(() => applied() === 4, "the resizing beat");
      await until(() => span.classList.contains("framed"), "the replacing move to start");
      await new Promise((resolve) => setTimeout(resolve, 400));
      const shown = madeAt(sized(1.5, 800, 450))!;
      expect([canvas.width, canvas.height]).toEqual(sized(1.5, 800, 450));
      expect([...made.values()].filter((other) => other !== shown).map((other) => (other.release as ReturnType<typeof vi.fn>).mock.calls.length)).toEqual(
        [...made.values()].filter((other) => other !== shown).map(() => 1),
      );
      expect(made.size).toBeGreaterThanOrEqual(4);
      expect(shown.release).not.toHaveBeenCalled();
    } finally {
      resolving = false;
      await resolveHeld;
    }
  });

  const travel = (delay: string, zoom = 1) => ({ control: "animate", travel: { framing: { x: 0, y: 0.5, zoom }, timing: { delay, duration: "1s", easing: "linear" } } }) as never;
  const moving = (...instructions: never[]) => ({ target: "badge", instant: false, instructions }) as never;
  const scaled = (width: number, height: number, zoom = 1) => [Math.round(width * DPR * STYLE_SCALE * zoom), Math.round(height * DPR * STYLE_SCALE * zoom)];
  const finish = (held: Deferred) => {
    const made = raster(held.src, held.width, held.height);
    held.resolve(made);
    return made;
  };
  const narrowWhenZoomed = (t: Awaited<ReturnType<typeof setup>>) => {
    const sheet = t.win.document.createElement("style");
    sheet.textContent = '.badge .instance.framed[style*="scale: 1.5"] { width: 640px !important; height: 360px !important; }';
    t.win.document.head.appendChild(sheet);
  };

  test.each(["shown", "shown and moved in one write"])(
    "a picture whose delayed moves leave its box and come back to it is drawn at that box again when it comes back (%s, #2913)",
    async (kind) => {
      const t = await setup({ holdRasters: true, timed: true });
      narrowWhenZoomed(t);
      const atRest = scaled(800, 450, 1.5);
      const away = scaled(640, 360, 1.5);
      let resolved = 0;
      const settle = async (count: number) => {
        for (let i = 0; i < 400 && t.events.filter((event) => event === "applied").length < count; i++) {
          for (const held of t.rasters.slice(resolved)) finish(held);
          resolved = t.rasters.length;
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        expect(t.events.filter((event) => event === "applied")).toHaveLength(count);
      };
      const framed = show("badge", "emblem", ["/src/emblem.svg"], { framing: { x: 0, y: 0.5, zoom: 1 } });
      if (kind === "shown") {
        t.beat([framed], 320);
        await settle(1);
        t.beat([moving(travel("0.3s", 1.5), travel("0.8s"))], 322);
        await settle(2);
      } else {
        framed.instructions.push(travel("0.3s", 1.5), travel("0.8s"));
        t.beat([framed], 324);
        await settle(1);
      }
      const span = t.spanOf("badge")!;
      const canvas = t.shadowOf("badge")!.querySelector("canvas")!;
      expect([canvas.width, canvas.height]).toEqual(atRest);
      await until(() => span.style.getPropertyValue("scale") === "1.5", "the move away");
      await flushMicrotasks(20);
      expect([canvas.width, canvas.height]).toEqual(away);
      const drawn = t.rasters.length;
      await until(() => span.style.getPropertyValue("scale") === "1", "the move back");
      await flushMicrotasks(20);
      expect([canvas.width, canvas.height]).toEqual(atRest);
      expect((canvas.parentElement!.getAttribute("style") ?? "").includes("width:800px;height:450px")).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(t.rasters).toHaveLength(drawn);
    },
  );

  test.each(["shown", "shown and moved in one write"])(
    "a picture whose delayed moves visit a box, leave it and visit it again is drawn at that box on every visit (%s, #2913)",
    async (kind) => {
      const t = await setup({ timed: true });
      narrowWhenZoomed(t);
      const applied = () => t.events.filter((event) => event === "applied").length;
      const write = show("badge", "emblem", ["/src/emblem.svg"]);
      const visits = [travel("0.4s"), travel("0.95s", 1.5), travel("1.5s")];
      if (kind === "shown") {
        t.beat([write], 340);
        await until(() => applied() === 1, "the show beat");
        t.beat([moving(...visits)], 342);
        await until(() => applied() === 2, "the moving beat");
      } else {
        write.instructions.push(...visits);
        t.beat([write], 344);
        await until(() => applied() === 1, "the show beat");
      }
      const span = t.spanOf("badge")!;
      const canvas = t.shadowOf("badge")!.querySelector("canvas")!;
      const scale = () => span.style.getPropertyValue("scale");
      expect(span.classList.contains("framed")).toBe(false);
      await until(() => span.classList.contains("framed") && scale() === "1", "the first visit");
      await flushMicrotasks(20);
      expect([canvas.width, canvas.height]).toEqual(scaled(800, 450, 1.5));
      await until(() => scale() === "1.5", "the visit to the narrower box");
      await flushMicrotasks(20);
      expect([canvas.width, canvas.height]).toEqual(scaled(640, 360, 1.5));
      await until(() => scale() === "1", "the second visit");
      await flushMicrotasks(20);
      expect(canvas.parentElement!.style.width).toBe("800px");
      expect([canvas.width, canvas.height]).toEqual(scaled(800, 450, 1.5));
    },
  );

  test("a move that starts while a later beat waits takes its own drawing made for the picture's styles at that moment, and the waiting beat's drawing for that move is released once it has started (#2913)", async () => {
    const t = await setup({ holdRasters: true, timed: true });
    const sheet = t.win.document.createElement("style");
    sheet.textContent = ".badge.mid .instance.framed { background-size: 75% 75% !important; }";
    t.win.document.head.appendChild(sheet);
    const applied = () => t.events.filter((event) => event === "applied").length;
    t.beat([show("badge", "emblem", ["/src/emblem.svg"])], 346);
    await until(() => t.rasters.length === 1, "the first raster");
    finish(t.rasters[0]!);
    await until(() => applied() === 1, "the show beat");
    t.beat([moveLater("1s")], 348);
    await until(() => t.rasters.length === 2, "the raster for the move");
    expect([t.rasters[1]!.width, t.rasters[1]!.height]).toEqual(scaled(800, 450));
    finish(t.rasters[1]!);
    await until(() => applied() === 2, "the moving beat");
    const span = t.spanOf("badge")!;
    const canvas = t.shadowOf("badge")!.querySelector("canvas")!;
    const badge = t.h.overlay.querySelector(".badge") as HTMLElement & { __sdId?: string };
    t.beat([], 350, [{ method: "ui/update", params: { element: badge.__sdId, attributes: { class: "badge mid" }, breakpoints: {} } }]);
    await until(() => t.rasters.length === 4, "the waiting beat's two rasters");
    const restyled = t.rasters.slice(2).find(({ width, height }) => width === Math.round(800 * 0.75 * DPR * STYLE_SCALE) && height === Math.round(450 * 0.75 * DPR * STYLE_SCALE))!;
    expect(restyled).toBeDefined();
    const restyledMade = finish(restyled);
    await until(() => span.classList.contains("framed"), "the move to start while the later beat waits");
    await flushMicrotasks(20);
    expect(applied()).toBe(2);
    expect(canvas.parentElement!.style.width).toBe("800px");
    expect([canvas.width, canvas.height]).toEqual(scaled(800, 450));
    const [width, height] = scaled(800, 450);
    expect(t.paints.filter((paint) => paint.canvas === canvas).at(-1)?.draws[0]).toMatch(new RegExp(`^raster /src/emblem.svg ${width}x${height} `));
    expect(restyledMade.release).toHaveBeenCalledTimes(1);
  });

  test("a move that leaves the picture where it is, followed by one that moves it, releases the first drawing once the picture has moved (#2913)", async () => {
    const t = await setup({ holdRasters: true, timed: true });
    narrowWhenZoomed(t);
    const write = show("badge", "emblem", ["/src/emblem.svg"], { framing: { x: 0, y: 0.5, zoom: 1 } });
    write.instructions.push(travel("0.3s"), travel("0.8s", 1.5));
    t.beat([write], 352);
    await until(() => t.rasters.length === 2, "the rasters for both boxes");
    const wide = scaled(800, 450, 1.5);
    const narrow = scaled(640, 360, 1.5);
    const first = finish(t.rasters.find(({ width }) => width === wide[0])!);
    finish(t.rasters.find(({ width }) => width === narrow[0])!);
    await until(() => t.events.includes("applied"), "the show beat");
    const span = t.spanOf("badge")!;
    const canvas = t.shadowOf("badge")!.querySelector("canvas")!;
    expect([canvas.width, canvas.height]).toEqual(wide);
    await until(() => span.style.getPropertyValue("scale") === "1.5", "the move away");
    await flushMicrotasks(20);
    expect([canvas.width, canvas.height]).toEqual(narrow);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(first.release).toHaveBeenCalledTimes(1);
    expect(t.rasters).toHaveLength(2);
  });

  test("a beat called off while it waits releases the drawing it prepared for a move, and the picture keeps its drawing (#2913)", async () => {
    const { t, canvas, span, first } = await shownUnframed(326, true);
    t.beat([moveLater("10s")], 328);
    await until(() => t.rasters.length === 2, "the raster for the waiting beat's move");
    expect(t.pending()).toBe(true);
    t.h.ui.onDispose();
    expect(t.pending()).toBe(false);
    const abandoned = finish(t.rasters[1]!);
    await flushMicrotasks(20);
    expect(span.isConnected).toBe(true);
    expect([canvas.width, canvas.height]).toEqual([first.width, first.height]);
    expect(abandoned.release).toHaveBeenCalledTimes(1);
  });

  test("a beat whose box a move made unreachable while the beat waited releases the drawing it prepared for that box when it fires (#2913)", async () => {
    const { t, canvas, span } = await shownUnframed(330, true);
    const badge = t.h.overlay.querySelector(".badge") as HTMLElement & { __sdId?: string };
    const applied = () => t.events.filter((event) => event === "applied").length;
    t.beat([moveLater("0.35s")], 332);
    await until(() => t.rasters.length === 2, "the raster for the move");
    const framed = finish(t.rasters[1]!);
    await until(() => applied() === 2, "the moving beat");
    t.beat([], 334, [{ method: "ui/update", params: { element: badge.__sdId, attributes: { class: "badge mid" }, breakpoints: {} } }]);
    await until(() => t.rasters.length === 3, "the raster for the resizing beat");
    const resized = t.rasters[2]!;
    expect([resized.width, resized.height]).toEqual(scaled(600, 300));
    await until(() => span.classList.contains("framed"), "the move to start while the resizing beat waits");
    expect(applied()).toBe(2);
    const obsolete = finish(resized);
    await until(() => applied() === 3, "the resizing beat");
    await flushMicrotasks(20);
    expect([canvas.width, canvas.height]).toEqual(scaled(800, 450));
    expect(framed.release).not.toHaveBeenCalled();
    expect(obsolete.release).toHaveBeenCalledTimes(1);
  });

  test("a box the browser will not draw one layer of releases the layers it did draw for that box, and the picture keeps its drawing (#2913)", async () => {
    const t = await setup({ holdRasters: true, timed: true });
    const applied = () => t.events.filter((event) => event === "applied").length;
    t.beat([show("badge", "emblem", ["/src/first.svg", "/src/second.svg"])], 336);
    await until(() => t.rasters.length === 2, "the two current rasters");
    for (const held of t.rasters) finish(held);
    await until(() => applied() === 1, "the show beat");
    const span = t.spanOf("badge")!;
    const canvas = t.shadowOf("badge")!.querySelector("canvas")!;
    t.beat([moveLater("8s")], 338);
    await until(() => t.rasters.length === 4, "the two rasters for the move");
    const drawn = finish(t.rasters[2]!);
    t.rasters[3]!.resolve(undefined);
    await until(() => applied() === 2, "the moving beat");
    await flushMicrotasks(20);
    expect(span.classList.contains("framed")).toBe(false);
    expect([canvas.width, canvas.height]).toEqual(scaled(400, 225));
    expect(drawn.release).toHaveBeenCalledTimes(1);
  });

  test("a later beat that shows another picture while a delayed move waits draws that picture at the box it has as that beat applies, not as it will be once the move starts (#2895)", async () => {
    const { t } = await shownUnframed(182, true);
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    const applied = () => t.events.filter((event) => event === "applied").length;
    t.beat([moveLater("2s")], 184);
    await until(() => t.rasters.length === 2 || applied() === 2, "the raster at the framed size or the moving beat");
    t.rasters[1]!.resolve(raster(t.rasters[1]!.src, t.rasters[1]!.width, t.rasters[1]!.height));
    await until(() => applied() === 2, "the moving beat");
    t.beat([show("sigil", "emblem", ["/src/sigil.svg"])], 186, [{ method: "ui/update", params: { element: sigil.__sdId, attributes: { class: "sigil linked" }, breakpoints: {} } }]);
    await until(() => t.rasters.some((made) => made.src === "/src/sigil.svg"), "the shown picture's raster");
    await flushMicrotasks(20);
    expect(t.rasters.filter((made) => made.src === "/src/sigil.svg").map(({ width, height }) => [width, height])).toEqual([
      [Math.round(400 * DPR * STYLE_SCALE), Math.round(225 * DPR * STYLE_SCALE)],
    ]);
  });

  test.each([
    { order: "later", delay: "3s" },
    { order: "earlier", delay: "0.5s" },
  ])("a picture with a delayed move is measured with only its own move, not another picture's move that starts $order (#2895)", async ({ order, delay }) => {
    const t = await setup({ holdRasters: true, timed: true });
    const applied = () => t.events.filter((event) => event === "applied").length;
    let resolved = 0;
    const settle = async (count: number, what: string) => {
      for (let i = 0; i < 400 && applied() < count; i++) {
        for (const held of t.rasters.slice(resolved)) held.resolve(raster(held.src, held.width, held.height));
        resolved = t.rasters.length;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      if (applied() < count) throw new Error(`Timed out waiting for ${what}`);
    };
    t.beat([show("badge", "emblem", ["/src/emblem.svg"]), show("sigil", "emblem", ["/src/sigil.svg"])], 188);
    await settle(1, "the first beat");
    t.beat([moveLater("1s")], 190);
    await settle(2, "the badge's moving beat");
    const framed = t.rasters.filter((made) => made.src === "/src/emblem.svg").at(-1)!;
    expect([framed.width, framed.height]).toEqual([Math.round(800 * DPR * STYLE_SCALE), Math.round(450 * DPR * STYLE_SCALE)]);
    const before = t.rasters.length;
    t.beat([moveLater(delay, "sigil")], 192);
    await settle(3, "the sigil's moving beat");
    expect(t.rasters.slice(before).filter((made) => made.src === "/src/emblem.svg")).toEqual([]);
    if (order === "earlier") return;
    const span = t.spanOf("badge")!;
    const canvas = t.shadowOf("badge")!.querySelector("canvas")!;
    expect(span.classList.contains("framed")).toBe(false);
    await until(() => span.classList.contains("framed"), "the badge's move to start");
    await flushMicrotasks(20);
    expect([canvas.width, canvas.height]).toEqual([framed.width, framed.height]);
    expect((canvas.parentElement!.getAttribute("style") ?? "").includes("width:800px;height:450px")).toBe(true);
  });

  test.each(["0s", "1s"])(
    "a picture the beat shows and starts moving in the same write is drawn at the box the move frames it in before the beat fires (duration %s)",
    async (duration) => {
      const t = await setup({ holdRasters: true });
      const framed = [Math.round(800 * DPR * STYLE_SCALE), Math.round(450 * DPR * STYLE_SCALE)];
      const write = show("badge", "emblem", ["/src/emblem.svg"]);
      write.instructions.push({ control: "animate", travel: { timing: { delay: "0s", duration, easing: "linear" } } } as never);
      t.beat([write], 164);
      await until(() => t.rasters.length > 0, "the first raster");
      await flushMicrotasks(20);
      expect(t.rasters.map(({ width, height }) => [width, height])).toContainEqual(framed);
      for (const held of t.rasters.filter(({ width, height }) => width !== framed[0] || height !== framed[1])) held.resolve(raster(held.src, held.width, held.height));
      await flushMicrotasks(20);
      expect(t.events).not.toContain("applied");
      for (const held of t.rasters.filter(({ width, height }) => width === framed[0] && height === framed[1])) held.resolve(raster(held.src, held.width, held.height));
      await until(() => t.events.includes("applied"), "the beat");
      const canvas = t.shadowOf("badge")!.querySelector("canvas")!;
      expect(t.spanOf("badge")!.classList.contains("framed")).toBe(true);
      expect([canvas.width, canvas.height]).toEqual(framed);
    },
  );
});

describe("a later beat's layout changes are measured on every shown picture before it fires (#2810)", () => {
  test("a sibling's change that widens a shown picture draws it at the new size before the beat fires", async () => {
    const t = await setup({ holdRasters: true });
    const backdrop = t.h.overlay.querySelector(".backdrop") as HTMLElement & { __sdId?: string };
    const { first, canvas } = await shown(t, 102);
    t.beat([], 104, [{ method: "ui/update", params: { element: backdrop.__sdId, attributes: { class: "backdrop expanded" }, breakpoints: {} } }]);
    await until(() => t.rasters.length === 2, "the wider raster");
    await flushMicrotasks(20);
    const second = t.rasters[1]!;
    expect([second.width, second.height]).toEqual([Math.round(800 * DPR * STYLE_SCALE), Math.round(450 * DPR * STYLE_SCALE)]);
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied"]);
    second.resolve(raster(second.src, second.width, second.height));
    await until(() => t.events.filter((event) => event === "applied").length === 2, "the beat");
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied", "applied", `paint ${second.width}x${second.height}`]);
    expect([canvas.width, canvas.height]).toEqual([second.width, second.height]);
  });

  test("a beat that widens a shown picture and magnifies it more draws it at its new magnification", async () => {
    const t = await setup({ holdRasters: true, stretchOf: (el) => (el.closest(".sigil.big") ? { x: 3, y: 3 } : undefined) });
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    sigil.style.removeProperty("display");
    const { first } = await shown(t, 106);
    t.beat([], 108, [{ method: "ui/update", params: { element: sigil.__sdId, attributes: { class: "sigil big" }, breakpoints: {} } }]);
    await until(() => t.rasters.length === 2, "the larger raster");
    const second = t.rasters[1]!;
    expect([second.width, second.height]).toEqual([800 * DPR * 3, 450 * DPR * 3]);
    second.resolve(raster(second.src, second.width, second.height));
    await until(() => t.events.filter((event) => event === "applied").length === 2, "the beat");
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied", "applied", `paint ${second.width}x${second.height}`]);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.rasters).toHaveLength(2);
  });

  test("a beat that removes a sibling, making a shown picture wider, draws it at the new size before it fires, and leaves the sibling in place and untouched while it waits", async () => {
    const t = await setup({ holdRasters: true });
    const backdrop = t.h.overlay.querySelector(".backdrop") as HTMLElement & { __sdId?: string };
    const { first, canvas } = await shown(t, 114);
    const style = backdrop.getAttribute("style");
    const next = backdrop.nextElementSibling;
    t.beat([], 116, [{ method: "ui/destroy", params: { element: backdrop.__sdId } }]);
    await until(() => t.rasters.length === 2, "the wider raster");
    await flushMicrotasks(20);
    const second = t.rasters[1]!;
    expect([second.width, second.height]).toEqual([Math.round(800 * DPR * STYLE_SCALE), Math.round(450 * DPR * STYLE_SCALE)]);
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied"]);
    expect(backdrop.isConnected).toBe(true);
    expect(backdrop.nextElementSibling).toBe(next);
    expect(backdrop.getAttribute("style")).toBe(style);
    second.resolve(raster(second.src, second.width, second.height));
    await until(() => t.events.filter((event) => event === "applied").length === 2, "the beat");
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied", "applied", `paint ${second.width}x${second.height}`]);
    expect(backdrop.isConnected).toBe(false);
    expect([canvas.width, canvas.height]).toEqual([second.width, second.height]);
  });

  test("a beat that only animates a shown picture's element to twice its scale draws it at that scale before it fires", async () => {
    const t = await setup({ holdRasters: true });
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    const { first } = await shown(t, 118);
    const double = { ...grow, $name: "double", keyframes: [{ scale: "1" }, { scale: "2" }] } as unknown as Animation;
    t.beat([], 120, [{ method: "ui/animate", params: { effects: [{ element: sigil.__sdId, animations: [double] }] } }]);
    await until(() => t.rasters.length === 2, "the larger raster");
    await flushMicrotasks(20);
    const second = t.rasters[1]!;
    expect([second.width, second.height]).toEqual([first.width * 2, first.height * 2]);
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied"]);
    second.resolve(raster(second.src, second.width, second.height));
    await until(() => t.events.filter((event) => event === "applied").length === 2, "the beat");
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied", `paint ${second.width}x${second.height}`, "applied"]);
  });

  test("a shown picture the browser will not draw at its new size shows the placeholder as the beat fires, with one warning", async () => {
    const t = await setup({ holdRasters: true, placeholders: true });
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    await shown(t, 110);
    t.beat([], 112, [{ method: "ui/update", params: { element: sigil.__sdId, attributes: { class: "sigil wide" }, breakpoints: {} } }]);
    await until(() => t.rasters.length === 2, "the wider raster");
    await flushMicrotasks(20);
    expect(t.events.filter((event) => event === "applied")).toHaveLength(1);
    t.rasters[1]!.resolve(undefined);
    await until(() => t.events.filter((event) => event === "applied").length === 2, "the beat");
    expect(t.shadowOf("sigil")!.querySelector("[data-undrawn]")?.getAttribute("data-undrawn")).toBe("undrawn");
    expect(t.reports).toHaveBeenCalledTimes(1);
    expect(t.reports).toHaveBeenCalledWith({ image: "emblem", file: "emblem.svg", reason: "undrawn", placeholder: true });
  });
});

describe("a vector picture in an element the beat reveals or creates (#2810)", () => {
  test("in an element the beat reveals, it is drawn before the beat at the size its span has once shown, the element stays hidden until the beat, and nothing is painted again once it shows", async () => {
    const t = await setup({ holdRasters: true });
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    sigil.style.setProperty("display", "none");
    t.beat([show("sigil", "emblem", ["/src/emblem.svg"])], 20, [{ method: "ui/update", params: { element: sigil.__sdId, style: { display: null }, breakpoints: {} } }]);
    const width = Math.round(BOX.width * DPR * STYLE_SCALE);
    const height = Math.round(BOX.height * DPR * STYLE_SCALE);
    await until(() => t.rasters.length === 1, "the raster to be asked for");
    expect(t.rasters[0]!.width).toBe(width);
    expect(sigil.style.getPropertyValue("display")).toBe("none");
    expect(t.events).toEqual([]);
    t.rasters[0]!.resolve(raster(t.rasters[0]!.src, width, height));
    await until(() => t.events.includes("applied"), "the beat");
    expect(sigil.style.getPropertyValue("display")).toBe("");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.events).toEqual([`paint ${width}x${height}`, "applied"]);
  });

  test("in an element the beat creates, the whole beat waits for the picture: the element is not made until the beat fires, the rest of the beat holds, and the beat fires once it is drawn", async () => {
    const t = await setup({ holdRasters: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    t.beat([show("plaque", "emblem", ["/src/emblem.svg"])], 40, [
      { method: "ui/create", params: { parent: stage.__sdId, element: "made-plaque", type: "div", name: "plaque", breakpoints: {} } },
      { method: "ui/create", params: { parent: "made-plaque", element: "made-plaque-image", type: "div", name: "image", breakpoints: {} } },
      { method: "ui/update", params: { element: sigil.__sdId, style: { opacity: "0.5" }, breakpoints: {} } },
    ]);
    await until(() => t.rasters.length === 1, "the raster");
    expect(t.h.overlay.querySelector(".plaque")).toBeNull();
    expect(sigil.style.getPropertyValue("opacity")).toBe("");
    expect(t.events).toEqual([]);
    expect(marks(40)["fired"]).toBeUndefined();
    const asked = t.rasters[0]!;
    asked.resolve(raster(asked.src, asked.width, asked.height));
    await until(() => marks(40)["fired"] !== undefined, "the fired mark");
    const plaque = t.h.overlay.querySelector(".plaque") as HTMLElement;
    expect(plaque.style.getPropertyValue("visibility")).toBe("");
    expect(sigil.style.getPropertyValue("opacity")).toBe("0.5");
    expect(t.events).toEqual([`paint ${asked.width}x${asked.height}`, "applied"]);
    expect(marks(40)["ready"]).toBeGreaterThanOrEqual(Math.max(...t.paints.map((paint) => paint.at)));
    expect(marks(40)["fired"]).toBeGreaterThanOrEqual(marks(40)["ready"]!);
  });

  test("an element the beat creates and marks as arriving is made with its arrival mark as the beat fires, and keeps it (#2746)", async () => {
    const t = await setup({ holdRasters: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    const marksSeen: (string | null)[] = [];
    const observer = new t.win.MutationObserver((records) => {
      for (const record of records) {
        if ((record.target as HTMLElement).id === "made-plaque") {
          marksSeen.push((record.target as HTMLElement).getAttribute("data-presence"));
        }
      }
    });
    observer.observe(t.h.overlay, { subtree: true, attributes: true, attributeFilter: ["data-presence"] });
    t.beat([show("plaque", "emblem", ["/src/emblem.svg"])], 42, [
      { method: "ui/create", params: { parent: stage.__sdId, element: "made-plaque", type: "div", name: "plaque", breakpoints: {} } },
      { method: "ui/create", params: { parent: "made-plaque", element: "made-plaque-image", type: "div", name: "image", breakpoints: {} } },
      { method: "ui/update", params: { element: "made-plaque", attributes: { "data-presence": "initial" }, breakpoints: {} } },
    ]);
    await until(() => t.rasters.length === 1, "the raster");
    expect(t.h.overlay.querySelector(".plaque")).toBeNull();
    const asked = t.rasters[0]!;
    asked.resolve(raster(asked.src, asked.width, asked.height));
    await until(() => marks(42)["fired"] !== undefined, "the fired mark");
    await flushMicrotasks(10);
    observer.disconnect();
    const plaque = t.h.overlay.querySelector(".plaque") as HTMLElement;
    expect(marksSeen.length).toBeGreaterThan(0);
    expect(plaque.getAttribute("data-presence")).toBe("initial");
    expect(marksSeen).not.toContain(null);
  });
});

const KIT = ["base", "closed", "open"];

async function showKit(t: Awaited<ReturnType<typeof setup>>, key: string) {
  const recipe = serializeMorphRecipe(
    buildMorphRecipe("m", { blend: "cut", keyframes: [{ offset: 0, mouth: { state: "closed" } }, { offset: 1, mouth: { state: "open" } }] } as never),
  );
  const context = {
    ...KIT_CONTEXT,
    image: { ...KIT_CONTEXT.image, base: { $type: "image", $name: "base", src: "/src/base.svg", uri: "file:///base.svg" } },
  };
  t.playback.configure({
    host: createMorphHost({
      service: new MorphBakeService(),
      channel: () => ({ recipes: { m: recipe }, variants: {} }),
      readSource: layeredMorphSource(() => context as never),
    }),
  });
  const files = KIT.map((name) => (name === "base" ? { src: "/src/base.svg", name: "base.svg" } : { src: `/src/${name}.png`, name: `${name}.png` }));
  t.beat([
    {
      target: "badge",
      instant: false,
      instructions: [
        {
          control: "show",
          content: {
            background: 'url("/src/closed.png"), url("/src/base.svg")',
            imageNames: "kit",
            srcs: files.map((file) => file.src),
            morph: {
              plays: [
                {
                  layer: 0,
                  picture: { span: 2, files },
                  ref: { morphs: ["m"], key, image: "kit", selection: "{}", groups: ["mouth"] },
                  morph: "m",
                  timing: { duration: 1, delay: 0, easing: "linear", iterations: 1, direction: "normal" } as never,
                  definition: "d",
                },
              ],
              epoch: 0,
            },
            pictures: [{ layer: 0, span: 2, name: "kit", vector: true, files: files.slice(0, 2) }],
          },
        },
      ],
    },
  ]);
  await until(() => t.events.includes("applied"), "the first beat");
  await new Promise((resolve) => setTimeout(resolve, 100));
}

const KIT_CONTEXT = {
  image: Object.fromEntries(KIT.map((name) => [name, { $type: "image", $name: name, src: `/src/${name}.png`, uri: `file:///${name}.png` }])),
  layered_image: {
    kit: {
      $type: "layered_image",
      $name: "kit",
      assets: { base: { $name: "base" }, "mouth.closed default": { $name: "closed" }, "mouth.open": { $name: "open" } },
    },
  },
};

describe("a layered bitmap picture a morph plays on is drawn before its beat fires (#2810)", () => {
  test("when its morph's drawing is not ready at the timeout, the beat applies with its still picture and the game warns once", async () => {
    const t = await setup();
    t.h.ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "assets/configure",
      params: { predictBytes: 0, loadBytes: 0, trimLayers: true, beatTimeout: 0.05, restoreTimeout: 0.05 },
    } as never);
    t.playback.configure({ host: { resolve: () => new Promise(() => {}) } as never });
    const files = KIT.map((name) => ({ src: `/src/${name}.png`, name: `${name}.png` }));
    t.beat([
      {
        target: "badge",
        instant: false,
        instructions: [
          {
            control: "show",
            content: {
              background: 'url("/src/closed.png"), url("/src/base.png")',
              imageNames: "kit",
              srcs: files.map((file) => file.src),
              morph: {
                plays: [
                  {
                    layer: 0,
                    picture: { span: 2, files },
                    ref: { morphs: ["m"], key: "kit-late", image: "kit", selection: "{}", groups: ["mouth"] },
                    morph: "m",
                    timing: { duration: 1, delay: 0, easing: "linear", iterations: 1, direction: "normal" } as never,
                    definition: "d",
                  },
                ],
                epoch: 0,
              },
              pictures: [{ layer: 0, span: 2, name: "kit", files: files.slice(0, 2) }],
            },
          },
        ],
      },
    ]);
    await until(() => t.events.includes("applied"), "the beat after its timeout");
    expect(t.reports).toHaveBeenCalledTimes(1);
    expect(t.reports).toHaveBeenCalledWith({ image: "kit", file: "base.png", reason: "late" });
    expect(t.spanOf("badge")!.style.getPropertyValue("background-image")).toBe('url("/src/closed.png"), url("/src/base.png")');
  });

  test("a vector layer its morph cannot draw shows the placeholder in place of the CSS picture, with one warning", async () => {
    const t = await setup({
      placeholders: true,
      load: async (src) => (src.endsWith(".svg") ? { ...vector(src), vector: undefined, styled: "filter" } : bitmap(src)),
    });
    const recipe = serializeMorphRecipe(
      buildMorphRecipe("m", { blend: "cut", keyframes: [{ offset: 0, mouth: { state: "closed" } }, { offset: 1, mouth: { state: "open" } }] } as never),
    );
    const context = {
      ...KIT_CONTEXT,
      image: { ...KIT_CONTEXT.image, base: { $type: "image", $name: "base", src: "/src/base.svg", uri: "file:///base.svg" } },
    };
    t.playback.configure({
      host: createMorphHost({
        service: new MorphBakeService(),
        channel: () => ({ recipes: { m: recipe }, variants: {} }),
        readSource: layeredMorphSource(() => context as never),
      }),
    });
    const files = KIT.map((name) => (name === "base" ? { src: "/src/base.svg", name: "base.svg" } : { src: `/src/${name}.png`, name: `${name}.png` }));
    t.beat([
      {
        target: "badge",
        instant: false,
        instructions: [
          {
            control: "show",
            content: {
              background: 'url("/src/closed.png"), url("/src/base.svg")',
              imageNames: "kit",
              srcs: files.map((file) => file.src),
              morph: {
                plays: [
                  {
                    layer: 0,
                    picture: { span: 2, files },
                    ref: { morphs: ["m"], key: "kit-styled", image: "kit", selection: "{}", groups: ["mouth"] },
                    morph: "m",
                    timing: { duration: 1, delay: 0, easing: "linear", iterations: 1, direction: "normal" } as never,
                    definition: "d",
                  },
                ],
                epoch: 0,
              },
              pictures: [{ layer: 0, span: 2, name: "kit", vector: true, files: files.slice(0, 2) }],
            },
          },
        ],
      },
    ]);
    await until(() => t.events.includes("applied"), "the beat");
    await until(() => !!t.shadowOf("badge")?.querySelector("[data-undrawn]"), "the placeholder");
    await flushMicrotasks(20);
    expect(t.shadowOf("badge")!.querySelector("[data-undrawn]")!.getAttribute("data-undrawn")).toBe("styled");
    expect(t.spanOf("badge")!.style.getPropertyValue("background-image")).toBe("none, none");
    expect(t.reports).toHaveBeenCalledTimes(1);
    expect(t.reports).toHaveBeenCalledWith({ image: "kit", file: "base.svg", reason: "styled", declaration: "filter", placeholder: true });
  });

  test("a vector layer neither its rest canvas nor its morph can rasterize shows the placeholder, with one warning", async () => {
    const t = await setup({ placeholders: true, refuse: (src) => src.endsWith(".svg") });
    const recipe = serializeMorphRecipe(
      buildMorphRecipe("m", { blend: "cut", keyframes: [{ offset: 0, mouth: { state: "closed" } }, { offset: 1, mouth: { state: "open" } }] } as never),
    );
    const context = {
      ...KIT_CONTEXT,
      image: { ...KIT_CONTEXT.image, base: { $type: "image", $name: "base", src: "/src/base.svg", uri: "file:///base.svg" } },
    };
    t.playback.configure({
      host: createMorphHost({
        service: new MorphBakeService(),
        channel: () => ({ recipes: { m: recipe }, variants: {} }),
        readSource: layeredMorphSource(() => context as never),
      }),
    });
    const files = KIT.map((name) => (name === "base" ? { src: "/src/base.svg", name: "base.svg" } : { src: `/src/${name}.png`, name: `${name}.png` }));
    t.beat([
      {
        target: "badge",
        instant: false,
        instructions: [
          {
            control: "show",
            content: {
              background: 'url("/src/closed.png"), url("/src/base.svg")',
              imageNames: "kit",
              srcs: files.map((file) => file.src),
              morph: {
                plays: [
                  {
                    layer: 0,
                    picture: { span: 2, files },
                    ref: { morphs: ["m"], key: "kit-refused", image: "kit", selection: "{}", groups: ["mouth"] },
                    morph: "m",
                    timing: { duration: 1, delay: 0, easing: "linear", iterations: 1, direction: "normal" } as never,
                    definition: "d",
                  },
                ],
                epoch: 0,
              },
              pictures: [{ layer: 0, span: 2, name: "kit", vector: true, files: files.slice(0, 2) }],
            },
          },
        ],
      },
    ]);
    await until(() => t.events.includes("applied"), "the beat");
    await until(() => !!t.shadowOf("badge")?.querySelector("[data-undrawn]"), "the placeholder");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(t.shadowOf("badge")!.querySelector("[data-undrawn]")!.getAttribute("data-undrawn")).toBe("undrawn");
    expect(t.reports).toHaveBeenCalledTimes(1);
    expect(t.reports).toHaveBeenCalledWith({ image: "kit", file: "base.svg", reason: "undrawn", placeholder: true });
  });

  test("a shown layered picture's rasters prepared for a waiting beat are released when the layer is disposed", async () => {
    const options = { holdRasters: false };
    const t = await setup(options);
    await showKit(t, "kit-disposed");
    const asked = t.rasters.length;
    options.holdRasters = true;
    const badge = t.h.overlay.querySelector(".badge") as HTMLElement & { __sdId?: string };
    t.beat([show("sigil", "emblem", ["/src/emblem.svg"])], 124, [
      { method: "ui/update", params: { element: badge.__sdId, attributes: { class: "badge wide" }, breakpoints: {} } },
    ]);
    await until(() => t.rasters.slice(asked).some((held) => held.src === "/src/base.svg"), "the wider SVG layer raster");
    const prepared = t.rasters.slice(asked).find((held) => held.src === "/src/base.svg")!;
    const made = raster(prepared.src, prepared.width, prepared.height);
    prepared.resolve(made);
    await flushMicrotasks(20);
    expect(t.pending()).toBe(true);
    expect(made.release).not.toHaveBeenCalled();
    t.playback.releaseWithin(t.h.overlay);
    expect(made.release).toHaveBeenCalledTimes(1);
  });

  test("a beat that widens a shown layered picture with an SVG layer, whose morph canvas is drawn, draws that canvas at the new size before it fires", async () => {
    const options = { holdRasters: false };
    const t = await setup(options);
    const recipe = serializeMorphRecipe(
      buildMorphRecipe("m", { blend: "cut", keyframes: [{ offset: 0, mouth: { state: "closed" } }, { offset: 1, mouth: { state: "open" } }] } as never),
    );
    const context = {
      ...KIT_CONTEXT,
      image: { ...KIT_CONTEXT.image, base: { $type: "image", $name: "base", src: "/src/base.svg", uri: "file:///base.svg" } },
    };
    t.playback.configure({
      host: createMorphHost({
        service: new MorphBakeService(),
        channel: () => ({ recipes: { m: recipe }, variants: {} }),
        readSource: layeredMorphSource(() => context as never),
      }),
    });
    const files = KIT.map((name) => (name === "base" ? { src: "/src/base.svg", name: "base.svg" } : { src: `/src/${name}.png`, name: `${name}.png` }));
    t.beat([
      {
        target: "badge",
        instant: false,
        instructions: [
          {
            control: "show",
            content: {
              background: 'url("/src/closed.png"), url("/src/base.svg")',
              imageNames: "kit",
              srcs: files.map((file) => file.src),
              morph: {
                plays: [
                  {
                    layer: 0,
                    picture: { span: 2, files },
                    ref: { morphs: ["m"], key: "kit-wide", image: "kit", selection: "{}", groups: ["mouth"] },
                    morph: "m",
                    timing: { duration: 1, delay: 0, easing: "linear", iterations: 1, direction: "normal" } as never,
                    definition: "d",
                  },
                ],
                epoch: 0,
              },
              pictures: [{ layer: 0, span: 2, name: "kit", vector: true, files: files.slice(0, 2) }],
            },
          },
        ],
      },
    ]);
    await until(() => t.events.includes("applied"), "the first beat");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const morph = () => t.paints.filter((paint) => paint.draws.some((draw) => draw.includes("/src/closed.png")));
    expect(morph().length).toBeGreaterThan(0);
    const before = morph().at(-1)!;
    const asked = t.rasters.length;
    options.holdRasters = true;
    const badge = t.h.overlay.querySelector(".badge") as HTMLElement & { __sdId?: string };
    t.beat([], 122, [{ method: "ui/update", params: { element: badge.__sdId, attributes: { class: "badge wide" }, breakpoints: {} } }]);
    await until(() => t.rasters.length > asked, "the wider SVG layer raster");
    await flushMicrotasks(20);
    const wider = t.rasters[t.rasters.length - 1]!;
    expect([wider.width, wider.height]).toEqual([before.width * 2, before.height * 2]);
    expect(t.events.filter((event) => event === "applied")).toHaveLength(1);
    expect(t.pending()).toBe(true);
    for (const held of t.rasters.slice(asked)) held.resolve(raster(held.src, held.width, held.height));
    await until(() => t.events.filter((event) => event === "applied").length === 2, "the widening beat");
    await flushMicrotasks(20);
    const after = morph().at(-1)!;
    expect([after.width, after.height]).toEqual([wider.width, wider.height]);
    expect(after.draws.some((draw) => draw.includes(`raster /src/base.svg ${wider.width}x${wider.height}`))).toBe(true);
  });

  test("its morph canvas is painted before the beat is applied, and a change morph on it starts only when the beat applies", async () => {
    const t = await setup();
    const recipe = serializeMorphRecipe(
      buildMorphRecipe("m", { blend: "cut", keyframes: [{ offset: 0, mouth: { state: "closed" } }, { offset: 1, mouth: { state: "open" } }] } as never),
    );
    t.playback.configure({
      host: createMorphHost({
        service: new MorphBakeService(),
        channel: () => ({ recipes: { m: recipe }, variants: {} }),
        readSource: layeredMorphSource(() => KIT_CONTEXT as never),
      }),
    });
    const files = KIT.map((name) => ({ src: `/src/${name}.png`, name: `${name}.png` }));
    const morph: MorphImageContent = {
      plays: [
        {
          layer: 0,
          picture: { span: 2, files },
          ref: { morphs: ["m"], key: "kit-mouth", image: "kit", selection: "{}", groups: ["mouth"] },
          morph: "m",
          timing: { trigger: "change", duration: 1, delay: 0, easing: "linear", iterations: 1, direction: "normal" } as never,
          definition: "d",
        },
      ],
      epoch: 0,
    };
    const startChange = t.playback.startChange.bind(t.playback);
    vi.spyOn(t.playback, "startChange").mockImplementation((...args) => {
      t.events.push("started");
      startChange(...args);
    });
    t.beat([
      {
        target: "badge",
        instant: false,
        instructions: [
          {
            control: "show",
            content: {
              background: 'url("/src/closed.png"), url("/src/base.png")',
              imageNames: "kit",
              srcs: files.map((file) => file.src),
              morph,
              pictures: [{ layer: 0, span: 2, name: "kit", files: files.slice(0, 2) }],
            },
          },
        ],
      },
    ]);
    await until(() => t.events.includes("applied"), "the beat");
    const applied = t.events.indexOf("applied");
    expect(t.events.slice(0, applied).some((event) => event.startsWith("paint"))).toBe(true);
    await until(() => t.events.includes("started"), "the change morph");
    expect(t.events.indexOf("started")).toBeGreaterThan(applied);
    expect(t.events.filter((event) => event === "started")).toHaveLength(1);
  });
});

describe("a picture that cannot be drawn shows a placeholder in the previews and nothing in an exported game (#2810)", () => {
  test.for([
    ["the rasteriser refuses", { refuse: () => true }, "undrawn"],
    ["its SVG has no size of its own", { load: async (src: string) => ({ ...vector(src), vector: undefined, unsized: true }) }, "unsized"],
  ] as const)("%s: one warning, a placeholder with previews on", async ([, options, reason]) => {
    const t = await setup({ ...options, placeholders: true });
    t.beat([show("backdrop", "dusk", ["/src/dusk.svg"])]);
    await until(() => t.events.includes("applied"), "the beat");
    await flushMicrotasks(10);
    const placeholder = t.shadowOf("backdrop")!.querySelector("[data-undrawn]") as HTMLElement;
    expect(placeholder).not.toBeNull();
    expect(placeholder.getAttribute("data-undrawn")).toBe(reason);
    expect(placeholder.textContent).toContain("dusk");
    expect(t.shadowOf("backdrop")!.querySelector("canvas")).toBeNull();
    expect(t.spanOf("backdrop")!.style.getPropertyValue("background-image")).toBe("none");
    expect(t.reports).toHaveBeenCalledTimes(1);
    expect(t.reports).toHaveBeenCalledWith({ image: "dusk", file: "dusk.svg", reason, placeholder: true });
  });

  test("with previews off the picture's place stays empty, with the same one warning", async () => {
    const t = await setup({ refuse: () => true, placeholders: false });
    t.beat([show("backdrop", "dusk", ["/src/dusk.svg"])]);
    await until(() => t.events.includes("applied"), "the beat");
    await flushMicrotasks(10);
    const shadow = t.shadowOf("backdrop");
    expect(shadow?.querySelector("[data-undrawn]") ?? null).toBeNull();
    expect(shadow?.querySelector("canvas") ?? null).toBeNull();
    expect(t.spanOf("backdrop")!.style.getPropertyValue("background-image")).toBe("none");
    expect(t.reports).toHaveBeenCalledTimes(1);
  });

  test("a picture whose file is still loading when the timeout runs out shows the late placeholder, and its drawing replaces it", async () => {
    let finish: (() => void) | undefined;
    const t = await setup({
      placeholders: true,
      load: (src) => new Promise((resolve) => (finish = () => resolve(vector(src)))),
    });
    t.h.ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "assets/configure",
      params: { predictBytes: 0, loadBytes: 0, trimLayers: true, beatTimeout: 0.05, restoreTimeout: 0.05 },
    } as never);
    t.beat([show("backdrop", "dusk", ["/src/dusk.svg"])]);
    await until(() => t.events.includes("applied"), "the beat after its timeout");
    expect(t.shadowOf("backdrop")?.querySelector("[data-undrawn]")?.getAttribute("data-undrawn")).toBe("late");
    finish!();
    await until(() => !!t.shadowOf("backdrop")?.querySelector("canvas"), "the drawing");
    expect(t.shadowOf("backdrop")!.querySelector("[data-undrawn]")).toBeNull();
    expect(t.reports).toHaveBeenCalledTimes(1);
  });

  test("a vector picture a morph plays on, neither of whose drawings is ready at the timeout, warns once", async () => {
    const t = await setup({ holdRasters: true, placeholders: true });
    t.h.ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "assets/configure",
      params: { predictBytes: 0, loadBytes: 0, trimLayers: true, beatTimeout: 0.05, restoreTimeout: 0.05 },
    } as never);
    t.playback.configure({ host: { resolve: () => new Promise(() => {}) } as never });
    const files = [
      { src: "/src/kit.svg", name: "kit.svg" },
      { src: "/src/hat.png", name: "hat.png" },
    ];
    t.beat([
      {
        target: "badge",
        instant: false,
        instructions: [
          {
            control: "show",
            content: {
              background: 'url("/src/hat.png"), url("/src/kit.svg")',
              imageNames: "kit",
              srcs: files.map((file) => file.src),
              morph: {
                plays: [
                  {
                    layer: 0,
                    picture: { span: 2, files },
                    ref: { morphs: ["m"], key: "kit-vector-late", image: "kit", selection: "{}", groups: ["mouth"] },
                    morph: "m",
                    timing: { duration: 1, delay: 0, easing: "linear", iterations: 1, direction: "normal" } as never,
                    definition: "d",
                  },
                ],
                epoch: 0,
              },
              pictures: [{ layer: 0, span: 2, name: "kit", vector: true, files }],
            },
          },
        ],
      },
    ]);
    await until(() => t.events.includes("applied"), "the beat after its timeout");
    await flushMicrotasks(20);
    expect(t.reports).toHaveBeenCalledTimes(1);
    expect(t.reports).toHaveBeenCalledWith({ image: "kit", file: "kit.svg", reason: "late", placeholder: true });
  });

  test("a picture not drawn when the timeout runs out and then refused keeps one warning, and its placeholder takes the refusal's reason", async () => {
    const t = await setup({ holdRasters: true, placeholders: true });
    t.h.ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "assets/configure",
      params: { predictBytes: 0, loadBytes: 0, trimLayers: true, beatTimeout: 0.05, restoreTimeout: 0.05 },
    } as never);
    t.beat([show("backdrop", "dusk", ["/src/dusk.svg"])]);
    await until(() => t.events.includes("applied"), "the beat after its timeout");
    expect(t.shadowOf("backdrop")!.querySelector("[data-undrawn]")?.getAttribute("data-undrawn")).toBe("late");
    t.rasters[0]!.resolve(undefined);
    await until(() => t.shadowOf("backdrop")?.querySelector("[data-undrawn]")?.getAttribute("data-undrawn") === "undrawn", "the refusal");
    expect(t.reports).toHaveBeenCalledTimes(1);
    expect(t.reports).toHaveBeenCalledWith({ image: "dusk", file: "dusk.svg", reason: "late", placeholder: true });
  });

  test("a picture not drawn when the timeout runs out gets the placeholder and one warning, and its drawing replaces the placeholder when it lands", async () => {
    const t = await setup({ holdRasters: true, placeholders: true });
    t.h.ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "assets/configure",
      params: { predictBytes: 0, loadBytes: 0, trimLayers: true, beatTimeout: 0.05, restoreTimeout: 0.05 },
    } as never);
    t.beat([show("backdrop", "dusk", ["/src/dusk.svg"])]);
    await until(() => t.events.includes("applied"), "the beat after its timeout");
    expect(t.events).toEqual(["applied"]);
    const shadow = t.shadowOf("backdrop")!;
    expect(shadow.querySelector("[data-undrawn]")?.getAttribute("data-undrawn")).toBe("late");
    expect(t.reports).toHaveBeenCalledTimes(1);
    expect(t.reports).toHaveBeenCalledWith({ image: "dusk", file: "dusk.svg", reason: "late", placeholder: true });
    const asked = t.rasters[0]!;
    asked.resolve(raster(asked.src, asked.width, asked.height));
    await until(() => !!t.shadowOf("backdrop")?.querySelector("canvas"), "the drawing");
    expect(t.shadowOf("backdrop")!.querySelector("[data-undrawn]")).toBeNull();
    expect(t.events).toEqual(["applied", `paint ${asked.width}x${asked.height}`]);
    expect(t.reports).toHaveBeenCalledTimes(1);
  });
});

const sized = (width: number, height: number, zoom = 1) => [Math.round(width * DPR * STYLE_SCALE * zoom), Math.round(height * DPR * STYLE_SCALE * zoom)];

const applied = (t: Awaited<ReturnType<typeof setup>>) => t.events.filter((event) => event === "applied").length;

const redrawnBeforeFiring = async (t: Awaited<ReturnType<typeof setup>>, first: Deferred, canvas: HTMLCanvasElement, size: number[]) => {
  await until(() => t.rasters.length === 2 || applied(t) === 2, "the new raster or the beat");
  await flushMicrotasks(20);
  expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied"]);
  expect(t.rasters.slice(1).map(({ width, height }) => [width, height])).toEqual([size]);
  expect([canvas.width, canvas.height]).toEqual([first.width, first.height]);
  const second = t.rasters[1]!;
  second.resolve(raster(second.src, second.width, second.height));
  await until(() => applied(t) === 2, "the beat");
  expect([canvas.width, canvas.height]).toEqual(size);
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(t.rasters).toHaveLength(2);
  expect(t.events.filter((event) => event.startsWith("paint"))).toHaveLength(2);
};

describe("a beat is measured once, as it will be applied, without touching the shown stage (#2837)", () => {
  test("a beat that widens a shown picture's target and zooms it asks for one raster, at the widened and zoomed size, before it fires", async () => {
    const t = await setup({ holdRasters: true });
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    const { first, canvas } = await shown(t, 180);
    t.beat(
      [
        {
          target: "sigil",
          instant: false,
          instructions: [{ control: "animate", travel: { framing: { x: 0.5, y: 0.5, zoom: 2 }, timing: { delay: "0s", duration: "1s", easing: "linear" } } }],
        } as never,
      ],
      182,
      [{ method: "ui/update", params: { element: sigil.__sdId, attributes: { class: "sigil wide" }, breakpoints: {} } }],
    );
    await redrawnBeforeFiring(t, first, canvas, sized(800, 450, 2));
  });

  test("a text write that reflows a shown picture's box draws it at its new size before the beat fires", async () => {
    const t = await setup({ holdRasters: true });
    const dialogue = t.h.overlay.querySelector(".dialogue") as HTMLElement & { __sdId?: string };
    for (const params of [
      { parent: dialogue.__sdId, element: "made-plate", type: "div", name: "plate", breakpoints: {} },
      { parent: "made-plate", element: "made-plate-image", type: "div", name: "image", breakpoints: {} },
    ]) {
      await t.h.ui.onReceiveRequest({ jsonrpc: "2.0", id: params.element, method: "ui/create", params } as never);
    }
    t.beat([show("plate", "emblem", ["/src/emblem.svg"])], 184);
    await until(() => t.rasters.length === 1, "the first raster");
    const first = t.rasters[0]!;
    expect([first.width, first.height]).toEqual(sized(BOX.width, BOX.height));
    first.resolve(raster(first.src, first.width, first.height));
    await until(() => t.events.includes("applied"), "the first beat");
    await new Promise((resolve) => setTimeout(resolve, 50));
    const canvas = t.shadowOf("plate")!.querySelector("canvas")!;
    t.beat([], 186, [{ method: "ui/write-text", params: { target: "dialogue", instructions: [{ text: "A line long enough to wrap." }], instant: true } }]);
    await redrawnBeforeFiring(t, first, canvas, sized(800, 450));
    expect(t.h.overlay.querySelector(".dialogue > .text")!.textContent).toContain("A line long enough to wrap.");
  });

  test("a beat that removes the siblings before a shown picture, so that a style for a first child widens it, draws it at the new size before it fires", async () => {
    const t = await setup({ holdRasters: true });
    const backdrop = t.h.overlay.querySelector(".backdrop") as HTMLElement & { __sdId?: string };
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    t.beat([show("badge", "emblem", ["/src/emblem.svg"])], 188);
    await until(() => t.rasters.length === 1, "the first raster");
    const first = t.rasters[0]!;
    first.resolve(raster(first.src, first.width, first.height));
    await until(() => t.events.includes("applied"), "the first beat");
    await new Promise((resolve) => setTimeout(resolve, 50));
    const canvas = t.shadowOf("badge")!.querySelector("canvas")!;
    t.beat([], 190, [
      { method: "ui/destroy", params: { element: backdrop.__sdId } },
      { method: "ui/destroy", params: { element: sigil.__sdId } },
    ]);
    await redrawnBeforeFiring(t, first, canvas, sized(800, 450));
    expect(backdrop.isConnected || sigil.isConnected).toBe(false);
  });

  test("while a beat waits for its drawing, nothing in the shown stage is made, moved, restyled, rewritten or taken out", async () => {
    const t = await setup({ holdRasters: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    const backdrop = t.h.overlay.querySelector(".backdrop") as HTMLElement & { __sdId?: string };
    const badge = t.h.overlay.querySelector(".badge") as HTMLElement & { __sdId?: string };
    const { first } = await shown(t, 192);
    const records: MutationRecord[] = [];
    const observer = new t.win.MutationObserver((list) => records.push(...list));
    observer.observe(t.h.overlay, { subtree: true, childList: true, attributes: true, characterData: true });
    t.beat([show("plaque", "crest", ["/src/crest.svg"])], 194, [
      ...plaque(stage.__sdId!),
      { method: "ui/update", params: { element: backdrop.__sdId, attributes: { class: "backdrop expanded" }, breakpoints: {} } },
      { method: "ui/destroy", params: { element: badge.__sdId } },
      { method: "ui/write-text", params: { target: "dialogue", instructions: [{ text: "Hello there." }], instant: true } },
    ]);
    await until(() => t.rasters.length === 3, "the new picture's raster and the widened shown picture's raster");
    await flushMicrotasks(20);
    records.push(...observer.takeRecords());
    expect(t.events).toEqual([`paint ${first.width}x${first.height}`, "applied"]);
    expect(records.map((record) => `${record.type} ${(record.target as Element).className ?? ""} ${record.attributeName ?? ""}`)).toEqual([]);
    expect(t.h.overlay.querySelector(".plaque")).toBeNull();
    expect(badge.isConnected).toBe(true);
    expect(t.rasters.slice(1).map(({ width, height }) => [width, height]).sort()).toEqual([sized(BOX.width, BOX.height), sized(800, 450)].sort());
    for (const asked of t.rasters.slice(1)) asked.resolve(raster(asked.src, asked.width, asked.height));
    await until(() => applied(t) === 2, "the beat");
    observer.disconnect();
    expect(t.h.overlay.querySelector(".plaque > .image > .instance")).not.toBeNull();
    expect(badge.isConnected).toBe(false);
    expect(backdrop.className).toBe("backdrop expanded");
  });

  test("a layered picture whose box comes from the sizes its own drawing gives its image files is drawn at that box before the beat fires, and not again after", async () => {
    const t = await setup({ holdRasters: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    for (const params of [
      { parent: stage.__sdId, element: "made-fitted", type: "div", name: "fitted", breakpoints: {} },
      { parent: "made-fitted", element: "made-fitted-image", type: "div", name: "image", breakpoints: {} },
    ]) {
      await t.h.ui.onReceiveRequest({ jsonrpc: "2.0", id: params.element, method: "ui/create", params } as never);
    }
    const write = show("fitted", "vista", ["/src/vista sea.png", "/src/vista isles.png"], { vector: false });
    write.instructions[0]!.content!.sources = ["/src/vista sea.png", "/src/vista isles.png"];
    t.beat([write], 196);
    await until(() => t.events.includes("applied"), "the beat");
    await new Promise((resolve) => setTimeout(resolve, 400));
    const paints = t.events.filter((event) => event.startsWith("paint"));
    expect(paints).toHaveLength(1);
    expect(t.events).toEqual([paints[0], "applied"]);
    const canvas = t.shadowOf("fitted")!.querySelector("canvas")!;
    expect(canvas.parentElement!.getAttribute("style")).toContain("width:600px;height:300px");
  });

  test("a beat that clears a target, makes its image element again and writes a picture there waits for that picture", async () => {
    const t = await setup({ holdRasters: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    for (const params of plaque(stage.__sdId!).map(({ params }) => params)) {
      await t.h.ui.onReceiveRequest({ jsonrpc: "2.0", id: params.element, method: "ui/create", params } as never);
    }
    t.beat([show("plaque", "emblem", ["/src/emblem.svg"])], 198);
    await until(() => t.rasters.length === 1, "the first raster");
    const first = t.rasters[0]!;
    first.resolve(raster(first.src, first.width, first.height));
    await until(() => t.events.includes("applied"), "the first beat");
    await new Promise((resolve) => setTimeout(resolve, 50));
    t.beat([show("plaque", "crest", ["/src/crest.svg"])], 200, [
      { method: "ui/update", params: { element: "made-plaque", content: {}, breakpoints: {} } },
      { method: "ui/create", params: { parent: "made-plaque", element: "remade-plaque-image", type: "div", name: "image", breakpoints: {} } },
    ]);
    await until(() => t.rasters.length === 2 || applied(t) === 2, "the new picture's raster or the beat");
    await flushMicrotasks(20);
    expect(applied(t)).toBe(1);
    expect(t.pending()).toBe(true);
    const second = t.rasters[1]!;
    second.resolve(raster(second.src, second.width, second.height));
    await until(() => applied(t) === 2, "the beat");
    expect(t.events.filter((event) => event.startsWith("paint"))).toHaveLength(2);
    expect(t.events.at(-1)).toBe("applied");
  });
});

describe("a picture's prepared drawings across ordered moves, restyles, rebuilds and refusals (#2913)", () => {
  const travels = (...moves: [string, number][]) =>
    ({
      target: "badge",
      instant: false,
      instructions: moves.map(([delay, zoom]) => ({
        control: "animate",
        travel: { framing: { x: 0, y: 0.5, zoom }, timing: { delay, duration: "1s", easing: "linear" } },
      })),
    }) as WriteImageParams;
  const drawFrom = (held: Deferred) => {
    const made = raster(held.src, held.width, held.height);
    held.resolve(made);
    return made;
  };
  const addStyles = (t: Awaited<ReturnType<typeof setup>>, css: string) => {
    const sheet = t.win.document.createElement("style");
    sheet.textContent = css;
    t.win.document.head.appendChild(sheet);
  };
  const badgeClass = (t: Awaited<ReturnType<typeof setup>>, classes: string) => {
    const badge = t.h.overlay.querySelector(".badge") as HTMLElement & { __sdId?: string };
    return [{ method: "ui/update", params: { element: badge.__sdId, attributes: { class: classes }, breakpoints: {} } }];
  };

  test("a move that starts while a later beat waits shows its drawn box, not the waiting beat's drawing of the same box", async () => {
    const options = { holdRasters: false, timed: true };
    const t = await setup(options);
    addStyles(t, ".badge.mid .instance { width: 800px !important; height: 450px !important; background-size: 75% 75% !important; }");
    const applied = () => t.events.filter((event) => event === "applied").length;
    t.beat([show("badge", "emblem", ["/src/emblem.svg"])], 360);
    await until(() => applied() === 1, "the show beat");
    t.beat([travels(["0.8s", 1])], 362);
    await until(() => applied() === 2, "the moving beat");
    const span = t.spanOf("badge")!;
    const canvas = t.shadowOf("badge")!.querySelector("canvas")!;
    expect([canvas.width, canvas.height]).toEqual([1200, 675]);
    options.holdRasters = true;
    t.beat([], 364, badgeClass(t, "badge mid"));
    await until(() => t.rasters.some(({ width, height }) => width === 1800 && height === 1013), "the waiting beat's drawing at the move's box");
    await until(() => span.classList.contains("framed"), "the move to start");
    await flushMicrotasks(20);
    expect(applied()).toBe(2);
    expect(canvas.parentElement!.style.width).toBe("800px");
    expect([canvas.width, canvas.height]).toEqual([2400, 1350]);
  });

  test("a restyling beat's drawings for visits the picture makes while it waits are released as those moves start, and the restyled picture is drawn when it applies", async () => {
    const options = { holdRasters: false, timed: true };
    const t = await setup(options);
    addStyles(t, '.badge .instance.framed[style*="scale: 1.5"] { width: 640px !important; height: 360px !important; } .badge.mid .instance.framed { background-size: 75% 75% !important; }');
    const applied = () => t.events.filter((event) => event === "applied").length;
    t.beat([show("badge", "emblem", ["/src/emblem.svg"])], 366);
    await until(() => applied() === 1, "the show beat");
    t.beat([travels(["0.45s", 1], ["0.9s", 1.5])], 368);
    await until(() => applied() === 2, "the moving beat");
    const span = t.spanOf("badge")!;
    const canvas = t.shadowOf("badge")!.querySelector("canvas")!;
    options.holdRasters = true;
    t.beat([], 370, badgeClass(t, "badge mid"));
    await until(() => t.rasters.length === 3, "the restyled drawings for the beat's box and both visits");
    await until(() => span.style.getPropertyValue("scale") === "1.5", "the second move to start");
    await flushMicrotasks(20);
    expect([canvas.width, canvas.height]).toEqual([2880, 1620]);
    expect(applied()).toBe(2);
    const made = t.rasters.map((held) => ({ held, made: drawFrom(held) }));
    const passed = made.find(({ held }) => held.width === 2700 && held.height === 1519)!;
    const current = made.find(({ held }) => held.width === 2160 && held.height === 1215)!;
    expect(passed).toBeDefined();
    expect(current).toBeDefined();
    await flushMicrotasks(20);
    expect(passed.made.release).toHaveBeenCalledTimes(1);
    expect(current.made.release).toHaveBeenCalledTimes(1);
    await drawAllUntil(t, () => applied() === 3 && !!t.paints.filter((paint) => paint.canvas === canvas).at(-1)?.draws[0]?.startsWith("raster /src/emblem.svg 2160x1215 "), "the restyled picture drawn");
    expect(t.h.overlay.querySelector(".badge")?.classList.contains("mid")).toBe(true);
    expect(passed.made.release).toHaveBeenCalledTimes(1);
  });

  test.each(["kept as it is", "rebuilt while the move waits", "refused one layer while another is still drawing"])(
    "a layered canvas whose move starts after its beat takes the drawing prepared for the move's box (%s)",
    async (variant) => {
      const t = await setup({ holdRasters: true, timed: true });
      const refused = variant.startsWith("refused");
      const rebuilt = variant.startsWith("rebuilt");
      const closed = refused ? "closed.svg" : "closed.png";
      if (rebuilt) addStyles(t, ".badge.blended .instance { background-blend-mode: multiply, normal, normal; }");
      const write = layeredKit(t, { mouth: closed, top: rebuilt });
      write.instructions.push(...travels(["1.2s", 1]).instructions);
      t.beat([write], 372);
      const drawn = new Set<Deferred>();
      await until(() => {
        for (const held of t.rasters) {
          if (drawn.has(held)) continue;
          if (refused && held.width === 2400) {
            if (held.src === "/src/base.svg") held.resolve(undefined);
          } else {
            drawFrom(held);
          }
          drawn.add(held);
        }
        return t.events.includes("applied");
      }, "the show and move beat");
      const span = t.spanOf("badge")!;
      const layeredPaint = () => t.paints.filter((paint) => paint.draws.some((draw) => draw.includes("/src/" + closed)) && paint.canvas.isConnected).at(-1);
      const original = layeredPaint()!.canvas;
      expect(t.rasters.some(({ width, height }) => width === 2400 && height === 1350)).toBe(true);
      if (rebuilt) {
        const asked = t.rasters.length;
        t.beat([], 374, badgeClass(t, "badge blended"));
        await until(() => !original.isConnected && !!layeredPaint(), "the layered canvas rebuilt when the still's blend changes");
        expect(t.rasters).toHaveLength(asked);
      }
      const canvas = layeredPaint()!.canvas;
      await until(() => span.classList.contains("framed"), "the move to start");
      await flushMicrotasks(20);
      if (refused) {
        const pending = t.rasters.find(({ src, width }) => src === "/src/" + closed && width === 2400);
        expect(pending).toBeDefined();
        expect(drawn.has(pending!)).toBe(true);
        expect(t.reports).toHaveBeenCalledTimes(1);
        expect(t.reports).toHaveBeenCalledWith({ image: "kit", file: "base.svg", reason: "undrawn" });
        expect(canvas.isConnected).toBe(false);
        const late = drawFrom(pending!);
        await flushMicrotasks(20);
        expect(late.release).toHaveBeenCalledTimes(1);
        return;
      }
      expect([canvas.width, canvas.height]).toEqual([2400, 1350]);
      expect(t.paints.filter((paint) => paint.canvas === canvas).at(-1)?.draws).toContain("raster /src/base.svg 2400x1350 @2400x1350");
    },
  );

  const visit = (delay: string, zoom: number) =>
    ({
      control: "animate",
      travel: { framing: { x: 0, y: 0.5, zoom }, timing: { delay, duration: "1s", easing: "linear" } },
    }) as WriteImageParams["instructions"][number];

  const layeredKit = (t: Awaited<ReturnType<typeof setup>>, { mouth = "closed.png", top = true }: { mouth?: string; top?: boolean } = {}) => {
    const files = ["base.svg", mouth, "open.png"].map((name) => ({ src: "/src/" + name, name }));
    const context = {
      image: Object.fromEntries(
        files.map(({ src, name }) => {
          const key = name.split(".")[0]!;
          return [key, { $type: "image", $name: key, src, uri: "file:///" + name }];
        }),
      ),
      layered_image: {
        kit: {
          $type: "layered_image",
          $name: "kit",
          assets: { base: { $name: "base" }, "mouth.closed default": { $name: "closed" }, "mouth.open": { $name: "open" } },
        },
      },
    };
    const recipe = serializeMorphRecipe(
      buildMorphRecipe("m", { blend: "cut", keyframes: [{ offset: 0, mouth: { state: "closed" } }, { offset: 1, mouth: { state: "open" } }] } as never),
    );
    t.playback.configure({
      host: createMorphHost({
        service: new MorphBakeService(),
        channel: () => ({ recipes: { m: recipe }, variants: {} }),
        readSource: layeredMorphSource(() => context as never),
      }),
    });
    const write = show("badge", "kit", files.slice(0, 2).map(({ src }) => src), { vector: false });
    const shown = write.instructions[0]!.content!;
    if (top) {
      shown.srcs.push("/src/top.svg");
      shown.background = `url("/src/top.svg"), ${shown.background}`;
      shown.pictures!.push({ ...picture("top", ["/src/top.svg"]), layer: 2 });
    }
    shown.morph = {
      plays: [
        {
          layer: 0,
          picture: { span: 2, files },
          ref: { morphs: ["m"], key: "kit-visits", image: "kit", selection: "{}", groups: ["mouth"] },
          morph: "m",
          timing: { duration: 1, delay: 0, easing: "linear", iterations: 1, direction: "normal" } as never,
          definition: "d",
        },
      ],
      epoch: 0,
    } as never;
    return write;
  };

  const drawAllUntil = async (t: Awaited<ReturnType<typeof setup>>, check: () => boolean, what: string) => {
    const resolved = new Set<Deferred>();
    await until(() => {
      for (const held of t.rasters) {
        if (resolved.has(held)) continue;
        drawFrom(held);
        resolved.add(held);
      }
      return check();
    }, what);
  };

  const lastLayered = (t: Awaited<ReturnType<typeof setup>>) =>
    t.paints.filter(({ canvas, draws }) => canvas.isConnected && draws.some((draw) => draw.includes("/src/base.svg"))).at(-1);

  test("a layered canvas rebuilt while the picture is at a box it will visit again keeps the drawing for that later visit", async () => {
    const t = await setup({ holdRasters: true, timed: true });
    addStyles(
      t,
      '.badge .instance.framed[style*="scale: 1.5"] { width: 640px !important; height: 360px !important; } .badge.blended .instance { background-blend-mode: multiply, normal, normal; }',
    );
    const write = layeredKit(t);
    write.instructions.push(visit("0.45s", 1), visit("1.6s", 1.5), visit("2.45s", 1));
    t.beat([write], 380);
    await drawAllUntil(t, () => t.events.includes("applied"), "the show and move beat");
    const span = t.spanOf("badge")!;
    await until(() => span.classList.contains("framed"), "the first visit");
    await flushMicrotasks(20);
    const first = lastLayered(t)!;
    expect(first.canvas.parentElement!.style.width).toBe("800px");
    expect([first.width, first.height]).toEqual([3600, 2025]);
    t.beat([], 382, badgeClass(t, "badge blended"));
    await until(() => !first.canvas.isConnected && !!lastLayered(t), "the layered canvas rebuilt at the first visit");
    await until(() => span.style.getPropertyValue("scale") === "1.5", "the visit to the narrower box");
    await flushMicrotasks(20);
    expect([lastLayered(t)!.width, lastLayered(t)!.height]).toEqual([2880, 1620]);
    await until(() => span.style.getPropertyValue("scale") === "1", "the second visit");
    await flushMicrotasks(20);
    const last = lastLayered(t)!;
    expect(last.canvas.parentElement!.style.width).toBe("800px");
    expect([last.width, last.height]).toEqual([3600, 2025]);
  });

  test("a layered picture shown and moved in one write is drawn with the styles its move gives it", async () => {
    const t = await setup({ holdRasters: true, timed: true });
    addStyles(t, ".badge .instance.framed { background-size: 75% 75% !important; }");
    const write = layeredKit(t);
    write.instructions.push(visit("0.75s", 1));
    t.beat([write], 384);
    await drawAllUntil(t, () => t.events.includes("applied"), "the show and move beat");
    const span = t.spanOf("badge")!;
    const before = lastLayered(t)!;
    expect([before.width, before.height]).toEqual([1200, 675]);
    await until(() => span.classList.contains("framed") && before.canvas.parentElement!.style.width === "600px", "the move to the restyled box");
    await flushMicrotasks(20);
    const last = lastLayered(t)!;
    expect([last.width, last.height]).toEqual([1800, 1013]);
    expect(last.draws[0]).toMatch(/^raster \/src\/base.svg 1800x1013 /);
  });

  test("a picture whose move keeps its box but changes its styles is drawn for those styles before the beat fires", async () => {
    const t = await setup({ holdRasters: true, timed: true });
    addStyles(t, ".badge .instance.framed { width: 400px !important; height: 225px !important; background-size: 75% 75% !important; }");
    const write = show("badge", "emblem", ["/src/emblem.svg"]);
    write.instructions.push(visit("0.65s", 1));
    t.beat([write], 386);
    await drawAllUntil(t, () => t.events.includes("applied"), "the show and move beat");
    const span = t.spanOf("badge")!;
    const canvas = t.shadowOf("badge")!.querySelector("canvas")!;
    const drawn = t.rasters.length;
    await until(() => span.classList.contains("framed"), "the move");
    await flushMicrotasks(20);
    expect(t.paints.filter((paint) => paint.canvas === canvas).at(-1)?.draws[0]).toMatch(/^raster \/src\/emblem.svg 900x506 /);
    expect(t.rasters).toHaveLength(drawn);
  });

  test("a beat that replaces a pending move does not wait for the drawing it no longer needs", async () => {
    const options = { holdRasters: false, timed: true };
    const t = await setup(options);
    const applied = () => t.events.filter((event) => event === "applied").length;
    t.beat([show("badge", "emblem", ["/src/emblem.svg"])], 388);
    await until(() => applied() === 1, "the show beat");
    options.holdRasters = true;
    const moving = (delay: string, zoom: number) => ({ target: "badge", instant: false, instructions: [visit(delay, zoom)] }) as WriteImageParams;
    t.beat([moving("1.7s", 1)], 390);
    await until(() => t.rasters.some(({ width }) => width === 2400), "the first move's drawing");
    const obsolete = t.rasters.find(({ width }) => width === 2400)!;
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    await t.h.ui.onReceiveRequest({
      jsonrpc: "2.0",
      id: "apply-waiting-beat",
      method: "ui/update",
      params: { element: sigil.__sdId, style: { opacity: "0.5" }, breakpoints: {} },
    } as never);
    expect(applied()).toBe(2);
    t.beat([moving("2.2s", 1.5)], 392);
    await until(() => t.rasters.some(({ width }) => width === 3600), "the replacing move's drawing");
    const span = t.spanOf("badge")!;
    const made = new Set<Deferred>([obsolete]);
    await until(() => {
      for (const held of t.rasters) {
        if (made.has(held)) continue;
        drawFrom(held);
        made.add(held);
      }
      return applied() === 3 || span.classList.contains("framed");
    }, "the replacing beat to fire or the replaced move to start");
    expect(applied()).toBe(3);
    expect(span.classList.contains("framed")).toBe(false);
  });

  const visitAt = (delay: string, zoom: number, x = 0) =>
    ({
      control: "animate",
      travel: { framing: { x, y: 0.5, zoom }, timing: { delay, duration: "1s", easing: "linear" } },
    }) as WriteImageParams["instructions"][number];
  const appliedCount = (t: Awaited<ReturnType<typeof setup>>) => t.events.filter((event) => event === "applied").length;

  test.each(["vector", "layered"])(
    "a %s picture keeps the drawing for a return visit when a waiting beat applies during its first visit to that box",
    async (kind) => {
      const t = await setup({ holdRasters: true, timed: true });
      addStyles(t, '.badge .instance.framed[style*="scale: 1.5"] { width: 640px !important; height: 360px !important; }');
      const write = kind === "vector" ? show("badge", "emblem", ["/src/emblem.svg"]) : layeredKit(t);
      const file = kind === "vector" ? "/src/emblem.svg" : "/src/base.svg";
      const lastPaint = () => t.paints.filter(({ canvas, draws }) => canvas.isConnected && draws.some((draw) => draw.includes(file))).at(-1);
      write.instructions.push(visitAt("1.0s", 1), visitAt("2.6s", 1.5), visitAt("3.4s", 1, 1));
      t.beat([write], 394);
      await drawAllUntil(t, () => appliedCount(t) === 1, "the show beat");
      t.beat([show("sigil", "blocker", ["/src/blocker.svg"])], 396);
      await until(() => t.rasters.some(({ src }) => src === "/src/blocker.svg"), "the next beat to wait for its picture");
      const span = t.spanOf("badge")!;
      await until(() => span.classList.contains("framed"), "the first visit");
      await until(() => lastPaint()?.width === 3600, "the drawing at the first visit");
      expect(appliedCount(t)).toBe(1);
      drawFrom(t.rasters.find(({ src }) => src === "/src/blocker.svg")!);
      await until(() => appliedCount(t) === 2, "the next beat to apply during the first visit");
      expect(span.style.getPropertyValue("scale")).toBe("1");
      await until(() => span.style.getPropertyValue("scale") === "1.5", "the visit to the narrower box");
      await until(() => lastPaint()?.width === 2880, "the drawing at the narrower box");
      await until(() => span.style.getPropertyValue("scale") === "1", "the return visit");
      await flushMicrotasks(20);
      expect(lastPaint()?.width).toBe(3600);
      expect(lastPaint()?.draws).toContain(`raster ${file} 3600x2025 @3600x2025`);
    },
  );

  test("a picture whose move only changes its styles, at a size the browser refuses, shows the placeholder when the move starts without asking again", async () => {
    const t = await setup({ holdRasters: true, timed: true });
    addStyles(t, ".badge .instance.framed { width: 400px !important; height: 225px !important; background-size: 75% 75% !important; }");
    const write = show("badge", "emblem", ["/src/emblem.svg"]);
    write.instructions.push(visitAt("0.75s", 1));
    t.beat([write], 400);
    await until(() => t.rasters.some(({ width }) => width === 900), "the drawing for the framed styles");
    for (const held of t.rasters) {
      if (held.width === 900) held.resolve(undefined);
      else drawFrom(held);
    }
    await until(() => appliedCount(t) === 1, "the show beat");
    const count = t.rasters.length;
    expect(t.reports).not.toHaveBeenCalled();
    await until(() => !!t.spanOf("badge")?.classList.contains("framed"), "the move");
    await flushMicrotasks(20);
    expect({
      placeholder: t.shadowOf("badge")?.querySelector("[data-undrawn]")?.getAttribute("data-undrawn"),
      asked: t.rasters.length - count,
      reports: t.reports.mock.calls.length,
    }).toEqual({ placeholder: "undrawn", asked: 0, reports: 1 });
  });

  const configurePoses = (t: Awaited<ReturnType<typeof setup>>) => {
    const sway = buildMorphRecipe("sway", { blend: "cut", keyframes: [{ offset: 0, face: { opacity: "1" } }, { offset: 1, face: { opacity: "50%" } }] } as never);
    const recipes = { talk: serializeMorphRecipe(talk({ blend: "cut", clips: [] })), sway: serializeMorphRecipe(sway) };
    const layered =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><image data-name="base" data-layer="0" x="0" y="0" width="100" height="100"/><g data-name="face"><image data-name="nova" data-layer="1" x="0" y="0" width="100" height="100"/></g></svg>';
    t.playback.configure({
      host: createMorphHost({
        service: new MorphBakeService(),
        channel: () => ({ recipes, variants: {} }),
        readSource: async (ref) => ({ text: ref.image === "kit" ? layered : talkingPortrait() }),
      }),
    });
  };

  const posedPicture = (kind: string) => {
    const write = show("badge", kind === "layered" ? "kit" : "nova", kind === "layered" ? ["/src/base.png", "/src/nova.svg"] : ["/src/nova.svg"]);
    const timing = { duration: 0.4, delay: 0, easing: "linear", iterations: 1, direction: "normal" } as never;
    const play = { ref: { morphs: ["talk"], key: `poses-${kind}`, image: "nova", selection: "{}", groups: ["mouth"] }, morph: "talk", timing, definition: "talk" };
    write.instructions[0]!.content!.morph = {
      plays:
        kind === "vector"
          ? [{ layer: 0, ...play }]
          : [
              {
                layer: 0,
                picture: {
                  span: 2,
                  files: [
                    { src: "/src/base.png", name: "base.png", layer: 0 },
                    { src: "/src/nova.svg", name: "nova.svg", layer: 1, plays: [play] },
                  ],
                },
                ref: { morphs: ["sway"], key: "poses-kit", image: "kit", selection: "{}", groups: [] },
                morph: "sway",
                timing,
                definition: "sway",
              },
            ],
      epoch: 0,
    } as never;
    return write;
  };

  test("a beat that replaces a pending move fires without waiting for the pose frames drawn for the move it replaces", async () => {
    const options = { timed: true, holdRasters: false };
    const t = await setup(options);
    configurePoses(t);
    t.beat([posedPicture("vector")], 402);
    await until(() => appliedCount(t) === 1, "the posed picture");
    options.holdRasters = true;
    const moving = (delay: string, zoom: number) => ({ target: "badge", instant: false, instructions: [visitAt(delay, zoom)] }) as WriteImageParams;
    t.beat([moving("3s", 1)], 404);
    await until(() => t.rasters.some(({ src, width }) => src === "svg" && width === 2400), "the replaced move's pose frame");
    const oldFrames = t.rasters.filter(({ src, width }) => src === "svg" && width === 2400);
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    await t.h.ui.onReceiveRequest({
      jsonrpc: "2.0",
      id: "apply-waiting-beat",
      method: "ui/update",
      params: { element: sigil.__sdId, style: { opacity: "0.5" }, breakpoints: {} },
    } as never);
    expect(appliedCount(t)).toBe(2);
    t.beat([moving("4s", 1.5)], 406);
    const drawn = new Set<Deferred>();
    const finishReplacing = () => {
      for (const held of t.rasters) {
        if (drawn.has(held) || oldFrames.includes(held)) continue;
        drawFrom(held);
        drawn.add(held);
      }
      return appliedCount(t) === 3;
    };
    await until(finishReplacing, "the replacing beat to fire while the replaced move's pose frame is still drawing");
    expect(t.spanOf("badge")?.classList.contains("framed")).toBe(false);
    for (const held of oldFrames) drawFrom(held);
  });

  test.each(["vector", "layered"])("a beat called off while it waits releases the %s picture's pose frames drawn for its move", async (kind) => {
    const options = { timed: true, holdRasters: false };
    const t = await setup(options);
    configurePoses(t);
    t.beat([posedPicture(kind)], 408);
    await until(() => appliedCount(t) === 1, "the posed picture");
    options.holdRasters = true;
    t.beat([{ target: "badge", instant: false, instructions: [visitAt("3s", 1)] } as WriteImageParams], 410);
    await until(() => t.rasters.some(({ src, width }) => src === "svg" && width === 2400), "the move's pose frames");
    const frames = new Map<Deferred, SvgLayerRaster>();
    for (let i = 0; i < 25; i++) {
      for (const held of t.rasters) {
        if (held.src === "svg" && held.width === 2400 && !frames.has(held)) frames.set(held, drawFrom(held));
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(appliedCount(t)).toBe(1);
    expect(frames.size).toBeGreaterThan(0);
    const released = () => [...frames.values()].map(({ release }) => vi.mocked(release).mock.calls.length);
    expect(released()).toEqual(Array(frames.size).fill(0));
    const span = t.spanOf("badge")!;
    t.h.ui.onDispose();
    await flushMicrotasks(20);
    expect(span.isConnected).toBe(true);
    expect(released()).toEqual(Array(frames.size).fill(1));
  });

  const landBeforeBeat = async (t: Awaited<ReturnType<typeof setup>>, count: number) => {
    const landed = new Map<Deferred, SvgLayerRaster>();
    await until(() => {
      for (const held of t.rasters) {
        if (landed.has(held)) continue;
        landed.set(held, drawFrom(held));
      }
      return appliedCount(t) === count;
    }, "the beat to apply");
    return landed;
  };

  test.each(["keeps", "changes"])("a picture shown and moved in one write whose framing %s its layers' blending is drawn at the moved box when the move starts", async (blending) => {
    const t = await setup({ holdRasters: true, timed: true });
    if (blending === "changes") addStyles(t, ".badge .instance.framed { background-blend-mode: multiply, normal !important; }");
    const write = show("badge", "emblem", ["/src/base.svg", "/src/top.svg"]);
    write.instructions.push(visitAt("0.75s", 1));
    t.beat([write], 412);
    const landed = await landBeforeBeat(t, 1);
    const span = t.spanOf("badge")!;
    const before = t.shadowOf("badge")!.querySelector("canvas")!;
    expect([before.width, before.height]).toEqual([1200, 675]);
    await until(() => span.classList.contains("framed"), "the move to start");
    await flushMicrotasks(20);
    const requested = [...landed.keys()].map(({ src, width, height }) => [src, width, height]);
    const drawn = t.paints.filter(({ canvas }) => canvas.isConnected).flatMap(({ draws }) => draws);
    expect(requested).toEqual(expect.arrayContaining([["/src/base.svg", 2400, 1350], ["/src/top.svg", 2400, 1350]]));
    expect(drawn).toEqual(expect.arrayContaining(["raster /src/base.svg 2400x1350 @2400x1350", "raster /src/top.svg 2400x1350 @2400x1350"]));
  });

  test("a drawing prepared for a move whose box changed before it started is released once the move has started", async () => {
    const options = { holdRasters: true, timed: true };
    const t = await setup(options);
    const write = show("badge", "emblem", ["/src/emblem.svg"]);
    write.instructions.push(visitAt("0.8s", 1));
    t.beat([write], 414);
    const landed = await landBeforeBeat(t, 1);
    const stale = [...landed].find(([held]) => held.width === 2400)?.[1];
    expect(stale).toBeDefined();
    expect(stale!.release).not.toHaveBeenCalled();
    addStyles(t, ".badge .instance.framed { width: 600px !important; height: 300px !important; }");
    options.holdRasters = false;
    const span = t.spanOf("badge")!;
    await until(() => span.classList.contains("framed"), "the move to start");
    await until(() => t.paints.some(({ canvas, width, height }) => canvas.isConnected && width === 1800 && height === 900), "the new box drawn");
    expect(appliedCount(t)).toBe(1);
    expect(stale!.release).toHaveBeenCalledTimes(1);
  });

  test("a move does not take a refusal made for raster sizes the picture's live styles no longer need", async () => {
    const options = { holdRasters: true, timed: true };
    const t = await setup(options);
    const write = show("badge", "emblem", ["/src/emblem.svg"]);
    write.instructions.push(visitAt("0.75s", 1));
    t.beat([write], 416);
    await until(() => t.rasters.some(({ width }) => width === 2400), "the raster for the move");
    t.rasters.find(({ width }) => width === 2400)!.resolve(undefined);
    drawFrom(t.rasters.find(({ width }) => width === 1200)!);
    await until(() => appliedCount(t) === 1, "the beat");
    expect(t.reports).not.toHaveBeenCalled();
    addStyles(t, ".badge .instance.framed { background-size: 75% 75% !important; }");
    options.holdRasters = false;
    const span = t.spanOf("badge")!;
    await until(() => span.classList.contains("framed"), "the move to start");
    await flushMicrotasks(20);
    expect(t.shadowOf("badge")?.querySelector("[data-undrawn]")).toBeNull();
    await until(() => t.paints.some(({ canvas, draws }) => canvas.isConnected && draws.some((draw) => draw.includes("1800x1013"))), "the live raster size drawn");
    expect(t.reports).not.toHaveBeenCalled();
  });

  test("each prepared box is taken only by the move it was prepared for, across two moves to equal boxes and a revisited box", async () => {
    const t = await setup({ holdRasters: true, timed: true });
    addStyles(t, '.badge .instance.framed[style*="scale: 1.5"] { width: 640px !important; height: 360px !important; }');
    const write = show("badge", "emblem", ["/src/emblem.svg"], { framing: { x: 0, y: 0.5, zoom: 1 } });
    write.instructions.push(visitAt("0.3s", 1.5), visitAt("0.9s", 1, 1), visitAt("1.5s", 1.5, 1));
    t.beat([write], 418);
    await drawAllUntil(t, () => appliedCount(t) === 1, "the show beat");
    const asked = t.rasters.length;
    const span = t.spanOf("badge")!;
    const canvas = t.shadowOf("badge")!.querySelector("canvas")!;
    const wide = [3600, 2025];
    const narrow = [2880, 1620];
    expect([canvas.width, canvas.height]).toEqual(wide);
    await until(() => span.style.getPropertyValue("scale") === "1.5", "the first move");
    await flushMicrotasks(20);
    expect([canvas.width, canvas.height]).toEqual(narrow);
    await until(() => span.style.getPropertyValue("scale") === "1", "the second move, back to the first box");
    await flushMicrotasks(20);
    expect([canvas.width, canvas.height]).toEqual(wide);
    await until(() => span.style.getPropertyValue("scale") === "1.5", "the third move, to a box equal to the first move's");
    await flushMicrotasks(20);
    expect([canvas.width, canvas.height]).toEqual(narrow);
    expect(canvas.parentElement!.style.width).toBe("640px");
    expect(t.rasters).toHaveLength(asked);
  });

  test("a move stopped by a later beat that is not measured releases the box prepared for it when it stops", async () => {
    const t = await setup({ holdRasters: true, timed: true });
    const applied = () => t.events.filter((event) => event === "applied").length;
    t.beat([show("badge", "emblem", ["/src/emblem.svg"])], 420);
    await until(() => t.rasters.length === 1, "the first raster");
    drawFrom(t.rasters[0]!);
    await until(() => applied() === 1, "the show beat");
    t.beat([{ target: "badge", instant: false, instructions: [visitAt("2s", 1)] } as WriteImageParams], 422);
    await until(() => t.rasters.length === 2, "the raster for the move");
    const prepared = drawFrom(t.rasters[1]!);
    await until(() => applied() === 2, "the moving beat");
    const settled = vi.spyOn(MeasureFrame.prototype, "settled").mockReturnValue(false);
    try {
      t.beat([{ target: "badge", instant: false, instructions: [visitAt("3s", 1)] } as WriteImageParams], 424);
      await until(() => applied() === 3, "the replacing beat, applied without being measured");
    } finally {
      settled.mockRestore();
    }
    await flushMicrotasks(20);
    expect(prepared.release).toHaveBeenCalledTimes(1);
  });

  test("a layered canvas's box for a pending move survives a rebuild and is released once when the picture is disposed", async () => {
    const t = await setup({ holdRasters: true, timed: true });
    addStyles(t, ".badge.blended .instance { background-blend-mode: multiply, normal, normal; }");
    const write = layeredKit(t);
    write.instructions.push(visitAt("5s", 1));
    t.beat([write], 426);
    const made = new Map<Deferred, SvgLayerRaster>();
    await until(() => {
      for (const held of t.rasters) if (!made.has(held)) made.set(held, drawFrom(held));
      return appliedCount(t) === 1;
    }, "the show and move beat");
    const prepared = [...made].find(([held]) => held.src === "/src/base.svg" && held.width === 2400)?.[1];
    expect(prepared).toBeDefined();
    const first = lastLayered(t)!.canvas;
    t.beat([], 428, badgeClass(t, "badge blended"));
    await until(() => {
      for (const held of t.rasters) if (!made.has(held)) made.set(held, drawFrom(held));
      return appliedCount(t) === 2 && !first.isConnected && !!lastLayered(t);
    }, "the layered canvas rebuilt");
    await flushMicrotasks(20);
    expect(prepared!.release).not.toHaveBeenCalled();
    t.playback.releaseWithin(t.h.overlay);
    expect(prepared!.release).toHaveBeenCalledTimes(1);
  });
});

describe("a ui/ message outside a beat waits for the pending beat's pictures instead of declaring them late (I-3518)", () => {
  const createIn = (parent: string | undefined, element: string, id: string) => ({
    jsonrpc: "2.0",
    id,
    method: "ui/create",
    params: { parent, element, type: "div", name: element, breakpoints: {} },
  });

  const batch = (t: Awaited<ReturnType<typeof setup>>, element: string) => {
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    t.h.ui.onReceiveNotification({ jsonrpc: "2.0", method: "ui/batch", params: { messages: [createIn(stage.__sdId, element, `batch-${element}`)] } } as never);
  };

  const undrawn = (t: Awaited<ReturnType<typeof setup>>, target: string) =>
    (Array.from(t.h.overlay.querySelectorAll(`.${target} > .image > .instance`)) as HTMLElement[]).some(
      (span) => !!span.querySelector(":scope > span.morph")?.shadowRoot?.querySelector("[data-undrawn]"),
    );

  const draw = (held: Deferred) => held.resolve(raster(held.src, held.width, held.height));

  test("a batch that arrives while a drawn picture's next picture is drawing keeps the drawn picture on screen, and applies once the beat fires", async () => {
    const t = await setup({ holdRasters: true, placeholders: true });
    t.beat([show("backdrop", "dusk", ["/src/dusk.svg"])], 60);
    await until(() => t.rasters.length === 1, "the first picture's raster");
    draw(t.rasters[0]!);
    await until(() => t.events.includes("applied") && !!t.shadowOf("backdrop")?.querySelector("canvas"), "the first picture drawn");
    const drawn = t.shadowOf("backdrop")!.querySelector("canvas")!;
    t.beat([show("backdrop", "dawn", ["/src/dawn.svg"])], 61);
    await until(() => t.rasters.length === 2, "the next picture's raster");
    batch(t, "made-later");
    await flushMicrotasks(20);
    expect(t.events.filter((event) => event === "applied")).toHaveLength(1);
    expect(drawn.isConnected).toBe(true);
    expect(undrawn(t, "backdrop")).toBe(false);
    expect(t.reports).not.toHaveBeenCalled();
    expect(t.h.overlay.querySelector(".made-later")).toBeNull();
    draw(t.rasters[1]!);
    await until(() => t.events.filter((event) => event === "applied").length === 2 && !!t.h.overlay.querySelector(".made-later"), "the beat and the batch after it");
    expect(t.shadowOf("backdrop")!.querySelector("canvas")).not.toBeNull();
    expect(undrawn(t, "backdrop")).toBe(false);
    expect(t.reports).not.toHaveBeenCalled();
  });

  test("a request that arrives while the beat's picture is drawing is answered after the beat fires, with no late placeholder", async () => {
    const t = await setup({ holdRasters: true, placeholders: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    t.beat([show("backdrop", "dusk", ["/src/dusk.svg"])], 62);
    await until(() => t.rasters.length === 1, "the beat's raster");
    let answered = false;
    const answer = t.h.ui.onReceiveRequest(createIn(stage.__sdId, "asked-later", "request-1") as never).then(() => {
      answered = true;
    });
    await flushMicrotasks(20);
    expect(answered).toBe(false);
    expect(t.events).toEqual([]);
    expect(t.reports).not.toHaveBeenCalled();
    draw(t.rasters[0]!);
    await answer;
    expect(t.events).toContain("applied");
    expect(t.h.overlay.querySelector(".asked-later")).not.toBeNull();
    expect(undrawn(t, "backdrop")).toBe(false);
    expect(t.reports).not.toHaveBeenCalled();
  });

  test("a batch that arrives while a beat's new element is veiled until its picture draws keeps the veil and the drawing", async () => {
    const t = await setup({ holdRasters: true, placeholders: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    const settled = vi.spyOn(MeasureFrame.prototype, "settled").mockReturnValue(false);
    try {
      t.beat([show("plaque", "emblem", ["/src/emblem.svg"])], 64, [
        { method: "ui/create", params: { parent: stage.__sdId, element: "veiled-plaque", type: "div", name: "plaque", breakpoints: {} } },
        { method: "ui/create", params: { parent: "veiled-plaque", element: "veiled-plaque-image", type: "div", name: "image", breakpoints: {} } },
      ]);
      await until(() => t.events.includes("applied") && t.rasters.length === 1, "the unmeasured beat and its raster");
    } finally {
      settled.mockRestore();
    }
    const plaque = t.h.overlay.querySelector(".plaque") as HTMLElement;
    expect(plaque.style.getPropertyValue("visibility")).toBe("hidden");
    batch(t, "made-after-veil");
    await flushMicrotasks(20);
    expect(t.h.overlay.querySelector(".made-after-veil")).toBeNull();
    expect(plaque.style.getPropertyValue("visibility")).toBe("hidden");
    expect(undrawn(t, "plaque")).toBe(false);
    expect(t.reports).not.toHaveBeenCalled();
    draw(t.rasters[0]!);
    await until(() => !!t.h.overlay.querySelector(".made-after-veil"), "the batch after the veil lifts");
    expect(plaque.style.getPropertyValue("visibility")).toBe("");
    expect(t.shadowOf("plaque")!.querySelector("canvas")).not.toBeNull();
    expect(undrawn(t, "plaque")).toBe(false);
    expect(t.reports).not.toHaveBeenCalled();
  });

  test("a skip that arrives while a cutscene request waits behind the drawing beat answers the request and never shows the cutscene", async () => {
    const t = await setup({ holdRasters: true, placeholders: true });
    t.beat([show("backdrop", "dusk", ["/src/dusk.svg"])], 66);
    await until(() => t.rasters.length === 1, "the beat's raster");
    let answered = false;
    void t.h.ui.onReceiveRequest({ jsonrpc: "2.0", id: "cutscene-1", method: "ui/play-cutscene", params: { src: "/src/intro.webm" } } as never).then(() => {
      answered = true;
    });
    await flushMicrotasks(20);
    expect(answered).toBe(false);
    t.h.ui.onReceiveNotification({ jsonrpc: "2.0", method: "ui/skip-cutscene", params: {} } as never);
    draw(t.rasters[0]!);
    await until(() => t.events.includes("applied") && answered, "the beat and the skipped cutscene's answer");
    await flushMicrotasks(20);
    expect(t.h.overlay.querySelector(".cutscene")).toBeNull();
    expect(undrawn(t, "backdrop")).toBe(false);
  });

  test("a newer display that arrives while a preview cutscene request waits behind the drawing beat answers the request and never shows the stale cutscene", async () => {
    const t = await setup({ holdRasters: true, placeholders: true });
    t.beat([show("backdrop", "dusk", ["/src/dusk.svg"])], 68);
    await until(() => t.rasters.length === 1, "the beat's raster");
    let answered = false;
    void t.h.ui
      .onReceiveRequest({ jsonrpc: "2.0", id: "cutscene-2", method: "ui/play-cutscene", params: { src: "/src/intro.webm", preview: true }, epoch: 5 } as never)
      .then(() => {
        answered = true;
      });
    await flushMicrotasks(20);
    expect(answered).toBe(false);
    t.h.ui.onReceiveNotification({ jsonrpc: "2.0", method: "game/executed", params: {}, epoch: 6 } as never);
    draw(t.rasters[0]!);
    await until(() => t.events.includes("applied") && answered, "the beat and the stale cutscene's answer");
    await flushMicrotasks(20);
    expect(t.h.overlay.querySelector(".cutscene")).toBeNull();
    expect(undrawn(t, "backdrop")).toBe(false);
  });
});
