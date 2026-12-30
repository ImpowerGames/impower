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

  test.each([
    ["an image file laid out as tiles", { width: 96, height: 96 }, undefined, "293px 101px"],
    ["an image file trimmed to its painted part", { width: 80, height: 78 }, { x: 10, y: 12, width: 80, height: 78 }, "100% 100%"],
  ])("%s", async (_name, image, box, size) => {
    const env = installJSDOM();
    restore = env.restore;
    const canvases = recordingCanvases();
    const playback = new MorphPlayback(env.overlay, {
      requestFrame: () => 0,
      cancelFrame: () => {},
      pictureCanvas: canvases.factory,
      loadPicture: async () => ({ image: image as never, width: 96, height: 96, ...(box ? { box } : {}) }),
    });
    const span = sliced(env, "23.4 17.3 11.6 13.7", "panel.png", 881, 303);
    span.style.setProperty("background-size", size);
    span.style.setProperty("background-position", "0px 0px");
    span.style.setProperty("background-repeat", "repeat");
    const picture: LayeredPicture = { layer: 0, span: 1, sliced: true, files: [{ src: "panel.png", name: "panel.png" }] };
    await playback.mount(span, { plays: [], epoch: 0 }, 'url("panel.png")', "background", "panel:0", undefined, [picture]).whenDrawn();
    const { draws } = canvases.shown(span);
    expect(draws.length).toBeGreaterThanOrEqual(box ? 9 : 27);
    const inside = (pixels: number[], from: number, to: number) => pixels.filter((pixel) => pixel >= Math.ceil(from) && pixel + 1 <= Math.floor(to));
    const top = Math.min(...draws.map((draw) => draw.y));
    const bottom = Math.max(...draws.map((draw) => draw.y + draw.height));
    const left = Math.min(...draws.map((draw) => draw.x));
    const right = Math.max(...draws.map((draw) => draw.x + draw.width));
    expect(bottom - top).toBeGreaterThan(200);
    expect(inside(seeThrough(draws, "y", "height", 303), top, bottom)).toEqual([]);
    expect(inside(seeThrough(draws, "x", "width", 881), left, right)).toEqual([]);
  });

  const moved = async (faces: string[]) => {
    const env = installJSDOM();
    restore = env.restore;
    const canvases = recordingCanvases();
    const recipe = serializeMorphRecipe(buildMorphRecipe("slide", { blend: "cut", keyframes: [{ offset: 0, face: { translate: "0 0" } }, { offset: 1, face: { translate: "0 10px" } }] } as never));
    const art =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
      '<image data-name="base" data-layer="0" x="0" y="0" width="100" height="100"/><g data-name="face">' +
      faces.map((name, index) => `<image data-name="${name.split(".")[0]}" data-layer="${index + 1}" x="0" y="0" width="100" height="100"/>`).join("") +
      "</g></svg>";
    const held = { rasters: false };
    const playback = new MorphPlayback(env.overlay, {
      host: createMorphHost({ service: new MorphBakeService(), channel: () => ({ recipes: { slide: recipe }, variants: {} }), readSource: async () => ({ text: art }) }),
      seed: "s",
      requestFrame: () => 0,
      cancelFrame: () => {},
      pictureCanvas: canvases.factory,
      loadPicture: async (src) => ({
        image: { id: src, width: 100, height: 100 } as never,
        width: 100,
        height: 100,
        ...(src.endsWith(".svg") ? { vector: { text: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100"/></svg>', viewBox: true } } : {}),
      }),
      rasterizeSvgLayer: async (_source, _natural, width, height) => (held.rasters ? new Promise(() => {}) : { image: { id: "raster", width, height } as never, release: () => {} }),
      animate: () => ({ sample: () => {}, cancel: () => {} }),
      readPose: () => ({ matrix: [1, 0, 0, 1, 0, 0.3], opacity: 0.5 }),
    });
    const files = ["base.png", ...faces];
    const span = sliced(env, "20 0 10 0", "base.png", 300, 201);
    const background = [...files].reverse().map((src) => `url("${src}")`).join(", ");
    span.style.setProperty("background-image", background);
    const content: MorphImageContent = {
      plays: [
        {
          layer: 0,
          picture: { span: files.length, files: files.map((src) => ({ src, name: src })) },
          ref: { morphs: ["slide"], key: "picture", image: "kit", selection: "{}", groups: [] },
          morph: "slide",
          timing: { duration: 1, delay: 0, easing: "linear", iterations: 1, direction: "normal" },
          motion: { face: [{ offset: 0, values: { translate: "0 0" } }, { offset: 1, values: { translate: "0 10px" } }] },
          definition: "s",
        },
      ],
      epoch: 0,
    };
    const layer = playback.mount(span, content, background, "background", "panel:0");
    await layer.whenDrawn();
    playback.advance(0.5);
    const framesOf = (image: unknown) => canvases.records.get(image as HTMLCanvasElement)!;
    const solid = (draws: Draw[], id: string, height: number) => {
      expect(draws).toHaveLength(3);
      expect(draws.every(({ image, alpha, transform }) => image.id === id && alpha === 1 && transform[5] === 0)).toBe(true);
      expect(seeThrough(draws, "y", "height", height)).toEqual([]);
    };
    return { span, layer, held, framesOf, solid, shown: () => canvases.shown(span) };
  };

  test("a layer its morph moves by part of a pixel is put together first and moved whole", async () => {
    const { shown, framesOf, solid } = await moved(["shade.png"]);
    const { canvas, draws } = shown();
    const { width, height } = canvas;
    solid(draws.slice(0, 3), "base.png", height);
    expect(draws).toHaveLength(4);
    expect(draws[3]).toMatchObject({ alpha: 0.5, x: 0, y: 0, width, height });
    expect(draws[3]!.transform[5]).toBeGreaterThan(0);
    solid(framesOf(draws[3]!.image).at(-1)!, "shade.png", height);
  });

  test("two layers moved and faded as one group are each put together before they join it", async () => {
    const { shown, framesOf, solid } = await moved(["shade.png", "mask.png"]);
    const { canvas, draws } = shown();
    expect(draws).toHaveLength(4);
    expect(draws[3]).toMatchObject({ alpha: 0.5, transform: [1, 0, 0, 1, 0, 0] });
    const group = framesOf(draws[3]!.image).at(-1)!;
    expect(group).toHaveLength(2);
    expect(group.every(({ alpha, transform }) => alpha === 1 && transform[5]! > 0)).toBe(true);
    expect(group[0]!.image).not.toBe(draws[3]!.image);
    const [shade, mask] = framesOf(group[0]!.image).slice(-2);
    solid(shade!, "shade.png", canvas.height);
    solid(mask!, "mask.png", canvas.height);
  });

  test("a moved vector layer drawn from an older raster is put together first, and is moved directly while its raster fits", async () => {
    const { span, layer, held, shown, framesOf, solid } = await moved(["shade.svg"]);
    const settled = shown().draws;
    expect(settled).toHaveLength(4);
    expect(settled[3]!.image.id).toBe("raster");
    held.rasters = true;
    span.style.setProperty("height", "247px");
    layer.layout();
    const { canvas, draws } = shown();
    expect(canvas.height).toBe(247);
    expect(draws).toHaveLength(4);
    expect(draws[3]!.transform[5]).toBeGreaterThan(0);
    solid(framesOf(draws[3]!.image).at(-1)!, "raster", 247);
  });
});
