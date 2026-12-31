import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createMorphHost, layeredMorphSource } from "@impower/sparkdown/src/morph/hosts";
import { buildMorphRecipe, serializeMorphRecipe } from "@impower/sparkdown/src/morph/recipe";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import type { MorphImageContent } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import type { LayeredPicture, WriteImageParams } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import type { Animation } from "@impower/spark-engine/src/game/modules/ui/types/Animation";
import { pictureViewOf } from "../../../spark-dom/src/utils/placePicture";
import { fixedSize, MorphPlayback, type PictureBitmap, type PictureCanvasContext } from "../../src/app/morph/MorphPlayback";
import type { SvgLayerRaster } from "../../src/app/morph/svgLayerFile";
import { createDOMHarness, flushMicrotasks, untilShown } from "./domTestHarness";

let beatNumber = 0;

vi.setConfig({ testTimeout: 60_000 });

const SOURCE = `replace layout stage {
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
replace layout main {
  talkbox {
    content #kind=dialogue #clear {
      text
    }
    content #kind=action #clear {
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
const SCREEN = { width: 960, height: 540 };
const NATURAL = { width: 960, height: 540 };

const fixed = (reach = 1) => fixedSize(NATURAL, { devicePixelRatio: DPR, screen: SCREEN } as Window & typeof globalThis, reach);

const composed = (width: number, height: number, drawn = fixed()) => {
  const across = Math.round(width * STYLE_SCALE * DPR);
  return across <= drawn.width ? [across, Math.round(height * STYLE_SCALE * DPR)] : [drawn.width, Math.round((height * drawn.width) / width)];
};

const SVG = { text: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540"/>', viewBox: true };

const vector = (src: string): PictureBitmap => ({ image: { src } as never, width: 960, height: 540, vector: { ...SVG, src } as never });
const bitmap = (src: string): PictureBitmap => ({ image: { src } as never, width: 960, height: 540 });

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

const clearBatchEntries = () => {
  for (const entry of [...performance.getEntriesByType("mark"), ...performance.getEntriesByType("measure")]) {
    if (entry.name.startsWith("batch ")) {
      performance.clearMarks(entry.name);
      performance.clearMeasures(entry.name);
    }
  }
};

beforeEach(clearBatchEntries);

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  clearBatchEntries();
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
    for (const doc of [win.document]) {
      clocks.push([doc, Object.getOwnPropertyDescriptor(doc, "timeline")]);
      Object.defineProperty(doc, "timeline", { configurable: true, value: { get currentTime() { return win.performance.now(); } } });
    }
  }
  Object.defineProperty(win, "devicePixelRatio", { configurable: true, value: DPR });
  Object.defineProperty(win, "screen", { configurable: true, value: SCREEN });
  const sheet = win.document.createElement("style");
  sheet.textContent = `.instance { width: ${BOX.width}px !important; height: ${BOX.height}px !important; background-size: 100% 100% !important; background-position: 0% 0% !important; background-repeat: no-repeat !important; } [style*="display: none"] .instance { width: auto !important; height: auto !important; } .sigil.wide .instance { width: 800px !important; height: 450px !important; } .sigil.half .instance { background-size: 50% 50% !important; } .plaque.wide .instance { width: 800px !important; height: 450px !important; } .backdrop.expanded ~ .sigil .instance { width: 800px !important; height: 450px !important; } .sigil.big .instance { width: 800px !important; height: 450px !important; } .stage > .backdrop[style*="position: absolute"] ~ .sigil .instance { width: 800px !important; height: 450px !important; } .stage > .sigil:first-child .instance { width: 800px !important; height: 450px !important; } .badge.wide .instance { width: 800px !important; height: 450px !important; } .badge.mid .instance:not(.framed) { width: 600px !important; height: 300px !important; } .badge .instance.framed { width: 800px !important; height: 450px !important; } .stage:has(.badge .instance.framed) .sigil.linked .instance { width: 800px !important; height: 450px !important; } .stage:has(.sigil .instance.framed) .badge .instance.framed { width: 1000px !important; height: 500px !important; } .content[data-kind=dialogue] > .text:not(:empty) ~ .plate .instance { width: 800px !important; height: 450px !important; } .stage > .badge:first-child .instance { width: 800px !important; height: 450px !important; } .stage > .fitted .instance:not(:has(> img.object[style*="aspect-ratio"])) { width: 0px !important; } .stage > .fitted .instance:has(> img.object[style*="aspect-ratio"]) { width: 600px !important; height: 300px !important; }`;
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
  const ui = h.ui as unknown as { applyBatch: (...args: unknown[]) => void };
  const apply = ui.applyBatch.bind(h.ui);
  ui.applyBatch = (...args: unknown[]) => {
    events.push("applied");
    apply(...args);
  };
  let id = 0;
  const beat = (writes: WriteImageParams[], line = 20, before: { method: string; params: unknown }[] = []) => {
    h.ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "ui/batch",
      params: { beat: ++beatNumber,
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
  const pending = () => (h.overlay as HTMLElement & { __sdBatch?: unknown }).__sdBatch !== undefined;
  const canvasOf = (target: string) => shadowOf(target)?.querySelector("canvas") ?? null;
  const shownPaints = (target: string) => {
    const canvas = canvasOf(target);
    return paints.filter((paint) => paint.canvas === canvas).map((paint) => `paint ${paint.width}x${paint.height}`);
  };
  const fromApplied = () => events.slice(events.indexOf("applied"));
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
  return { h, win, events, paints, rasters, reports, beat, spanOf, shadowOf, canvasOf, shownPaints, fromApplied, pending, playback };
}

const marks = (line: number) =>
  Object.fromEntries(
    performance
      .getEntriesByType("mark")
      .filter((entry) => entry.name.includes(`main.sd:${line + 1} #`))
      .map((entry) => [entry.name.split(" ")[1], entry.startTime]),
  );

const applied = (t: Awaited<ReturnType<typeof setup>>) => t.events.filter((event) => event === "applied").length;

const beforeApplied = (t: Awaited<ReturnType<typeof setup>>) => t.events.slice(0, t.events.indexOf("applied")).filter((event) => event.startsWith("paint"));

const lastDraw = (t: Awaited<ReturnType<typeof setup>>, canvas: HTMLCanvasElement) => t.paints.filter((paint) => paint.canvas === canvas).at(-1)?.draws[0];

const firedWithoutRaster = async (t: Awaited<ReturnType<typeof setup>>, target: string, box: [number, number]) => {
  await until(() => applied(t) === 2, "the beat");
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(t.rasters).toHaveLength(1);
  const canvas = t.canvasOf(target)!;
  expect([canvas.width, canvas.height]).toEqual(composed(box[0], box[1]));
  expect(lastDraw(t, canvas)).toMatch(new RegExp(`^raster [^ ]+ ${t.rasters[0]!.width}x${t.rasters[0]!.height} `));
};

describe("a vector picture's rest pose is drawn on a canvas before its beat fires (#2810)", () => {
  test("it is drawn once, at its fixed size for the beat's largest framing and scale keyframes, painted before the beat is applied and at its box as it applies, and not again when the move starts", async () => {
    const t = await setup({ holdRasters: true });
    const lift = { ...grow, $name: "lift", keyframes: [{ transform: "scale(1)" }, { transform: "scale(1.2, 1.1)" }] } as unknown as Animation;
    t.beat([
      {
        ...show("backdrop", "dusk", ["/src/dusk.svg"], { framing: { x: 0.5, y: 0.5, zoom: 2 }, enter: grow }),
        instructions: [
          { ...show("backdrop", "dusk", ["/src/dusk.svg"], { framing: { x: 0.5, y: 0.5, zoom: 2 }, enter: grow }).instructions[0]!, targetAnimations: [lift] },
          { control: "animate" },
        ],
        travels: [{ instruction: 1, framing: { x: 0.5, y: 0.5, zoom: 3 }, timing: { delay: "0s", duration: "2s", easing: "linear" } }],
      },
    ]);
    await until(() => t.rasters.length === 1, "the raster");
    const size = fixed(3 * 1.25 * 1.2);
    const asked = t.rasters[0]!;
    expect([asked.width, asked.height]).toEqual([size.width, size.height]);
    expect(t.events).not.toContain("applied");
    asked.resolve(raster(asked.src, asked.width, asked.height));
    await until(() => t.events.includes("applied"), "the beat");
    expect(beforeApplied(t).length).toBeGreaterThan(0);
    const span = t.spanOf("backdrop")!;
    expect(span.style.getPropertyValue("visibility")).toBe("");
    expect(span.style.getPropertyValue("background-image")).toBe("none");
    expect(t.shadowOf("backdrop")!.querySelectorAll("canvas")).toHaveLength(1);
    expect(lastDraw(t, t.canvasOf("backdrop")!)).toMatch(new RegExp(`^raster /src/dusk.svg ${size.width}x${size.height} `));
    const painted = t.shownPaints("backdrop");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.shownPaints("backdrop")).toEqual(painted);
    expect(t.rasters).toHaveLength(1);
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
    const staged = beforeApplied(t);
    expect(staged).toHaveLength(3);
    const entries = marks(30);
    expect(entries["ready"]).toBeGreaterThanOrEqual(Math.max(...t.paints.slice(0, staged.length).map((paint) => paint.at)));
    expect(entries["fired"]).toBeGreaterThanOrEqual(entries["ready"]!);
  });
});

describe("the beat's drawing barrier holds against what follows it (#2810)", () => {
  test("a beat that arrives while an earlier beat waits for its drawing waits behind it, and each fires only once drawn", async () => {
    const t = await setup({ holdRasters: true });
    t.beat([show("backdrop", "dusk", ["/src/dusk.svg"])], 50);
    await until(() => t.rasters.length === 1, "the first raster");
    t.beat([show("sigil", "emblem", ["/src/emblem.svg"])], 52);
    await flushMicrotasks(20);
    expect(applied(t)).toBe(0);
    expect(marks(52)["received"]).toBeDefined();
    const first = t.rasters[0]!;
    first.resolve(raster(first.src, first.width, first.height));
    await until(() => t.rasters.length === 2, "the second beat's raster");
    expect(applied(t)).toBe(1);
    expect(t.spanOf("sigil")).toBeUndefined();
    const second = t.rasters[1]!;
    second.resolve(raster(second.src, second.width, second.height));
    await until(() => applied(t) === 2, "the second beat");
    expect(t.spanOf("sigil")).toBeDefined();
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

  test("a beat that changes the target's picture styles before its write draws the picture once at its fixed size, and not again after", async () => {
    const t = await setup({ holdRasters: true });
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    sigil.className = "sigil half";
    t.beat([show("sigil", "emblem", ["/src/emblem.svg"])], 64, [{ method: "ui/update", params: { element: sigil.__sdId, attributes: { class: "sigil" }, breakpoints: {} } }]);
    await until(() => t.rasters.length === 1, "the raster");
    const asked = t.rasters[0]!;
    expect([asked.width, asked.height]).toEqual([fixed().width, fixed().height]);
    asked.resolve(raster(asked.src, asked.width, asked.height));
    await until(() => t.events.includes("applied"), "the beat");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(applied(t)).toBe(1);
    expect(t.rasters).toHaveLength(1);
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

  test("a beat that widens the target before its write draws the picture once at its fixed size, and shows it at the widened box as it fires", async () => {
    const t = await setup({ holdRasters: true });
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    t.beat([show("sigil", "emblem", ["/src/emblem.svg"])], 60, [{ method: "ui/update", params: { element: sigil.__sdId, attributes: { class: "sigil wide" }, breakpoints: {} } }]);
    await until(() => t.rasters.length === 1, "the raster");
    expect(sigil.className).toBe("sigil");
    const asked = t.rasters[0]!;
    expect([asked.width, asked.height]).toEqual([fixed().width, fixed().height]);
    asked.resolve(raster(asked.src, asked.width, asked.height));
    await until(() => t.events.includes("applied"), "the beat");
    expect(sigil.className).toBe("sigil wide");
    const canvas = t.canvasOf("sigil")!;
    expect([canvas.width, canvas.height]).toEqual(composed(800, 450));
    expect(lastDraw(t, canvas)).toMatch(new RegExp(`^raster /src/emblem.svg ${asked.width}x${asked.height} `));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.rasters).toHaveLength(1);
  });

  test("scale functions in one keyframe compose", async () => {
    const t = await setup({ holdRasters: true });
    const twice = { ...grow, $name: "twice", keyframes: [{ transform: "scale(1)" }, { transform: "scale(2) scale(1.5)", scale: "1.1" }] } as unknown as Animation;
    t.beat([show("backdrop", "dusk", ["/src/dusk.svg"], { enter: twice })], 62);
    await until(() => t.rasters.length === 1, "the raster");
    const size = fixed(2 * 1.5 * 1.1);
    expect([t.rasters[0]!.width, t.rasters[0]!.height]).toEqual([size.width, size.height]);
  });
});

const plaque = (stage: string, style?: Record<string, string>) => [
  { method: "ui/create", params: { parent: stage, element: "made-plaque", type: "div", name: "plaque", ...(style ? { style } : {}), breakpoints: {} } },
  { method: "ui/create", params: { parent: "made-plaque", element: "made-plaque-image", type: "div", name: "image", breakpoints: {} } },
];

describe("a beat's created targets are made and shown with the beat (#2810)", () => {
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
    expect(beforeApplied(t)).toHaveLength(2);
    expect(t.rasters).toHaveLength(1);
    expect(t.h.overlay.querySelectorAll(".sigil > .image > .instance")).toHaveLength(2);
  });

  test("a beat torn down before it fires leaves nothing of itself in the stage or beside it, and copies nothing of the screen", async () => {
    const t = await setup({ holdRasters: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    const parent = t.h.overlay.parentElement!;
    const page = t.h.overlay.ownerDocument;
    const around = () => Array.from(parent.children).filter((el) => el !== t.h.overlay);
    const outside = () => Array.from(page.querySelectorAll(".instance")).filter((span) => !t.h.overlay.contains(span));
    const before = around();
    t.beat([show("plaque", "emblem", ["/src/emblem.svg"])], 72, plaque(stage.__sdId!));
    await until(() => t.rasters.length === 1, "the raster");
    expect(t.h.overlay.querySelector(".plaque")).toBeNull();
    expect(page.querySelectorAll("iframe")).toHaveLength(0);
    expect(page.querySelectorAll(".plaque")).toHaveLength(0);
    expect(outside()).toHaveLength(1);
    t.h.ui.onDispose();
    expect(t.h.overlay.querySelector(".plaque")).toBeNull();
    expect(outside()).toHaveLength(0);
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
    expect(beforeApplied(t)).toHaveLength(1);
    expect((t.h.overlay.querySelector(".bare > .image") as HTMLElement).style.getPropertyValue("visibility")).toBe("");
  });

  test("a target the beat makes and then widens is drawn at its fixed size", async () => {
    const t = await setup({ holdRasters: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    t.beat([show("plaque", "emblem", ["/src/emblem.svg"])], 76, [
      ...plaque(stage.__sdId!),
      { method: "ui/update", params: { element: "made-plaque", attributes: { class: "plaque wide" }, breakpoints: {} } },
    ]);
    await until(() => t.rasters.length === 1, "the raster");
    expect([t.rasters[0]!.width, t.rasters[0]!.height]).toEqual([fixed().width, fixed().height]);
  });

  test("a target the beat makes and then scales up is drawn at its fixed size for that scale", async () => {
    const t = await setup({ holdRasters: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    const double = { ...grow, $name: "double", keyframes: [{ scale: "1" }, { scale: "2" }] } as unknown as Animation;
    t.beat([show("plaque", "emblem", ["/src/emblem.svg"])], 78, [
      ...plaque(stage.__sdId!),
      { method: "ui/animate", params: { effects: [{ element: "made-plaque", animations: [double] }] } },
    ]);
    await until(() => t.rasters.length === 1, "the raster");
    expect([t.rasters[0]!.width, t.rasters[0]!.height]).toEqual([fixed(2).width, fixed(2).height]);
  });

  test("a target the beat makes with several class names and then scales up is drawn at its fixed size for that scale, and shown in it", async () => {
    const t = await setup({ holdRasters: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    const double = { ...grow, $name: "double", keyframes: [{ scale: "1" }, { scale: "2" }] } as unknown as Animation;
    t.beat([show("plaque hero", "emblem", ["/src/emblem.svg"])], 80, [
      { method: "ui/create", params: { parent: stage.__sdId, element: "made-hero", type: "div", name: "plaque hero", breakpoints: {} } },
      { method: "ui/create", params: { parent: "made-hero", element: "made-hero-image", type: "div", name: "image", breakpoints: {} } },
      { method: "ui/animate", params: { effects: [{ element: "made-hero", animations: [double] }] } },
    ]);
    await until(() => t.rasters.length === 1, "the raster");
    expect([t.rasters[0]!.width, t.rasters[0]!.height]).toEqual([fixed(2).width, fixed(2).height]);
    t.rasters[0]!.resolve(raster(t.rasters[0]!.src, t.rasters[0]!.width, t.rasters[0]!.height));
    await until(() => t.events.includes("applied"), "the beat");
    expect(t.h.overlay.querySelector(".hero > .image > .instance")?.shadowRoot?.querySelector("canvas")).not.toBeNull();
  });

  test("a target the beat makes and names by element is drawn at its fixed size for the scale the beat gives it", async () => {
    const t = await setup({ holdRasters: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    const double = { ...grow, $name: "double", keyframes: [{ scale: "1" }, { scale: "2" }] } as unknown as Animation;
    t.beat([{ ...show("portrait", "emblem", ["/src/emblem.svg"]), elements: ["made-plaque"] }], 82, [
      ...plaque(stage.__sdId!),
      { method: "ui/animate", params: { effects: [{ element: "made-plaque", animations: [double] }] } },
    ]);
    await until(() => t.rasters.length === 1, "the raster");
    expect([t.rasters[0]!.width, t.rasters[0]!.height]).toEqual([fixed(2).width, fixed(2).height]);
  });

  test("two targets the beat makes and scales up side by side draw the picture at the larger scale, not at both scales multiplied", async () => {
    const t = await setup({ holdRasters: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    const double = { ...grow, $name: "double", keyframes: [{ scale: "1" }, { scale: "2" }] } as unknown as Animation;
    t.beat([show("plaque", "emblem", ["/src/emblem.svg"])], 84, [
      ...plaque(stage.__sdId!),
      { method: "ui/create", params: { parent: stage.__sdId, element: "made-plaque-2", type: "div", name: "plaque", breakpoints: {} } },
      { method: "ui/create", params: { parent: "made-plaque-2", element: "made-plaque-2-image", type: "div", name: "image", breakpoints: {} } },
      { method: "ui/animate", params: { effects: [{ element: "made-plaque", animations: [double] }, { element: "made-plaque-2", animations: [double] }] } },
    ]);
    await until(() => t.rasters.length >= 1, "the raster");
    await flushMicrotasks(20);
    expect(t.rasters.map(({ width, height }) => [width, height])).toEqual([[fixed(2).width, fixed(2).height]]);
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
  test("a beat that zooms a shown picture whose zoom was not predicted fires with no new raster, and shows its drawing enlarged", async () => {
    const t = await setup({ holdRasters: true });
    const { first } = await shown(t, 90);
    t.beat(
      [
        {
          target: "sigil",
          instant: false,
          instructions: [{ control: "animate" }],
          travels: [{ instruction: 0, framing: { x: 0.5, y: 0.5, zoom: 2 }, timing: { delay: "0s", duration: "1s", easing: "linear" } }],
        } as never,
      ],
      92,
    );
    await until(() => applied(t) === 2, "the zooming beat");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.rasters).toEqual([first]);
    expect(lastDraw(t, t.canvasOf("sigil")!)).toMatch(new RegExp(`^raster /src/emblem.svg ${first.width}x${first.height} `));
  });

  test("widening a shown picture fires with no new raster, and its canvas is at the new display size", async () => {
    const t = await setup({ holdRasters: true });
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    await shown(t, 94);
    t.beat([show("sigil", "emblem", ["/src/emblem.svg"])], 96, [{ method: "ui/update", params: { element: sigil.__sdId, attributes: { class: "sigil wide" }, breakpoints: {} } }]);
    await firedWithoutRaster(t, "sigil", [800, 450]);
    expect(sigil.className).toBe("sigil wide");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.rasters).toHaveLength(1);
  });
});

describe("a beat that frames or moves a shown picture at the same zoom fires with no new raster (#2888)", () => {
  test("a beat that changes a shown picture's framing fires with no new raster, and its canvas is at the framed box as it fires", async () => {
    const t = await setup({ holdRasters: true });
    t.beat([show("badge", "emblem", ["/src/emblem.svg"])], 140);
    await until(() => t.rasters.length === 1, "the first raster");
    const first = t.rasters[0]!;
    first.resolve(raster(first.src, first.width, first.height));
    await until(() => t.events.includes("applied"), "the first beat");
    await new Promise((resolve) => setTimeout(resolve, 50));
    const span = t.spanOf("badge")!;
    t.beat([show("badge", "emblem", ["/src/emblem.svg"], { framing: { x: 0, y: 0.5, zoom: 1 } })], 142);
    await firedWithoutRaster(t, "badge", [800, 450]);
    expect(t.spanOf("badge")).toBe(span);
    expect(span.classList.contains("framed")).toBe(true);
    expect((t.canvasOf("badge")!.parentElement!.getAttribute("style") ?? "").includes("width:800px;height:450px")).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.rasters).toHaveLength(1);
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
    const before = [canvas.width, canvas.height];
    const reframe = show("badge", "emblem", ["/src/emblem.svg"], { framing: { x: 0, y: 0.5, zoom: 1 } });
    reframe.instructions.push({ control: "animate" });
    reframe.travels = [{ instruction: 1, framing: { x: 1, y: 0.5, zoom: 2 }, timing: { delay: "0s", duration: "2s", easing: "linear" } }];
    t.beat([reframe], 146);
    await until(() => t.rasters.length === 2, "the raster at the fixed size for the move's zoom");
    await flushMicrotasks(20);
    expect([t.rasters[1]!.width, t.rasters[1]!.height]).toEqual([fixed(2).width, fixed(2).height]);
    expect(applied(t)).toBe(1);
    expect(span.classList.contains("framed")).toBe(false);
    expect(canvas.parentElement!.getAttribute("style")).toBe(style);
    expect([canvas.width, canvas.height]).toEqual(before);
  });

  test("a move that starts as the beat applies, on a picture shown without framing, fires with no new raster, and its canvas is at the box the move frames it in", async () => {
    const t = await setup({ holdRasters: true });
    t.beat([show("badge", "emblem", ["/src/emblem.svg"])], 148);
    await until(() => t.rasters.length === 1, "the first raster");
    const first = t.rasters[0]!;
    first.resolve(raster(first.src, first.width, first.height));
    await until(() => t.events.includes("applied"), "the first beat");
    await new Promise((resolve) => setTimeout(resolve, 50));
    const span = t.spanOf("badge")!;
    t.beat(
      [
        {
          target: "badge",
          instant: false,
          instructions: [{ control: "animate" }],
          travels: [{ instruction: 0, framing: { x: 0, y: 0.5, zoom: 1 }, timing: { delay: "0s", duration: "1s", easing: "linear" } }],
        } as never,
      ],
      150,
    );
    await firedWithoutRaster(t, "badge", [800, 450]);
    expect(span.classList.contains("framed")).toBe(true);
  });

  test.each(["0s", "1s"])(
    "a picture the beat shows and starts moving in the same write is drawn once at its fixed size, and its canvas is at the box the move frames it in as it fires (duration %s)",
    async (duration) => {
      const t = await setup({ holdRasters: true });
      const write = show("badge", "emblem", ["/src/emblem.svg"]);
      write.instructions.push({ control: "animate" });
      write.travels = [{ instruction: 1, timing: { delay: "0s", duration, easing: "linear" } }];
      t.beat([write], 164);
      await until(() => t.rasters.length > 0, "the first raster");
      await flushMicrotasks(20);
      expect(t.rasters.map(({ width, height }) => [width, height])).toEqual([[fixed().width, fixed().height]]);
      for (const held of t.rasters) held.resolve(raster(held.src, held.width, held.height));
      await until(() => t.events.includes("applied"), "the beat");
      const canvas = t.canvasOf("badge")!;
      expect(t.spanOf("badge")!.classList.contains("framed")).toBe(true);
      expect([canvas.width, canvas.height]).toEqual(composed(800, 450));
    },
  );
});

describe("a later beat's layout changes recompose every shown picture with no new raster (#2810)", () => {
  test("a sibling's change that widens a shown picture fires with no new raster, and its canvas is at the new size", async () => {
    const t = await setup({ holdRasters: true });
    const backdrop = t.h.overlay.querySelector(".backdrop") as HTMLElement & { __sdId?: string };
    await shown(t, 102);
    t.beat([], 104, [{ method: "ui/update", params: { element: backdrop.__sdId, attributes: { class: "backdrop expanded" }, breakpoints: {} } }]);
    await firedWithoutRaster(t, "sigil", [800, 450]);
  });

  test("a beat that removes a sibling, making a shown picture wider, fires with no new raster, and its canvas is at the new size", async () => {
    const t = await setup({ holdRasters: true });
    const backdrop = t.h.overlay.querySelector(".backdrop") as HTMLElement & { __sdId?: string };
    await shown(t, 114);
    t.beat([], 116, [{ method: "ui/destroy", params: { element: backdrop.__sdId } }]);
    await firedWithoutRaster(t, "sigil", [800, 450]);
    expect(backdrop.isConnected).toBe(false);
  });

  test("a beat that only animates a shown picture's element to twice its scale fires with no new raster, and shows its drawing enlarged", async () => {
    const t = await setup({ holdRasters: true });
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    const { first } = await shown(t, 118);
    const double = { ...grow, $name: "double", keyframes: [{ scale: "1" }, { scale: "2" }] } as unknown as Animation;
    t.beat([], 120, [{ method: "ui/animate", params: { effects: [{ element: sigil.__sdId, animations: [double] }] } }]);
    await until(() => applied(t) === 2, "the beat");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.rasters).toEqual([first]);
  });

});

describe("a vector picture in an element the beat reveals or creates (#2810)", () => {
  test("in an element the beat reveals, it is drawn before the beat at its fixed size, the element stays hidden until the beat, and nothing is painted again once it shows", async () => {
    const t = await setup({ holdRasters: true });
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    sigil.style.setProperty("display", "none");
    t.beat([show("sigil", "emblem", ["/src/emblem.svg"])], 20, [{ method: "ui/update", params: { element: sigil.__sdId, style: { display: null }, breakpoints: {} } }]);
    await until(() => t.rasters.length === 1, "the raster to be asked for");
    const asked = t.rasters[0]!;
    expect([asked.width, asked.height]).toEqual([fixed().width, fixed().height]);
    expect(sigil.style.getPropertyValue("display")).toBe("none");
    expect(t.events).not.toContain("applied");
    asked.resolve(raster(asked.src, asked.width, asked.height));
    await until(() => t.events.includes("applied"), "the beat");
    expect(sigil.style.getPropertyValue("display")).toBe("");
    const canvas = t.canvasOf("sigil")!;
    expect([canvas.width, canvas.height]).toEqual(composed(BOX.width, BOX.height));
    const painted = t.shownPaints("sigil");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.shownPaints("sigil")).toEqual(painted);
    expect(t.rasters).toHaveLength(1);
  });

  test("in an element that stays hidden, it is placed when a later beat shows the element, at the scale the page's styles give it there", async () => {
    const t = await setup({ holdRasters: true, stretchOf: (el) => (el.ownerDocument.body.contains(el) ? undefined : { x: 1, y: 1 }) });
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    sigil.style.setProperty("display", "none");
    t.beat([show("sigil", "emblem", ["/src/emblem.svg"])], 22);
    await until(() => t.rasters.length === 1, "the raster to be asked for");
    const asked = t.rasters[0]!;
    asked.resolve(raster(asked.src, asked.width, asked.height));
    await until(() => t.events.includes("applied"), "the beat");
    await new Promise((resolve) => setTimeout(resolve, 100));
    t.beat([], 24, [{ method: "ui/update", params: { element: sigil.__sdId, style: { display: null }, breakpoints: {} } }]);
    await until(() => applied(t) === 2, "the beat that shows it");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const canvas = t.canvasOf("sigil")!;
    expect([canvas.width, canvas.height]).toEqual(composed(BOX.width, BOX.height));
    expect(t.rasters).toHaveLength(1);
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
    const staged = beforeApplied(t);
    expect(staged).toHaveLength(1);
    expect(marks(40)["ready"]).toBeGreaterThanOrEqual(Math.max(...t.paints.slice(0, staged.length).map((paint) => paint.at)));
    expect(marks(40)["fired"]).toBeGreaterThanOrEqual(marks(40)["ready"]!);
  });

  test("an element the beat creates and marks as arriving is made with its arrival mark as the beat fires, and keeps it (#2746)", async () => {
    const t = await setup({ holdRasters: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    const marksSeen: (string | null)[] = [];
    const observer = new t.win.MutationObserver((records) => {
      for (const record of records) {
        if ((record.target as HTMLElement & { __sdId?: string }).__sdId === "made-plaque") {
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

const KIT_CONTEXT = {
  image: Object.fromEntries(KIT.map((name) => [name, { $type: "image", $name: name, src: `/src/${name}.png`, uri: `file:///${name}.png` }])),
  layeredimage: {
    kit: {
      $type: "layeredimage",
      $name: "kit",
      assets: { base: { $type: "image", $name: "base" }, "mouth.closed default": { $type: "image", $name: "closed" }, "mouth.open": { $type: "image", $name: "open" } },
    },
  },
};

describe("a layered bitmap picture a morph plays on is drawn before its beat fires (#2810)", () => {
  test("when its morph's drawing is not ready at the timeout, the beat applies with its still picture and the game warns once", async () => {
    const t = await setup();
    t.h.ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "assets/configure",
      params: { predictBytes: 0, loadBytes: 0, trimLayers: true, beatTimeout: 0.05 },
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

  test("a beat that widens a shown layered picture with an SVG layer, whose morph canvas is drawn, fires with no new raster and paints that canvas at the new size from the same drawing", async () => {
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
    const badge = t.h.overlay.querySelector(".badge") as HTMLElement & { __sdId?: string };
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
    ], 20, [{ method: "ui/update", params: { element: badge.__sdId, style: { display: null }, breakpoints: {} } }]);
    await until(() => t.events.includes("applied"), "the first beat");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const morph = () => t.paints.filter((paint) => !!t.shadowOf("badge")?.contains(paint.canvas) && paint.draws.some((draw) => draw.includes("/src/closed.png")));
    expect(morph().length).toBeGreaterThan(0);
    const before = morph().at(-1)!;
    expect([before.width, before.height]).toEqual(composed(BOX.width, BOX.height));
    const baseOf = (paint: (typeof t.paints)[number]) => paint.draws.find((draw) => draw.startsWith("raster /src/base.svg "))?.split(" @")[0];
    expect(baseOf(before)).toBeDefined();
    options.holdRasters = true;
    t.beat([], 122, [{ method: "ui/update", params: { element: badge.__sdId, attributes: { class: "badge wide" }, breakpoints: {} } }]);
    await until(() => applied(t) === 2, "the widening beat");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(t.rasters).toHaveLength(0);
    const after = morph().at(-1)!;
    expect([after.width, after.height]).toEqual(composed(800, 450));
    expect(baseOf(after)).toBe(baseOf(before));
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
      params: { predictBytes: 0, loadBytes: 0, trimLayers: true, beatTimeout: 0.05 },
    } as never);
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    t.beat([show("sigil", "dusk", ["/src/dusk.svg"])], 20, [{ method: "ui/update", params: { element: sigil.__sdId, style: { display: null }, breakpoints: {} } }]);
    await until(() => t.events.includes("applied"), "the beat after its timeout");
    expect(t.shadowOf("sigil")?.querySelector("[data-undrawn]")?.getAttribute("data-undrawn")).toBe("late");
    finish!();
    await until(() => !!t.shadowOf("sigil")?.querySelector("canvas"), "the drawing");
    expect(t.shadowOf("sigil")!.querySelector("[data-undrawn]")).toBeNull();
    expect(t.reports).toHaveBeenCalledTimes(1);
  });

  test("a vector picture a morph plays on, neither of whose drawings is ready at the timeout, warns once", async () => {
    const t = await setup({ holdRasters: true, placeholders: true });
    t.h.ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "assets/configure",
      params: { predictBytes: 0, loadBytes: 0, trimLayers: true, beatTimeout: 0.05 },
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
      params: { predictBytes: 0, loadBytes: 0, trimLayers: true, beatTimeout: 0.05 },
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
      params: { predictBytes: 0, loadBytes: 0, trimLayers: true, beatTimeout: 0.05 },
    } as never);
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    t.beat([show("sigil", "dusk", ["/src/dusk.svg"])], 20, [{ method: "ui/update", params: { element: sigil.__sdId, style: { display: null }, breakpoints: {} } }]);
    await until(() => t.events.includes("applied"), "the beat after its timeout");
    expect(t.events).toEqual(["applied"]);
    const shadow = t.shadowOf("sigil")!;
    expect(shadow.querySelector("[data-undrawn]")?.getAttribute("data-undrawn")).toBe("late");
    expect(t.reports).toHaveBeenCalledTimes(1);
    expect(t.reports).toHaveBeenCalledWith({ image: "dusk", file: "dusk.svg", reason: "late", placeholder: true });
    const asked = t.rasters[0]!;
    asked.resolve(raster(asked.src, asked.width, asked.height));
    await until(() => !!t.shadowOf("sigil")?.querySelector("canvas"), "the drawing");
    expect(t.shadowOf("sigil")!.querySelector("[data-undrawn]")).toBeNull();
    expect([asked.width, asked.height]).toEqual([fixed().width, fixed().height]);
    expect(t.events).toEqual(["applied", `paint ${composed(BOX.width, BOX.height).join("x")}`]);
    expect(t.reports).toHaveBeenCalledTimes(1);
  });
});

describe("a beat waits for its pictures without touching the shown stage (#2837)", () => {
  test("a beat that widens a shown picture's target and zooms it, with the zoom not predicted, fires with no new raster", async () => {
    const t = await setup({ holdRasters: true });
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    const { first } = await shown(t, 180);
    t.beat(
      [
        {
          target: "sigil",
          instant: false,
          instructions: [{ control: "animate" }],
          travels: [{ instruction: 0, framing: { x: 0.5, y: 0.5, zoom: 2 }, timing: { delay: "0s", duration: "1s", easing: "linear" } }],
        } as never,
      ],
      182,
      [{ method: "ui/update", params: { element: sigil.__sdId, attributes: { class: "sigil wide" }, breakpoints: {} } }],
    );
    await until(() => applied(t) === 2, "the beat");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.rasters).toEqual([first]);
    expect(sigil.className).toBe("sigil wide");
    expect(lastDraw(t, t.canvasOf("sigil")!)).toMatch(new RegExp(`^raster /src/emblem.svg ${first.width}x${first.height} `));
  });

  test("a text write that reflows a shown picture's box fires with no new raster, and its canvas is at the new box", async () => {
    const t = await setup({ holdRasters: true });
    const dialogue = t.h.overlay.querySelector(".content[data-kind=dialogue]") as HTMLElement & { __sdId?: string };
    for (const params of [
      { parent: dialogue.__sdId, element: "made-plate", type: "div", name: "plate", breakpoints: {} },
      { parent: "made-plate", element: "made-plate-image", type: "div", name: "image", breakpoints: {} },
    ]) {
      await t.h.ui.onReceiveRequest({ jsonrpc: "2.0", id: params.element, method: "ui/create", params } as never);
    }
    t.beat([show("plate", "emblem", ["/src/emblem.svg"])], 184);
    await until(() => t.rasters.length === 1, "the first raster");
    const first = t.rasters[0]!;
    expect([first.width, first.height]).toEqual([fixed().width, fixed().height]);
    first.resolve(raster(first.src, first.width, first.height));
    await until(() => t.events.includes("applied"), "the first beat");
    await new Promise((resolve) => setTimeout(resolve, 50));
    t.beat([], 186, [{ method: "ui/write-text", params: { target: "content", instructions: [{ text: "A line long enough to wrap." }], instant: true } }]);
    await firedWithoutRaster(t, "plate", [800, 450]);
    expect(t.h.overlay.querySelector(".content[data-kind=dialogue] > .text")!.textContent).toContain("A line long enough to wrap.");
  });

  test("a beat that removes the siblings before a shown picture, so that a style for a first child widens it, fires with no new raster, and its canvas is at the new box", async () => {
    const t = await setup({ holdRasters: true });
    const backdrop = t.h.overlay.querySelector(".backdrop") as HTMLElement & { __sdId?: string };
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    t.beat([show("badge", "emblem", ["/src/emblem.svg"])], 188);
    await until(() => t.rasters.length === 1, "the first raster");
    const first = t.rasters[0]!;
    first.resolve(raster(first.src, first.width, first.height));
    await until(() => t.events.includes("applied"), "the first beat");
    await new Promise((resolve) => setTimeout(resolve, 50));
    t.beat([], 190, [
      { method: "ui/destroy", params: { element: backdrop.__sdId } },
      { method: "ui/destroy", params: { element: sigil.__sdId } },
    ]);
    await firedWithoutRaster(t, "badge", [800, 450]);
    expect(backdrop.isConnected || sigil.isConnected).toBe(false);
  });

  test("while a beat waits for its drawing, nothing in the shown stage is made, moved, restyled, rewritten or taken out", async () => {
    const t = await setup({ holdRasters: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    const backdrop = t.h.overlay.querySelector(".backdrop") as HTMLElement & { __sdId?: string };
    const badge = t.h.overlay.querySelector(".badge") as HTMLElement & { __sdId?: string };
    await shown(t, 192);
    const records: MutationRecord[] = [];
    const observer = new t.win.MutationObserver((list) => records.push(...list));
    observer.observe(t.h.overlay, { subtree: true, childList: true, attributes: true, characterData: true });
    t.beat([show("plaque", "crest", ["/src/crest.svg"])], 194, [
      ...plaque(stage.__sdId!),
      { method: "ui/update", params: { element: backdrop.__sdId, attributes: { class: "backdrop expanded" }, breakpoints: {} } },
      { method: "ui/destroy", params: { element: badge.__sdId } },
      { method: "ui/write-text", params: { target: "content", instructions: [{ text: "Hello there." }], instant: true } },
    ]);
    await until(() => t.rasters.length === 2, "the new picture's raster");
    await flushMicrotasks(20);
    records.push(...observer.takeRecords());
    expect(applied(t)).toBe(1);
    expect(records.map((record) => `${record.type} ${(record.target as Element).className ?? ""} ${record.attributeName ?? ""}`)).toEqual([]);
    expect(t.h.overlay.querySelector(".plaque")).toBeNull();
    expect(badge.isConnected).toBe(true);
    expect(t.rasters.slice(1).map(({ width, height }) => [width, height])).toEqual([[fixed().width, fixed().height]]);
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
    expect(beforeApplied(t)).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const painted = t.shownPaints("fitted");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(t.shownPaints("fitted")).toEqual(painted);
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
    expect(t.rasters).toHaveLength(2);
  });
});

describe("a ui/ message outside a beat's batch waits for the pending beat's pictures instead of declaring them late (I-3518)", () => {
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

  test("a plain batch that arrives while a drawn picture's next picture is drawing keeps the drawn picture on screen, and applies once the beat fires", async () => {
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

  test("a plain batch that arrives while a beat's new element is veiled until its picture draws keeps the veil and the drawing", async () => {
    const t = await setup({ holdRasters: true, placeholders: true });
    const stage = t.h.overlay.querySelector(".stage") as HTMLElement & { __sdId?: string };
    const unstaged = vi.spyOn(t.h.ui as unknown as { stageSlot: () => HTMLElement | undefined }, "stageSlot").mockReturnValue(undefined);
    try {
      t.beat([show("plaque", "emblem", ["/src/emblem.svg"])], 64, [
        { method: "ui/create", params: { parent: stage.__sdId, element: "veiled-plaque", type: "div", name: "plaque", breakpoints: {} } },
        { method: "ui/create", params: { parent: "veiled-plaque", element: "veiled-plaque-image", type: "div", name: "image", breakpoints: {} } },
      ]);
      await until(() => t.events.includes("applied") && t.rasters.length === 1, "the unstaged beat and its raster");
    } finally {
      unstaged.mockRestore();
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
