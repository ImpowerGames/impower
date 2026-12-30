import { afterEach, describe, expect, test, vi } from "vitest";
import { createMorphHost } from "@impower/sparkdown/src/morph/hosts";
import { buildMorphRecipe, serializeMorphRecipe } from "@impower/sparkdown/src/morph/recipe";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import type { LayeredPicture } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { MorphPlayback, type MorphImageContent, type PictureBitmap, type PictureCanvasContext } from "../../src/app/morph/MorphPlayback";
import { flushMicrotasks, installJSDOM } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

interface Draw {
  image: { id?: string };
  alpha: number;
  transform: number[];
  x: number;
  y: number;
  width: number;
  height: number;
}

function recordingCanvases() {
  const records = new Map<HTMLCanvasElement, Draw[][]>();
  const factory = (canvas: HTMLCanvasElement) => {
    const frames: Draw[][] = [[]];
    records.set(canvas, frames);
    let transform = [1, 0, 0, 1, 0, 0];
    const context: PictureCanvasContext = {
      globalAlpha: 1,
      imageSmoothingEnabled: true,
      setTransform: (...values) => {
        transform = values;
      },
      clearRect: () => {
        frames.push([]);
      },
      drawImage: ((image: never, ...args: number[]) => {
        const [x, y, width, height] = args.slice(-4) as [number, number, number, number];
        frames.at(-1)!.push({ image, alpha: context.globalAlpha, transform, x, y, width, height });
      }) as PictureCanvasContext["drawImage"],
    };
    return context;
  };
  const shown = (span: HTMLElement) => {
    const canvas = span.querySelector(":scope > span.morph")!.shadowRoot!.querySelector("canvas") as HTMLCanvasElement;
    return { canvas, draws: records.get(canvas)!.at(-1)! };
  };
  return { records, factory, shown };
}

function seeThrough(draws: Draw[], start: "x" | "y", size: "width" | "height", length: number): number[] {
  const bands = [...new Map(draws.map((draw) => [draw[start], draw])).values()];
  const pixels: number[] = [];
  for (let pixel = 0; pixel < length; pixel++) {
    let clear = 1;
    for (const band of bands) {
      const covered = Math.max(0, Math.min(pixel + 1, band[start] + band[size]) - Math.max(pixel, band[start]));
      clear *= 1 - covered;
    }
    if (clear > 1e-6) pixels.push(pixel);
  }
  return pixels;
}

const cutsOf = (draws: Draw[], start: "x" | "y") => [...new Set(draws.map((draw) => draw[start]))].sort((a, b) => a - b).slice(1);

let restore: (() => void) | undefined;

afterEach(() => {
  restore?.();
  restore = undefined;
});

function sliced(env: ReturnType<typeof installJSDOM>, slice: string, src: string, width: number, height: number) {
  const doc = env.overlay.ownerDocument;
  const box = doc.createElement("div");
  box.style.setProperty("--image-slice", slice);
  const slot = doc.createElement("div");
  slot.className = "image";
  const span = doc.createElement("span");
  span.className = "instance";
  span.style.setProperty("width", `${width}px`);
  span.style.setProperty("height", `${height}px`);
  span.style.setProperty("background-size", "100% 100%");
  span.style.setProperty("background-position", "center");
  span.style.setProperty("background-repeat", "no-repeat");
  span.style.setProperty("background-image", `url("${src}")`);
  slot.appendChild(span);
  box.appendChild(slot);
  env.overlay.appendChild(box);
  return span;
}

const SIZES: [number, number][] = [
  [881, 247],
  [883, 301],
  [887, 353],
  [891, 402],
  [899, 440],
];

const BOX_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="200" viewBox="0 0 640 160" preserveAspectRatio="none"><rect width="640" height="160"/></svg>`;

describe("a picture cut by image_slice stays solid where it is cut (#4964)", () => {
  test.each([
    ["top and bottom", "40 0 30 0", [40, 0, 30, 0]],
    ["left and right", "0 33 0 47", [0, 33, 0, 47]],
    ["all four sides", "41.3 61.4 31.7 51.2", [41.3, 61.4, 31.7, 51.2]],
  ] as const)("a vector picture drawn from an older raster: %s", async (_name, slice, [top, right, bottom, left]) => {
    const env = installJSDOM();
    restore = env.restore;
    const canvases = recordingCanvases();
    const rafs: ((now: number) => void)[] = [];
    let hold = false;
    const bitmap: PictureBitmap = { image: { width: 800, height: 200 } as never, width: 800, height: 200, vector: { text: BOX_SVG, viewBox: true } };
    const playback = new MorphPlayback(env.overlay, {
      requestFrame: (cb) => rafs.push(cb),
      cancelFrame: () => {},
      pictureCanvas: canvases.factory,
      loadPicture: async () => bitmap,
      rasterizeSvgLayer: async (_source, _natural, width, height) =>
        hold ? new Promise(() => {}) : { image: { width, height } as never, release: () => {} },
    });
    const span = sliced(env, slice, "ui_box.svg", 880, 246);
    const picture: LayeredPicture = { layer: 0, span: 1, vector: true, files: [{ src: "ui_box.svg", name: "ui_box.svg" }] };
    const layer = playback.mount(span, { plays: [], epoch: 0 }, 'url("ui_box.svg")', "background", "box:0", undefined, [picture]);
    await flushMicrotasks(10);
    for (const cb of rafs.splice(0)) cb(0);
    await flushMicrotasks(10);
    hold = true;
    for (const [width, height] of SIZES) {
      span.style.setProperty("width", `${width}px`);
      span.style.setProperty("height", `${height}px`);
      layer.layout();
      const { canvas, draws } = canvases.shown(span);
      expect([canvas.width, canvas.height]).toEqual([width, height]);
      expect({ height, rows: seeThrough(draws, "y", "height", height) }).toEqual({ height, rows: [] });
      expect({ width, columns: seeThrough(draws, "x", "width", width) }).toEqual({ width, columns: [] });
      const scaleX = top + bottom === 0 ? height / 160 : left + right === 0 ? width / 640 : 1.25;
      const scaleY = scaleX;
      const rows = top + bottom === 0 ? [] : [top * scaleY, height - bottom * scaleY];
      const columns = left + right === 0 ? [] : [left * scaleX, width - right * scaleX];
      const rowCuts = cutsOf(draws, "y");
      const columnCuts = cutsOf(draws, "x");
      expect(rowCuts).toHaveLength(rows.length);
      expect(columnCuts).toHaveLength(columns.length);
      rows.forEach((row, index) => expect(Math.abs(rowCuts[index]! - row)).toBeLessThanOrEqual(0.5 + 1e-6));
      columns.forEach((column, index) => expect(Math.abs(columnCuts[index]! - column)).toBeLessThanOrEqual(0.5 + 1e-6));
    }
  });

  test.each([
    ["top and bottom", "23 0 11 0"],
    ["all four sides that meet in the middle", "50%"],
    ["bands thinner than a pixel", "0.3 0 0.2 0"],
  ])("an image file: %s", async (_name, slice) => {
    const env = installJSDOM();
    restore = env.restore;
    const canvases = recordingCanvases();
    const rafs: ((now: number) => void)[] = [];
    const playback = new MorphPlayback(env.overlay, {
      requestFrame: (cb) => rafs.push(cb),
      cancelFrame: () => {},
      pictureCanvas: canvases.factory,
      loadPicture: async () => ({ image: { width: 96, height: 96 } as never, width: 96, height: 96 }),
    });
    for (const [width, height] of SIZES) {
      const src = `panel-${height}.png`;
      const span = sliced(env, slice, src, width, height);
      const picture: LayeredPicture = { layer: 0, span: 1, sliced: true, files: [{ src, name: src }] };
      playback.mount(span, { plays: [], epoch: 0 }, `url("${src}")`, "background", `panel:${height}`, undefined, [picture]);
      await flushMicrotasks(10);
      for (const cb of rafs.splice(0)) cb(0);
      await flushMicrotasks(10);
      const { draws } = canvases.shown(span);
      expect(draws.length).toBeGreaterThan(0);
      expect({ height, rows: seeThrough(draws, "y", "height", height) }).toEqual({ height, rows: [] });
      expect({ width, columns: seeThrough(draws, "x", "width", width) }).toEqual({ width, columns: [] });
    }
  });

  test("a layer its morph moves by part of a pixel is put together first and moved whole", async () => {
    const env = installJSDOM();
    restore = env.restore;
    const canvases = recordingCanvases();
    const recipe = serializeMorphRecipe(buildMorphRecipe("slide", { blend: "cut", keyframes: [{ offset: 0, face: { translate: "0 0" } }, { offset: 1, face: { translate: "0 10px" } }] } as never));
    const art =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
      '<image data-name="base" data-layer="0" x="0" y="0" width="100" height="100"/>' +
      '<g data-name="face"><image data-name="shade" data-layer="1" x="0" y="0" width="100" height="100"/></g></svg>';
    const playback = new MorphPlayback(env.overlay, {
      host: createMorphHost({ service: new MorphBakeService(), channel: () => ({ recipes: { slide: recipe }, variants: {} }), readSource: async () => ({ text: art }) }),
      seed: "s",
      requestFrame: () => 0,
      cancelFrame: () => {},
      pictureCanvas: canvases.factory,
      loadPicture: async (src) => ({ image: { id: src, width: 100, height: 100 } as never, width: 100, height: 100 }),
      animate: () => ({ sample: () => {}, cancel: () => {} }),
      readPose: () => ({ matrix: [1, 0, 0, 1, 0, 0.3], opacity: 0.5 }),
    });
    const span = sliced(env, "20 0 10 0", "base.png", 300, 201);
    const background = 'url("shade.png"), url("base.png")';
    span.style.setProperty("background-image", background);
    const timing = { duration: 1, delay: 0, easing: "linear", iterations: 1, direction: "normal" } as const;
    const content: MorphImageContent = {
      plays: [
        {
          layer: 0,
          picture: { span: 2, files: [{ src: "base.png", name: "base.png" }, { src: "shade.png", name: "shade.png" }] },
          ref: { morphs: ["slide"], key: "picture", image: "kit", selection: "{}", groups: [] },
          morph: "slide",
          timing,
          motion: { face: [{ offset: 0, values: { translate: "0 0" } }, { offset: 1, values: { translate: "0 10px" } }] },
          definition: "s",
        },
      ],
      epoch: 0,
    };
    playback.mount(span, content, background, "background", "panel:0");
    for (let i = 0; i < 400 && !span.querySelector(":scope > span.morph")?.shadowRoot?.querySelector("canvas"); i++) await new Promise((resolve) => setTimeout(resolve, 5));
    playback.advance(0.5);
    const { canvas, draws } = canvases.shown(span);
    const height = canvas.height;
    const moved = draws.filter(({ transform }) => transform[5] !== 0);
    expect(moved).toHaveLength(1);
    expect(moved[0]).toMatchObject({ alpha: 0.5, x: 0, y: 0, width: canvas.width, height });
    const whole = canvases.records.get(moved[0]!.image as never)!.at(-1)!;
    expect(whole).toHaveLength(3);
    expect(whole.every(({ image, alpha, transform }) => image.id === "shade.png" && alpha === 1 && transform[5] === 0)).toBe(true);
    expect(seeThrough(whole, "y", "height", height)).toEqual([]);
    const still = draws.filter(({ image }) => image.id === "base.png");
    expect(still).toHaveLength(3);
    expect(seeThrough(still, "y", "height", height)).toEqual([]);
  });
});
