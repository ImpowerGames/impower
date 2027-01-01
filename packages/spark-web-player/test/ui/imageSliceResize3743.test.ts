import { afterEach, describe, expect, test, vi } from "vitest";
import { createMorphHost, inlineMorphSource, type MorphHost } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import type { LayeredPicture } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import {
  MorphPlayback,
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

interface DrawCall {
  image: CanvasImageSource;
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
  const canvases: HTMLCanvasElement[] = [];
  const context: PictureCanvasContext = {
    globalAlpha: 1,
    imageSmoothingEnabled: true,
    globalCompositeOperation: "source-over",
    fillStyle: "",
    setTransform: () => {},
    clearRect: () => {
      frames.push([]);
    },
    drawImage: ((image: CanvasImageSource, ...args: number[]) => {
      if (args.length === 4) {
        const [dx, dy, dw, dh] = args as [number, number, number, number];
        frames.at(-1)!.push({ image, dx, dy, dw, dh });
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
        frames.at(-1)!.push({ image, sx, sy, sw, sh, dx, dy, dw, dh });
      }
    }) as PictureCanvasContext["drawImage"],
    fillRect: () => {},
  };
  return {
    frames,
    canvases,
    factory: (canvas: HTMLCanvasElement) => {
      if (!canvases.includes(canvas)) canvases.push(canvas);
      return context;
    },
  };
}

const topBand = (size: number) => Math.round(size);
const bottomBand = (size: number, height: number) => height - Math.round(height - size);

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

describe("image_slice vector resize and active morph playback (#3743)", () => {
  test("resizing a static image_slice vector element repaints immediately with 9-slice bands while async rasterization is in flight, then snaps crisp on settle", async () => {
    const env = installJSDOM();
    restore = env.restore;
    const canvas = recordingCanvas();
    const rafs: ((now: number) => void)[] = [];
    const pending: {
      width: number;
      height: number;
      resolve: (raster: { image: CanvasImageSource; release: () => void }) => void;
    }[] = [];

    const bitmap: PictureBitmap = {
      image: { src: "ui_box.svg", width: 163, height: 45 } as never,
      width: 163.016,
      height: 44.52,
      vector: { text: BOX_SVG, viewBox: true },
    };
    let deferRaster = false;
    let rasterSeq = 0;
    const playback = new MorphPlayback(env.overlay, {
      requestFrame: (cb) => rafs.push(cb),
      cancelFrame: () => {},
      pictureCanvas: canvas.factory,
      loadPicture: async () => bitmap,
      rasterizeSvgLayer: async (_source, _natural, width, height) => {
        const id = ++rasterSeq;
        if (!deferRaster) {
          return { image: { id, width, height } as never, release: () => {} };
        }
        return new Promise((resolve) => {
          pending.push({
            width,
            height,
            resolve: (r) => resolve(r),
          });
        });
      },
    });

    const doc = env.overlay.ownerDocument;
    const box = doc.createElement("div");
    box.className = "box";
    box.style.setProperty("--image-slice", "14 0 6.5 0");
    const imageSlot = doc.createElement("div");
    imageSlot.className = "image";
    const span = doc.createElement("span");
    span.className = "instance";
    span.style.setProperty("width", "880px");
    span.style.setProperty("height", "246px");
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
    for (const cb of rafs.splice(0)) cb(0);
    await flushMicrotasks(10);

    expect(canvas.frames.length).toBeGreaterThanOrEqual(1);
    const initialDraw = canvas.frames.at(-1)!;
    expect(initialDraw).toHaveLength(1);
    expect(initialDraw[0]!.dw).toBe(880);
    expect(initialDraw[0]!.dh).toBe(246);

    deferRaster = true;
    const framesBeforeResize = canvas.frames.length;

    span.style.setProperty("width", "900px");
    span.style.setProperty("height", "440px");
    layer.layout();

    expect(canvas.frames.length).toBeGreaterThan(framesBeforeResize);
    const liveCanvas = canvas.canvases.at(-1)!;
    expect(liveCanvas.width).toBe(900);
    expect(liveCanvas.height).toBe(440);

    const midDraw = canvas.frames.at(-1)!;
    expect(midDraw).toHaveLength(3);
    const [top, midBand, botBand] = midDraw as [DrawCall, DrawCall, DrawCall];
    expect(top.sy).toBeCloseTo(0, 2);
    expect(top.sh).toBeCloseTo((14 / 163.016) * 880, 1);
    expect(botBand.sh).toBeCloseTo((6.5 / 163.016) * 880, 1);
    expect(midBand.sh).toBeCloseTo(246 - top.sh! - botBand.sh!, 1);
    expect(top.dy).toBeCloseTo(0, 2);
    expect(top.dh).toBeCloseTo(topBand((14 / 163.016) * 900), 1);
    expect(botBand.dh).toBeCloseTo(bottomBand((6.5 / 163.016) * 900, 440), 1);
    expect(midBand.dh).toBeCloseTo(440 - top.dh - botBand.dh, 1);

    expect(pending).toHaveLength(1);
    const r1 = pending.shift()!;
    span.style.setProperty("height", "460px");
    layer.layout();
    const framesBeforeIntermediateLand = canvas.frames.length;
    const intermediateImg = { id: 101, width: r1.width, height: r1.height } as never;
    r1.resolve({ image: intermediateImg, release: () => {} });
    await flushMicrotasks(10);

    expect(canvas.frames.length).toBeGreaterThan(framesBeforeIntermediateLand);
    expect(canvas.frames.at(-1)!.every((c) => c.image === intermediateImg)).toBe(true);
    expect(pending).toHaveLength(1);

    const r2 = pending.shift()!;
    const settledImg = { id: 102, width: r2.width, height: r2.height } as never;
    r2.resolve({ image: settledImg, release: () => {} });
    await flushMicrotasks(10);

    const settledDraw = canvas.frames.at(-1)!;
    expect(settledDraw).toHaveLength(1);
    expect(settledDraw[0]!.image).toBe(settledImg);
    expect(settledDraw[0]!.dw).toBe(900);
    expect(settledDraw[0]!.dh).toBe(460);
  });

  test("active SVG morph on an image_slice vector element keeps painting advancing morph poses during continuous resize and re-bakes cleanly after settle", async () => {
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
  width = "880px"
  height = "246px"
  image_slice = "14 0 6.5 0"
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

    const canvas = recordingCanvas();
    let deferRaster = false;
    const pendingRasters: (() => void)[] = [];
    let rasterSeq = 0;
    const playback = MorphPlayback.for(h.overlay);
    playback.configure({
      host: inProcessHost(() => h.game.program),
      seed: "test",
      requestFrame: () => 0,
      cancelFrame: () => {},
      pictureCanvas: canvas.factory,
      loadPicture: async (src): Promise<PictureBitmap | undefined> => {
        const verdict = readSvgLayer(BOX_SVG, new DOMParser(), { natural: { width: 163.016, height: 44.52 } });
        if ("reason" in verdict) return undefined;
        return { image: { src } as never, width: 163.016, height: 44.52, vector: verdict.source };
      },
      rasterizeSvgLayer: async (_src, _natural, width, height) => {
        const id = ++rasterSeq;
        if (!deferRaster) {
          return { image: { id, width, height } as never, release: vi.fn() };
        }
        return new Promise((resolve) => {
          pendingRasters.push(() => resolve({ image: { id, width, height } as never, release: vi.fn() }));
        });
      },
    });

    await h.ready;
    h.jumpTo("start");
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);

    const boxEl = h.overlay.querySelector(".box") as HTMLElement;
    const spanEl = h.overlay.querySelector(".box .image > .instance") as HTMLElement;
    boxEl.style.setProperty("--image-slice", "14 0 6.5 0");
    spanEl.style.setProperty("width", "880px");
    spanEl.style.setProperty("height", "246px");
    spanEl.style.setProperty("background-size", "100% 100%");
    const layer = (spanEl as HTMLElement & { __sdMorph?: any }).__sdMorph;
    layer.layout();

    await until(() => Boolean(layer?.drawn), "initial sliced morphed SVG to prepare poses");

    const initialPoseSet = layer.images[0].poses.sets.find((s: any) => !s.released);
    expect(initialPoseSet).toBeTruthy();

    deferRaster = true;
    const drawnPoseImages = new Set<CanvasImageSource>();
    const steps = [
      { w: 885, h: 290, t: 0.1 },
      { w: 890, h: 340, t: 0.2 },
      { w: 895, h: 390, t: 0.3 },
      { w: 900, h: 440, t: 0.4 },
    ];
    for (const step of steps) {
      const beforeCount = canvas.frames.length;
      spanEl.style.setProperty("width", `${step.w}px`);
      spanEl.style.setProperty("height", `${step.h}px`);
      layer.layout();
      playback.advance(0.1);
      expect(initialPoseSet.released).not.toBe(true);
      expect(canvas.frames.length).toBeGreaterThan(beforeCount);
      const last = canvas.frames.at(-1)!;
      expect(last).toHaveLength(3);
      expect(last[0]!.sh).toBeCloseTo((14 / 163.016) * 880, 1);
      expect(last[2]!.sh).toBeCloseTo((6.5 / 163.016) * 880, 1);
      expect(last[0]!.dh).toBeCloseTo(topBand((14 / 163.016) * step.w), 1);
      expect(last[2]!.dh).toBeCloseTo(bottomBand((6.5 / 163.016) * step.w, step.h), 1);
      drawnPoseImages.add(last[0]!.image);
    }

    expect(drawnPoseImages.size).toBeGreaterThanOrEqual(3);

    deferRaster = false;
    for (const fn of pendingRasters.splice(0)) fn();

    await until(
      () =>
        layer.images[0].poses.sets.some(
          (s: any) => !s.released && s.width === 900 && s.height === 440 && !s.running && s.queue.length === 0,
        ),
      "settled 900x440 pose set after resize stops",
    );
    expect(initialPoseSet.released).toBe(true);
  });

  test("drawReslicedRaster preserves explicit root width/height intrinsic scale on 4-sided slices and ignores nested <symbol> viewBox", async () => {
    const env = installJSDOM();
    restore = env.restore;
    const canvas = recordingCanvas();
    const rafs: ((now: number) => void)[] = [];
    let deferRaster = false;
    let seq = 0;

    const mountAndResize = async (
      svgText: string,
      naturalW: number,
      naturalH: number,
      slice: string,
      from: [number, number],
      to: [number, number],
    ) => {
      deferRaster = false;
      canvas.frames.length = 0;
      const bitmap: PictureBitmap = {
        image: { src: `box-${seq}.svg`, width: naturalW, height: naturalH } as never,
        width: naturalW,
        height: naturalH,
        vector: { text: svgText, viewBox: svgText.includes("viewBox") },
      };
      const playback = new MorphPlayback(env.overlay, {
        requestFrame: (cb) => rafs.push(cb),
        cancelFrame: () => {},
        pictureCanvas: canvas.factory,
        loadPicture: async () => bitmap,
        rasterizeSvgLayer: async (_s, _n, width, height) => {
          const id = ++seq;
          if (!deferRaster) return { image: { id, width, height } as never, release: () => {} };
          return new Promise(() => {});
        },
      });
      const doc = env.overlay.ownerDocument;
      const box = doc.createElement("div");
      box.style.setProperty("--image-slice", slice);
      const slot = doc.createElement("div");
      slot.className = "image";
      const span = doc.createElement("span");
      span.className = "instance";
      span.style.setProperty("width", `${from[0]}px`);
      span.style.setProperty("height", `${from[1]}px`);
      span.style.setProperty("background-size", "100% 100%");
      span.style.setProperty("background-position", "center");
      span.style.setProperty("background-repeat", "no-repeat");
      span.style.setProperty("background-image", `url("box-${seq}.svg")`);
      slot.appendChild(span);
      box.appendChild(slot);
      env.overlay.appendChild(box);
      const layer = playback.mount(
        span,
        { plays: [], epoch: 0 },
        `url("box-${seq}.svg")`,
        "background",
        `box:${seq}`,
        undefined,
        [{ layer: 0, span: 1, vector: true, files: [{ src: `box-${seq}.svg`, name: `box-${seq}.svg` }] }],
      );
      await flushMicrotasks(10);
      for (const cb of rafs.splice(0)) cb(0);
      await flushMicrotasks(10);

      deferRaster = true;
      span.style.setProperty("width", `${to[0]}px`);
      span.style.setProperty("height", `${to[1]}px`);
      layer.layout();
      const draws = [...(canvas.frames.at(-1) ?? [])];
      layer.dispose();
      box.remove();
      return draws;
    };

    const fourSidedSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 100 100"><rect width="100" height="100"/></svg>`;
    const fourDraws = await mountAndResize(fourSidedSvg, 200, 200, "20", [300, 200], [400, 300]);
    expect(fourDraws).toHaveLength(9);
    expect(fourDraws[0]!.sw).toBeCloseTo(40, 2);
    expect(fourDraws[0]!.sh).toBeCloseTo(40, 2);
    expect(fourDraws[0]!.dw).toBeCloseTo(40, 2);
    expect(fourDraws[0]!.dh).toBeCloseTo(40, 2);

    const symbolSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="44"><defs><symbol id="icon" viewBox="0 0 16 16"><rect width="16" height="16"/></symbol></defs><rect width="160" height="44"/></svg>`;
    const symDraws = await mountAndResize(symbolSvg, 160, 44, "10 0 6 0", [320, 88], [320, 200]);
    expect(symDraws).toHaveLength(3);
    expect(symDraws[0]!.dh).toBeCloseTo(20, 2);
    expect(symDraws[2]!.dh).toBeCloseTo(12, 2);
  });

  test("unfinished fallback PoseSet stays showing and unreleased when settle plans a new PoseSet after an intermediate still raster lands", async () => {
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
  width = "880px"
  height = "246px"
  image_slice = "14 0 6.5 0"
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

    const canvas = recordingCanvas();
    const pendingStill: { width: number; height: number; resolve: () => void }[] = [];
    let seq = 0;
    let initialBaked = 0;
    const playback = MorphPlayback.for(h.overlay);
    playback.configure({
      host: inProcessHost(() => h.game.program),
      seed: "test",
      requestFrame: () => 0,
      cancelFrame: () => {},
      pictureCanvas: canvas.factory,
      loadPicture: async (src): Promise<PictureBitmap | undefined> => {
        const verdict = readSvgLayer(BOX_SVG, new DOMParser(), { natural: { width: 163.016, height: 44.52 } });
        if ("reason" in verdict) return undefined;
        return { image: { src } as never, width: 163.016, height: 44.52, vector: verdict.source };
      },
      rasterizeSvgLayer: async (_src, _natural, width, height) => {
        const id = ++seq;
        if (width === 880 && height === 246) {
          if (initialBaked < 6) {
            initialBaked++;
            return { image: { id, width, height } as never, release: vi.fn() };
          }
          return new Promise(() => {});
        }
        if (width === 900 && height === 434) {
          return new Promise((resolve) => {
            pendingStill.push({
              width,
              height,
              resolve: () => resolve({ image: { id, width, height } as never, release: vi.fn() }),
            });
          });
        }
        if (width === 900 && height === 440) {
          return new Promise(() => {});
        }
        return { image: { id, width, height } as never, release: vi.fn() };
      },
    });

    await h.ready;
    h.jumpTo("start");
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);

    const boxEl = h.overlay.querySelector(".box") as HTMLElement;
    const spanEl = h.overlay.querySelector(".box .image > .instance") as HTMLElement;
    boxEl.style.setProperty("--image-slice", "14 0 6.5 0");
    spanEl.style.setProperty("width", "880px");
    spanEl.style.setProperty("height", "246px");
    spanEl.style.setProperty("background-size", "100% 100%");
    const layer = (spanEl as HTMLElement & { __sdMorph?: any }).__sdMorph;
    layer.layout();

    await until(
      () => {
        const set0 = layer.images[0]?.poses?.sets?.[0];
        if (!set0) return false;
        let baked = 0;
        for (const f of set0.frames.values()) if (f.raster) baked++;
        return baked >= 2 && set0.queue.length > 0;
      },
      "partially baked initial pose set",
    );
    const poses = layer.images[0].poses;
    const set0 = poses.sets[0];
    playback.advance(0.05);
    await until(() => poses.showing === set0 && poses.shown !== "rest", "partial set0 showing a non-rest pose");
    const shownBefore = poses.shown;

    spanEl.style.setProperty("width", "890px");
    spanEl.style.setProperty("height", "340px");
    layer.layout();
    expect(pendingStill).toHaveLength(1);

    spanEl.style.setProperty("width", "900px");
    spanEl.style.setProperty("height", "440px");
    layer.layout();
    pendingStill.shift()!.resolve();
    await flushMicrotasks(10);

    await until(() => poses.sets.length === 2, "settle timer to plan 900x440 set");
    expect(set0.released).not.toBe(true);
    expect(poses.showing).toBe(set0);
    expect(poses.shown).toBe(shownBefore);

    layer.wantPoses(layer.images[0]);
    expect(set0.released).not.toBe(true);
    expect(poses.showing).toBe(set0);
  });

  test("shownSource and poseRequest preserve slice metadata on DepartureSource for sliced stills and morph poses", async () => {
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
  width = "880px"
  height = "440px"
  image_slice = "14 0 6.5 0"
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

    const canvas = recordingCanvas();
    let seq = 0;
    const playback = MorphPlayback.for(h.overlay);
    playback.configure({
      host: inProcessHost(() => h.game.program),
      seed: "test",
      requestFrame: () => 0,
      cancelFrame: () => {},
      pictureCanvas: canvas.factory,
      loadPicture: async (src): Promise<PictureBitmap | undefined> => {
        const verdict = readSvgLayer(BOX_SVG, new DOMParser(), { natural: { width: 163.016, height: 44.52 } });
        if ("reason" in verdict) return undefined;
        return { image: { src } as never, width: 163.016, height: 44.52, vector: verdict.source };
      },
      rasterizeSvgLayer: async (_src, _natural, width, height) => ({
        image: { id: ++seq, width, height } as never,
        release: vi.fn(),
      }),
    });

    await h.ready;
    h.jumpTo("start");
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);

    const boxEl = h.overlay.querySelector(".box") as HTMLElement;
    const spanEl = h.overlay.querySelector(".box .image > .instance") as HTMLElement;
    boxEl.style.setProperty("--image-slice", "14 0 6.5 0");
    spanEl.style.setProperty("width", "880px");
    spanEl.style.setProperty("height", "440px");
    spanEl.style.setProperty("background-size", "100% 100%");
    const layer = (spanEl as HTMLElement & { __sdMorph?: any }).__sdMorph;
    layer.layout();

    await until(() => Boolean(layer?.drawn), "sliced morphed SVG to prepare poses at 880x440");

    const still = layer.stills[0];
    const stillSource = layer.shownSource(still, 0);
    expect(stillSource.sliceKey).toContain("14 0 6.5 0");
    expect(stillSource.slice).toBeTruthy();
    expect(stillSource.targetWidth).toBe(880);
    expect(stillSource.targetHeight).toBe(440);
    expect(stillSource.sliceGeometry?.srcBox).toEqual({ width: 163.016, height: 44.52 });

    playback.advance(0.1);
    const poses = layer.images[0].poses;
    expect(poses.showing).toBeTruthy();
    expect(poses.shown).not.toBe("rest");
    const poseSource = layer.shownSource(still, 0);
    expect(poseSource).not.toBe(stillSource);
    expect(poseSource.sliceKey).toContain("14 0 6.5 0");
    expect(poseSource.slice).toBeTruthy();
    expect(poseSource.targetWidth).toBe(880);
    expect(poseSource.targetHeight).toBe(440);
    expect(poseSource.sliceGeometry?.srcBox).toEqual({ width: 163.016, height: 44.52 });

    const departSvgA = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none"><rect width="100" height="100" fill="#111"/></svg>`;
    const departBitmapA: PictureBitmap = {
      image: { src: "departA.svg", width: 100, height: 100 } as never,
      width: 100,
      height: 100,
      vector: { text: departSvgA, viewBox: true },
    };
    const destSvgB = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" preserveAspectRatio="none"><rect width="200" height="100" fill="#222"/></svg>`;
    const destBitmapB: PictureBitmap = {
      image: { src: "destB.svg", width: 200, height: 100 } as never,
      width: 200,
      height: 100,
      vector: { text: destSvgB, viewBox: true },
    };
    still.files.bitmaps.set(0, destBitmapB);
    layer.images[0].poses = undefined;
    layer.awaitingAt = () => true;
    const departPart: any = {
      file: { src: "departA.svg", bitmap: departBitmapA },
      width: 0,
      height: 0,
      generation: 0,
    };
    const departEntry: any = { parts: [departPart] };
    still.departs = new Map([[0, departEntry]]);
    layer.acquireDeparture(
      still,
      0,
      departEntry,
      departPart,
      layer.departureSourceFor(departBitmapA, {
        width: 880,
        height: 246,
        sliceKey: "14 0 6.5 0@88000x24600",
        slice: stillSource.slice,
        targetWidth: 880,
        targetHeight: 246,
      }),
    );
    await flushMicrotasks(10);
    expect(departPart.sliceGeometry?.srcBox).toEqual({ width: 100, height: 100 });
    const departImg = departPart.image;
    expect(departImg).toBeTruthy();

    const departSource = layer.shownSource(still, 0);
    expect(departSource.sliceKey).toBe("14 0 6.5 0@88000x44000");
    expect(departSource.sliceGeometry?.srcBox).toEqual({ width: 100, height: 100 });

    departPart.busy = true;
    spanEl.style.setProperty("width", "900px");
    spanEl.style.setProperty("height", "440px");
    layer.layout();
    const departDraw = canvas.frames.at(-1)!;
    expect(departDraw).toHaveLength(3);
    expect(departDraw[0]!.image).toBe(departImg);
    expect(departDraw[0]!.sh).toBeCloseTo((14 / 100) * 880, 1);
    expect(departDraw[2]!.sh).toBeCloseTo((6.5 / 100) * 880, 1);
    expect(departDraw[0]!.dh).toBeCloseTo(topBand((14 / 100) * 900), 1);
    expect(departDraw[2]!.dh).toBeCloseTo(bottomBand((6.5 / 100) * 900, 440), 1);
  });
});
