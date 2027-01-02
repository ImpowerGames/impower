import { afterEach, describe, expect, test, vi } from "vitest";
import { createMorphHost, inlineMorphSource, type MorphHost } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import type { LayeredPicture } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import {
  MorphPlayback,
  readElementImageSlice,
  type PictureBitmap,
  type PictureCanvasContext,
} from "../../src/app/morph/MorphPlayback";
import { readSvgLayer } from "../../src/app/morph/svgLayerFile";
import { layOutPictures } from "./canvasPoses";
import { createDOMHarness, flushMicrotasks, installJSDOM } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const BOX_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="35.238 83.52 163.016 44.52" preserveAspectRatio="none">
  <g data-name="rim.dialogue default"><path data-name="frame" d="M35.238,83.52 L198.254,83.52 L192,128.04 L41.5,128.04 Z" fill="#000"/></g>
  <g data-name="rim.action"><path data-name="frame" d="M35.238,83.52 L198.254,83.52 L194,128.04 L39.5,128.04 Z" fill="#111"/></g>
  <path data-name="header" d="M35.238,83.52 L198.254,83.52 L196,96.844 L37,96.844 Z" fill="#fff"/>
</svg>`;

const PNG_1X1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

interface DrawCall {
  sx?: number;
  sy?: number;
  sw?: number;
  sh?: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

function recordingCanvas() {
  const frames: DrawCall[][] = [];
  const context: PictureCanvasContext = {
    globalAlpha: 1,
    imageSmoothingEnabled: true,
    globalCompositeOperation: "source-over",
    fillStyle: "",
    setTransform: () => {},
    clearRect: () => {
      frames.push([]);
    },
    drawImage: ((_image: CanvasImageSource, ...args: number[]) => {
      if (args.length === 4) {
        const [dx, dy, dw, dh] = args as [number, number, number, number];
        frames.at(-1)!.push({ dx, dy, dw, dh });
      } else if (args.length === 8) {
        const [sx, sy, sw, sh, dx, dy, dw, dh] = args as [
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
        ];
        frames.at(-1)!.push({ sx, sy, sw, sh, dx, dy, dw, dh });
      }
    }) as PictureCanvasContext["drawImage"],
    fillRect: () => {},
  };
  return { frames, factory: () => context };
}

function inProcessHost(program: () => any): MorphHost {
  return createMorphHost({
    service: new MorphBakeService(),
    channel: () => program().morphs,
    readSource: inlineMorphSource(() => program().context),
  });
}

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 2000; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

let restore: (() => void) | undefined;
let unlayOut: (() => void) | undefined;

afterEach(() => {
  unlayOut?.();
  unlayOut = undefined;
  restore?.();
  restore = undefined;
});

describe("web player image_slice support (#3734)", () => {
  test("scoping reads span -> .image -> holder without leaking from an outer container", () => {
    const env = installJSDOM();
    restore = env.restore;
    const doc = env.overlay.ownerDocument;

    const frame = doc.createElement("div");
    frame.className = "frame";
    frame.style.setProperty("--image-slice", "13.5 0 6.5 0");

    const box = doc.createElement("div");
    box.className = "box";
    box.style.setProperty("--image-slice", "10 0 5 0");
    const boxImage = doc.createElement("div");
    boxImage.className = "image";
    const boxSpan = doc.createElement("span");
    boxSpan.className = "instance";
    boxImage.appendChild(boxSpan);
    box.appendChild(boxImage);

    const dogEar = doc.createElement("div");
    dogEar.className = "dog_ear";
    const earImage = doc.createElement("div");
    earImage.className = "image";
    const earSpan = doc.createElement("span");
    earSpan.className = "instance";
    earImage.appendChild(earSpan);
    dogEar.appendChild(earImage);

    frame.append(box, dogEar);
    env.overlay.appendChild(frame);

    expect(readElementImageSlice(boxSpan)).toBe("10 0 5 0");
    expect(readElementImageSlice(earSpan)).toBe("");

    boxImage.style.setProperty("--image-slice", "none");
    expect(readElementImageSlice(boxSpan)).toBe("none");

    boxSpan.style.setProperty("--image-slice", "20");
    expect(readElementImageSlice(boxSpan)).toBe("20");
  });

  test("static SVG passes sliced markup to rasterizeSvgLayer and re-slices on resize and state override to none", async () => {
    const env = installJSDOM();
    restore = env.restore;
    const canvas = recordingCanvas();
    const frames: ((now: number) => void)[] = [];
    const rasterCalls: { text: string; width: number; height: number }[] = [];

    const bitmap: PictureBitmap = {
      image: { src: "ui_box.svg", width: 163, height: 45 } as never,
      width: 163,
      height: 45,
      vector: { text: BOX_SVG, viewBox: true },
    };
    const playback = new MorphPlayback(env.overlay, {
      requestFrame: (cb) => frames.push(cb),
      cancelFrame: () => {},
      pictureCanvas: canvas.factory,
      loadPicture: async () => bitmap,
      rasterizeSvgLayer: async (source, _natural, width, height) => {
        rasterCalls.push({ text: source.text, width, height });
        return { image: { width, height } as never, release: () => {} };
      },
    });

    const doc = env.overlay.ownerDocument;
    const box = doc.createElement("div");
    box.className = "box";
    box.style.setProperty("--image-slice", "13.5 0 6.5 0");
    const imageSlot = doc.createElement("div");
    imageSlot.className = "image";
    const span = doc.createElement("span");
    span.className = "instance";
    span.style.setProperty("width", "326px");
    span.style.setProperty("height", "178px");
    span.style.setProperty("background-size", "100% 100%");
    span.style.setProperty("background-position", "center");
    span.style.setProperty("background-repeat", "no-repeat");
    span.style.setProperty("background-image", 'url("ui_box.svg")');
    imageSlot.appendChild(span);
    box.appendChild(imageSlot);
    env.overlay.appendChild(box);

    const picture: LayeredPicture = {
      layer: 0,
      span: 1,
      vector: true,
      files: [{ src: "ui_box.svg", name: "ui_box.svg" }],
    };
    const layer = playback.mount(
      span,
      { plays: [], epoch: 0 },
      'url("ui_box.svg")',
      "background",
      "box:background_image:0",
      undefined,
      [picture],
    );
    await flushMicrotasks(10);
    for (const cb of frames.splice(0)) cb(0);
    await flushMicrotasks(10);

    expect(rasterCalls.length).toBeGreaterThanOrEqual(1);
    const first = rasterCalls.at(-1)!;
    expect(first.width).toBe(326);
    expect(first.height).toBe(178);
    expect(first.text).toContain("viewBox='35.238 83.52 163.016 89.0087'");

    span.style.setProperty("height", "267px");
    expect(layer.restyled()).toBe(true);
    layer.layout();
    await flushMicrotasks(10);
    const resized = rasterCalls.at(-1)!;
    expect(resized.height).toBe(267);
    expect(resized.text).toContain("viewBox='35.238 83.52 163.016 133.513");

    box.style.setProperty("--image-slice", "none");
    expect(layer.restyled()).toBe(true);
    layer.layout();
    await flushMicrotasks(10);
    const unsliced = rasterCalls.at(-1)!;
    expect(unsliced.text).toBe(BOX_SVG);
  });

  test("morphed SVG slices pose frames and re-slices when box size or --image-slice changes", async () => {
    const source = `replace layout textbox {
  frame {
    box { image }
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  content #clear { text }
}

define style.box {
  width = "326px"
  height = "178px"
  image_slice = "13.5 0 6.5 0"
}

define morph.rim_pulse {
  method = "match"
  timing {
    duration = 0.5
    easing = "linear"
    iterations = "infinite"
  }
  keyframes {
    (0%) { rim { state = "dialogue" } }
    (100%) { rim { state = "action" } }
  }
}

scene start
  [[show box ui_box morph rim_pulse]]
  Hello.
end
`;
    const h = createDOMHarness(source, 0, {
      files: [{ uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX_SVG }],
    });
    unlayOut = layOutPictures(h.overlay.ownerDocument);
    const win = h.overlay.ownerDocument.defaultView as Window & typeof globalThis;
    Object.defineProperty(win, "devicePixelRatio", { configurable: true, value: 1 });
    Object.defineProperty(win, "screen", { configurable: true, value: { width: 1920, height: 1080 } });

    const rasterCalls: { text: string; width: number; height: number }[] = [];
    const playback = MorphPlayback.for(h.overlay);
    playback.configure({
      host: inProcessHost(() => h.game.program),
      seed: "test",
      requestFrame: () => 0,
      cancelFrame: () => {},
      pictureCanvas: () => recordingCanvas().factory(),
      loadPicture: async (src): Promise<PictureBitmap | undefined> => {
        const verdict = readSvgLayer(BOX_SVG, new DOMParser(), { natural: { width: 163, height: 45 } });
        if ("reason" in verdict) return undefined;
        return { image: { src } as never, width: 163, height: 45, vector: verdict.source };
      },
      rasterizeSvgLayer: async (src, _natural, width, height) => {
        rasterCalls.push({ text: src.text, width, height });
        return { image: { width, height } as never, release: vi.fn() };
      },
    });

    await h.ready;
    h.jumpTo("start");
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);

    const boxEl = h.overlay.querySelector(".box") as HTMLElement;
    const spanEl = h.overlay.querySelector(".box .image > .instance") as HTMLElement;
    boxEl.style.setProperty("--image-slice", "13.5 0 6.5 0");
    spanEl.style.setProperty("width", "326px");
    spanEl.style.setProperty("height", "178px");
    spanEl.style.setProperty("background-size", "100% 100%");
    const layer = (spanEl as HTMLElement & { __sdMorph?: any }).__sdMorph;
    layer.layout();

    await until(() => Boolean(layer?.drawn), "sliced morphed SVG to prepare poses");

    const poseSet = layer.images[0].poses.sets.find((s: any) => !s.released);
    expect(poseSet.width).toBe(326);
    expect(poseSet.height).toBe(178);
    expect(poseSet.sliceKey).toContain("13.5 0 6.5 0");
    expect(rasterCalls.some((c) => c.width === 326 && c.height === 178 && c.text.includes("viewBox='35.238 83.52 163.016 89.0087'"))).toBe(true);

    boxEl.style.setProperty("--image-slice", "none");
    layer.layout();
    await until(
      () => layer.images[0].poses.sets.some((s: any) => !s.released && !s.sliceKey && s.queue.length === 0),
      "unsliced pose set after override to none",
    );
  });

  test("raster 9-slice emits 9 quads (4-sided), 3 quads (vertical-only), honors bitmap.box trim, and shrinks on underflow", async () => {
    const env = installJSDOM();
    restore = env.restore;
    const canvas = recordingCanvas();
    const frames: ((now: number) => void)[] = [];

    let activeBitmap: PictureBitmap = {
      image: { width: 100, height: 100 } as never,
      width: 100,
      height: 100,
    };
    const playback = new MorphPlayback(env.overlay, {
      requestFrame: (cb) => frames.push(cb),
      cancelFrame: () => {},
      pictureCanvas: canvas.factory,
      loadPicture: async () => activeBitmap,
    });

    const mountRaster = async (slice: string, w: number, h: number, bitmap: PictureBitmap) => {
      activeBitmap = bitmap;
      canvas.frames.length = 0;
      const doc = env.overlay.ownerDocument;
      const box = doc.createElement("div");
      box.className = "panel";
      box.style.setProperty("--image-slice", slice);
      const slot = doc.createElement("div");
      slot.className = "image";
      const span = doc.createElement("span");
      span.className = "instance";
      span.style.setProperty("width", `${w}px`);
      span.style.setProperty("height", `${h}px`);
      span.style.setProperty("background-size", "100% 100%");
      span.style.setProperty("background-position", "center");
      span.style.setProperty("background-repeat", "no-repeat");
      span.style.setProperty("background-image", 'url("panel.png")');
      slot.appendChild(span);
      box.appendChild(slot);
      env.overlay.appendChild(box);
      const picture: LayeredPicture = {
        layer: 0,
        span: 1,
        sliced: true,
        files: [{ src: `panel-${slice}-${w}x${h}-${bitmap.box ? "trim" : "full"}.png`, name: "panel.png" }],
      };
      playback.mount(span, { plays: [], epoch: 0 }, 'url("panel.png")', "background", `panel:${slice}:${w}x${h}`, undefined, [picture]);
      await flushMicrotasks(10);
      for (const cb of frames.splice(0)) cb(0);
      await flushMicrotasks(10);
      box.remove();
      return canvas.frames.at(-1) ?? [];
    };

    const fourSided = await mountRaster("20", 300, 200, { image: { width: 100, height: 100 } as never, width: 100, height: 100 });
    expect(fourSided).toHaveLength(9);
    expect(fourSided[0]).toEqual({ sx: 0, sy: 0, sw: 20, sh: 20, dx: 0, dy: 0, dw: 20, dh: 20 });
    expect(fourSided[4]).toEqual({ sx: 20, sy: 20, sw: 60, sh: 60, dx: 20, dy: 20, dw: 260, dh: 160 });
    expect(fourSided[8]).toEqual({ sx: 80, sy: 80, sw: 20, sh: 20, dx: 280, dy: 180, dw: 20, dh: 20 });

    const verticalOnly = await mountRaster("20 0 10 0", 200, 300, { image: { width: 100, height: 100 } as never, width: 100, height: 100 });
    expect(verticalOnly).toHaveLength(3);
    expect(verticalOnly[0]).toEqual({ sx: 0, sy: 0, sw: 100, sh: 20, dx: 0, dy: 0, dw: 200, dh: 40 });
    expect(verticalOnly[1]).toEqual({ sx: 0, sy: 20, sw: 100, sh: 70, dx: 0, dy: 40, dw: 200, dh: 240 });
    expect(verticalOnly[2]).toEqual({ sx: 0, sy: 90, sw: 100, sh: 10, dx: 0, dy: 280, dw: 200, dh: 20 });

    const trimmed = await mountRaster("20", 300, 200, {
      image: { width: 80, height: 80 } as never,
      width: 100,
      height: 100,
      box: { x: 10, y: 10, width: 80, height: 80 },
    });
    expect(trimmed).toHaveLength(9);
    expect(trimmed[0]).toEqual({ sx: 0, sy: 0, sw: 10, sh: 10, dx: 10, dy: 10, dw: 10, dh: 10 });
    expect(trimmed[4]).toEqual({ sx: 10, sy: 10, sw: 60, sh: 60, dx: 20, dy: 20, dw: 260, dh: 160 });
    expect(trimmed[8]).toEqual({ sx: 70, sy: 70, sw: 10, sh: 10, dx: 280, dy: 180, dw: 10, dh: 10 });

    const underflow = await mountRaster("30 40 10 20", 30, 20, { image: { width: 100, height: 100 } as never, width: 100, height: 100 });
    expect(underflow).toHaveLength(4);
    expect(underflow[0]).toEqual({ sx: 0, sy: 0, sw: 20, sh: 30, dx: 0, dy: 0, dw: 10, dh: 15 });
    expect(underflow[1]).toEqual({ sx: 60, sy: 0, sw: 40, sh: 30, dx: 10, dy: 0, dw: 20, dh: 15 });
    expect(underflow[2]).toEqual({ sx: 0, sy: 90, sw: 20, sh: 10, dx: 0, dy: 15, dw: 10, dh: 5 });
    expect(underflow[3]).toEqual({ sx: 60, sy: 90, sw: 40, sh: 10, dx: 10, dy: 15, dw: 20, dh: 5 });

    for (const raw of ["50%", "60%", "100%"]) {
      const fullSlice = await mountRaster(raw, 600, 100, {
        image: { width: 96, height: 96 } as never,
        width: 96,
        height: 96,
      });
      expect(fullSlice).toHaveLength(4);
      expect(fullSlice[0]).toEqual({ sx: 0, sy: 0, sw: 48, sh: 48, dx: 0, dy: 0, dw: 300, dh: 50 });
      expect(fullSlice[1]).toEqual({ sx: 48, sy: 0, sw: 48, sh: 48, dx: 300, dy: 0, dw: 300, dh: 50 });
      expect(fullSlice[2]).toEqual({ sx: 0, sy: 48, sw: 48, sh: 48, dx: 0, dy: 50, dw: 300, dh: 50 });
      expect(fullSlice[3]).toEqual({ sx: 48, sy: 48, sw: 48, sh: 48, dx: 300, dy: 50, dw: 300, dh: 50 });
    }
  });

  test("single-file raster picture mounts no MorphLayer when unsliced and mounts on demand when --image-slice activates", async () => {
    const source = `replace layout main {
  plain { image }
  sliced #image_slice="16" { image }
  styled { image }
}

override style.main {
  (>> styled) {
    image_slice = "13.5 0 6.5 0"
  }
}

scene start
  [[show plain panel]]
  [[show sliced panel]]
  Hello.
end
`;
    const h = createDOMHarness(source, 0, {
      files: [{ uri: "inmemory:///panel.png", type: "image", name: "panel", ext: "png", data: PNG_1X1 }],
    });
    const registered: { name: string; inherits: boolean }[] = [];
    const win = h.overlay.ownerDocument.defaultView as Window & typeof globalThis;
    Object.defineProperty(win, "CSS", {
      configurable: true,
      value: {
        registerProperty: (def: { name: string; syntax: string; inherits: boolean }) => {
          registered.push({ name: def.name, inherits: def.inherits });
        },
      },
    });
    const rafQueue: FrameRequestCallback[] = [];
    Object.defineProperty(win, "requestAnimationFrame", {
      configurable: true,
      value: (cb: FrameRequestCallback) => {
        rafQueue.push(cb);
        return rafQueue.length;
      },
    });
    await h.ui.onInit();
    expect(registered).toEqual(
      expect.arrayContaining([
        { name: "--image", inherits: false },
        { name: "--image-slice", inherits: false },
      ]),
    );

    await h.ready;
    h.jumpTo("start");
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);

    const css = [...h.overlay.querySelectorAll("style")].map((style) => style.textContent ?? "").join("\n");
    expect(css).toContain("--image-slice: 13.5 0 6.5 0;");

    const plainSpan = h.overlay.querySelector(".plain .image > .instance") as HTMLElement & { __sdMorph?: unknown };
    const slicedSpan = h.overlay.querySelector(".sliced .image > .instance") as HTMLElement & { __sdMorph?: unknown };
    expect(plainSpan).toBeTruthy();
    expect(slicedSpan).toBeTruthy();
    expect(plainSpan.__sdMorph).toBeUndefined();
    expect(slicedSpan.__sdMorph).toBeDefined();
    expect(rafQueue.length).toBeGreaterThan(0);

    const plainHolder = h.overlay.querySelector(".plain") as HTMLElement;
    plainHolder.style.setProperty("--image-slice", "12");
    for (const cb of rafQueue.splice(0)) cb(16);
    await flushMicrotasks(10);
    expect(plainSpan.__sdMorph).toBeDefined();

    const unslicedSource = `replace layout main {
  plain { image }
}

scene start
  [[show plain panel]]
  Hello.
end
`;
    const hNoSlice = createDOMHarness(unslicedSource, 0, {
      files: [{ uri: "inmemory:///panel.png", type: "image", name: "panel", ext: "png", data: PNG_1X1 }],
    });
    const noSliceRaf: FrameRequestCallback[] = [];
    Object.defineProperty(hNoSlice.overlay.ownerDocument.defaultView, "requestAnimationFrame", {
      configurable: true,
      value: (cb: FrameRequestCallback) => {
        noSliceRaf.push(cb);
        return noSliceRaf.length;
      },
    });
    await hNoSlice.ready;
    hNoSlice.jumpTo("start");
    await hNoSlice.display(hNoSlice.nextBeat()!, false);
    await flushMicrotasks(10);
    expect(noSliceRaf).toHaveLength(0);
  });
});
