import { afterEach, describe, expect, test, vi } from "vitest";
import { bakeMorphArtifact } from "@impower/sparkdown/src/morph/bake";
import { parseMorphEasing } from "@impower/sparkdown/src/morph/easing";
import { createMorphHost, inlineMorphSource, type MorphHost } from "@impower/sparkdown/src/morph/hosts";
import { buildMorphRecipe } from "@impower/sparkdown/src/morph/recipe";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import type { MorphArtifact, MorphTiming } from "@impower/sparkdown/src/morph/types";
import { MorphLayer, MorphPlayback, type PictureBitmap, type PictureCanvasContext } from "../../src/app/morph/MorphPlayback";
import { planOffsets, posePlan } from "../../src/app/morph/posePlan";
import { readSvgLayer } from "../../src/app/morph/svgLayerFile";
import { drawPosesOnCanvases, layOutPictures } from "./canvasPoses";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const SETTLES = "cubic-bezier(0.22, 1, 0.36, 1)";
const LEAVES = "cubic-bezier(0.64, 0, 0.78, 0)";
const FRAME = 1 / 60;
const FRAMES = 9;
const CLOSE = 1 / 64 + 1e-6;

const eased = (easing: string, frames = FRAMES) => {
  const ease = parseMorphEasing(easing)!;
  return Array.from({ length: frames + 1 }, (_, k) => ease(k / frames));
};

const furthest = (offsets: number[], values: number[]) => Math.max(...values.map((value) => Math.min(...offsets.map((offset) => Math.abs(offset - value)))));

const art = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <g data-name="arm.down default"><path data-name="arm" d="M5,10H25V30H5Z"/></g>
  <g data-name="arm.up"><path data-name="arm" d="M5,20H25V40H5Z"/></g>
  <g data-name="mouth.smile default"><path data-name="mouth" d="M50,10H70V30H50Z"/></g>
  <g data-name="mouth.frown"><path data-name="mouth" d="M50,20H70V40H50Z"/></g>
</svg>`;

const STATES = { arm: ["down", "up"], mouth: ["smile", "frown"] } as const;

interface Play {
  group: keyof typeof STATES;
  easing: string;
  trigger?: "appear" | "change";
  duration?: number;
}

function plan(plays: Play[], budget = Infinity, turned = false) {
  const recipes = plays.map(({ group }) =>
    buildMorphRecipe(group, {
      method: "match",
      keyframes: [{ offset: 0, [group]: { state: STATES[group][0] } }, { offset: 1, [group]: { state: STATES[group][1] } }],
    }),
  );
  const artifact = bakeMorphArtifact({ key: "bend-5111", source: art, selection: {}, recipes });
  expect(artifact.status).toBe("live");
  const subject = Object.assign(Object.create(MorphLayer.prototype), {
    forecast: 0,
    playback: { frameBytes: () => 0, frameBudget: () => budget },
  }) as {
    planPoses(
      owner: unknown,
      artifact: MorphArtifact,
      size: { width: number; height: number },
    ): { grids: number[]; frames: Map<string, { offsets: Record<string, number> }> };
  };
  const owner = {
    turned,
    plays: plays.map(({ group, easing, trigger = "change", duration = 0.15 }) => ({ play: { morph: group, timing: { duration, trigger, easing } } })),
  };
  const set = subject.planPoses(owner, artifact, { width: 1, height: 1 });
  const offsets = (group: string) =>
    [...new Set([0, 1, ...[...set.frames.values()].map((frame) => frame.offsets[group]).filter((offset): offset is number => offset !== undefined)])].sort((a, b) => a - b);
  return { grids: set.grids, frames: set.frames.size, offsets };
}

describe("the poses of a bend stand where its easing puts each frame (#5111)", () => {
  test.each([SETTLES, LEAVES])("%s plans a pose close to every frame, in both directions", (easing) => {
    const { offsets } = plan([{ group: "arm", easing }]);
    expect(furthest(offsets("arm"), eased(easing))).toBeLessThanOrEqual(CLOSE);
    expect(furthest(offsets("arm"), eased(easing).map((value) => 1 - value))).toBeLessThanOrEqual(1 / 18 + 1e-6);
  });

  test.each([
    [SETTLES, Infinity],
    [SETTLES, 40],
    [LEAVES, Infinity],
    [LEAVES, 40],
  ])("%s, turned back while it plays, plans a pose close to every frame it then shows, with room for %s bytes", (easing, budget) => {
    const back = plan([{ group: "arm", easing }], budget, true);
    expect(furthest(back.offsets("arm"), eased(easing).map((value) => 1 - value))).toBeLessThanOrEqual(CLOSE);
  });

  test.each([
    [SETTLES, FRAMES, 0.11],
    [LEAVES, FRAMES, 0.11],
    ["linear(0.2, 1)", 250, 0.01],
  ])("%s keeps a pose near every offset a change can turn back from when poses are short", (easing, grid, near) => {
    const drawn = posePlan({ duration: 1, trigger: "change", easing } as unknown as MorphTiming, false)!;
    for (const turned of [false, true]) {
      const offsets = planOffsets(grid, drawn, { stops: true, turnBacks: false, turned });
      expect(offsets.length).toBeLessThanOrEqual(grid + 2);
      expect(furthest(offsets, Array.from({ length: 101 }, (_, k) => k / 100))).toBeLessThanOrEqual(near);
      const own = eased(easing, grid).map((value) => (turned ? 1 - value : value));
      expect(furthest(offsets, own)).toBeLessThanOrEqual(CLOSE);
    }
  });

  test("a hold of a replay is planned where the turned play shows it", () => {
    const ease = parseMorphEasing(SETTLES)!;
    const timing = { duration: 0.15, trigger: "change" as const, easing: SETTLES, replay: [{ to: 0.3 }] } as unknown as MorphTiming;
    const drawn = posePlan(timing, false)!;
    expect(drawn.ease(0.5)).toBe(ease(0.5));
    expect(planOffsets(FRAMES, drawn, { stops: true, turnBacks: true, turned: false })).toContain(0.3);
    expect(planOffsets(FRAMES, drawn, { stops: true, turnBacks: true, turned: true })).toContain(0.7);
  });

  test("`linear` keeps the poses it had", () => {
    const { offsets } = plan([{ group: "arm", easing: "linear" }]);
    offsets("arm").forEach((offset, k) => expect(offset).toBeCloseTo(k / FRAMES, 9));
    expect(offsets("arm")).toHaveLength(FRAMES + 1);
  });

  test("`steps(...)` keeps one pose a step", () => {
    const { offsets } = plan([{ group: "arm", easing: "steps(4)" }]);
    expect(offsets("arm")).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });

  test.each(["ease", "ease-in", "ease-out", "ease-in-out", SETTLES, LEAVES])("a change with %s plans little more than `linear` does", (easing) => {
    const even = plan([{ group: "arm", easing: "linear" }]).frames;
    expect(plan([{ group: "arm", easing }]).frames).toBeLessThanOrEqual(even + 2);
  });
});

describe("a bend gives up poses in the same order when memory is short (#5111)", () => {
  const swell: Play = { group: "arm", easing: "linear(0, 1.4 51%, 1)" };

  test.each([400, 200, 100, 40, 20])("with room for %s bytes an eased play beside an overshooting one keeps at least the grid `linear` keeps", (budget) => {
    const even = plan([swell, { group: "mouth", easing: "linear" }], budget);
    const bent = plan([swell, { group: "mouth", easing: SETTLES }], budget);
    expect(bent.grids[1]).toBeGreaterThanOrEqual(even.grids[1]!);
    expect(bent.frames * 4).toBeLessThanOrEqual(budget);
  });

  test("an overshooting play shrinks before the eased play beside it", () => {
    const roomy = plan([swell, { group: "mouth", easing: SETTLES }]);
    expect(roomy.grids).toEqual([FRAMES, FRAMES]);
    const short = plan([swell, { group: "mouth", easing: SETTLES }], 4 * 60);
    expect(short.grids[1]).toBe(FRAMES);
    expect(short.grids[0]).toBeLessThan(FRAMES);
  });

  test("the poses for turning back go before any frame of the bend itself", () => {
    const short = plan([{ group: "arm", easing: SETTLES }], 4 * 10);
    expect(short.grids).toEqual([FRAMES]);
    expect(short.frames).toBeLessThanOrEqual(10);
    expect(furthest(short.offsets("arm"), eased(SETTLES))).toBeLessThanOrEqual(CLOSE);
  });
});

const FACE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="mouth.smile default"><path data-name="lip" d="M10,50 C30,80 70,80 90,50 C70,60 30,60 10,50Z" fill="#a33"/></g>
<g data-name="mouth.frown"><path data-name="lip" d="M10,60 C30,30 70,30 90,60 C70,50 30,50 10,60Z" fill="#a33"/></g>
</svg>`;

const turning = (easing: string) => `define morph.bend {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.15
    easing = "${easing}"
  }
}

scene start
  [[show portrait mia:mouth.smile]]
  Mia smiles.
  [[show portrait mia:mouth.frown]]
  Then she does not.
  [[show portrait mia:mouth.smile]]
  She smiles again.
end
`;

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

let unlayOut: (() => void) | undefined;

afterEach(() => {
  unlayOut?.();
  unlayOut = undefined;
});

describe("each frame shows the pose its easing asks for (#5111)", () => {
  test.each([SETTLES, LEAVES, "linear"])("%s, there and back", async (easing) => {
    const files = [{ uri: "inmemory:///mia.svg", type: "image", name: "mia", ext: "svg", data: FACE }];
    const h = createDOMHarness(turning(easing), 0, { files });
    unlayOut = layOutPictures(h.overlay.ownerDocument);
    const playback = MorphPlayback.for(h.overlay);
    playback.configure({ host: inProcessHost(() => h.game.program), seed: "test", requestFrame: () => 0, cancelFrame: () => {} });
    const poses = drawPosesOnCanvases(playback, { files });
    await h.ready;
    h.jumpTo("start");
    const span = () => h.overlay.querySelector(".portrait .image > .instance") as (HTMLElement & { __sdMorph?: { drawn?: boolean } }) | null;
    const shadow = () => span()?.querySelector(":scope > span.morph")?.shadowRoot ?? null;
    const shown = () => {
      const lip = Array.from(poses.shownDoc(shadow()).querySelectorAll("path")).find(
        (el) => !/display:\s*none/.test(el.closest("[style*='display']")?.getAttribute("style") ?? el.getAttribute("style") ?? ""),
      );
      return (Number(lip!.getAttribute("d")!.match(/-?\d+(?:\.\d+)?/g)![1]) - 50) / 10;
    };
    const beat = async () => {
      await h.display(h.nextBeat()!, false);
      await flushMicrotasks(10);
      await until(() => !!span()?.__sdMorph?.drawn && poses.shownText(shadow()) !== undefined, "the drawn poses");
    };
    await beat();
    for (const back of [false, true]) {
      await beat();
      playback.advance(0);
      for (const value of eased(easing).slice(1)) {
        playback.advance(FRAME);
        expect(Math.abs(shown() - (back ? 1 - value : value))).toBeLessThanOrEqual(CLOSE);
      }
      playback.advance(FRAME);
      expect(shown()).toBeCloseTo(back ? 0 : 1, 6);
    }
  });
});

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 44" width="160" height="44" preserveAspectRatio="none">
  <g data-name="rim.talk default"><path data-name="frame" d="M0,0 L160,0 L150,44 L10,44 Z" fill="#000"/></g>
  <g data-name="rim.act"><path data-name="frame" d="M0,0 L160,0 L140,44 L20,44 Z" fill="#000"/></g>
</svg>`;

const PULSE = `replace layout textbox {
  frame {
    box { image }
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  content #clear { text }
}

define style.box {
  width = "800px"
  height = "200px"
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
    (0%) { rim { state = "talk" } }
    (100%) { rim { state = "act" } }
  }
}

scene start
  [[show box ui_box morph rim_pulse]]
  Hello.
end
`;

interface Drawn {
  image: { id: number; width: number; height: number };
  sizes: number[];
}

async function resizable(paintable: boolean) {
  const h = createDOMHarness(PULSE, 0, { files: [{ uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX }] });
  unlayOut = layOutPictures(h.overlay.ownerDocument);
  const win = h.overlay.ownerDocument.defaultView as Window & typeof globalThis;
  Object.defineProperty(win, "screen", { configurable: true, value: { width: 1920, height: 1080 } });
  const frames: Drawn[][] = [];
  const context = {
    globalAlpha: 1,
    imageSmoothingEnabled: true,
    globalCompositeOperation: "source-over",
    fillStyle: "",
    setTransform: () => {},
    clearRect: () => void frames.push([]),
    drawImage: (image: Drawn["image"], ...sizes: number[]) => void frames.at(-1)!.push({ image, sizes }),
    fillRect: () => {},
  } as unknown as PictureCanvasContext;
  let id = 0;
  const raster = { stalled: false };
  const painted: string[] = [];
  const playback = MorphPlayback.for(h.overlay);
  playback.configure({
    host: inProcessHost(() => h.game.program),
    seed: "test",
    requestFrame: () => 0,
    cancelFrame: () => {},
    pictureCanvas: () => context,
    loadPicture: async (src): Promise<PictureBitmap | undefined> => {
      const verdict = readSvgLayer(BOX, new DOMParser(), { natural: { width: 160, height: 44 } });
      if ("reason" in verdict) return undefined;
      return { image: { src } as never, width: 160, height: 44, vector: verdict.source };
    },
    paintSvgLayer: (text, width, height) => {
      if (!paintable) return undefined;
      painted.push(text);
      return { image: { id: ++id, width, height } as never, release: () => {} };
    },
    rasterizeSvgLayer: (_source, _natural, width, height) =>
      raster.stalled ? new Promise(() => {}) : Promise.resolve({ image: { id: ++id, width, height } as never, release: () => {} }),
  });
  await h.ready;
  h.jumpTo("start");
  await h.display(h.nextBeat()!, false);
  await flushMicrotasks(10);
  const box = h.overlay.querySelector(".box") as HTMLElement;
  const span = h.overlay.querySelector(".box .image > .instance") as HTMLElement & { __sdMorph?: any };
  box.style.setProperty("--image-slice", "14 0 6.5 0");
  span.style.setProperty("background-size", "100% 100%");
  const size = (height: number) => {
    span.style.setProperty("width", "800px");
    span.style.setProperty("height", `${height}px`);
    span.__sdMorph.layout();
  };
  size(200);
  await until(() => Boolean(span.__sdMorph?.drawn), "the box's poses");
  const landed = () =>
    until(() => {
      const resizing = span.__sdMorph.images[0].poses.resizing;
      return !resizing || !resizing.drawing;
    }, "the pose being drawn for the resize");
  return { playback, layer: span.__sdMorph, size, frames, landed, raster, painted };
}

const UNEVEN: [number, number][] = [
  [0.016, 205],
  [0.05, 260],
  [0.017, 282],
  [0.067, 351],
  [0.016, 366],
  [0.033, 391],
  [0.05, 417],
  [0.017, 420],
];

function lowerCorner(text: string): number {
  const corners = Array.from(text.matchAll(/ d=["']([^"']*)["']/g), ([, d]) => {
    const points = d!.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
    return Math.max(...points.filter((_, k) => k % 2 === 0 && points[k + 1]! > 30));
  });
  return Math.min(...corners);
}

describe("a bending picture keeps straight sides while its box resizes (#5107, #5111)", () => {
  test("every frame is drawn at the size its box has, however long the frame before it lasted", async () => {
    const { playback, size, frames, raster, painted } = await resizable(true);
    raster.stalled = true;
    let time = 0;
    for (const [gap, height] of UNEVEN) {
      playback.advance(gap);
      time += gap;
      size(height);
      const last = frames.at(-1)!;
      expect(last.length).toBeGreaterThan(0);
      for (const { image } of last) expect([image.width, image.height]).toEqual([800, height]);
      expect(Math.abs(lowerCorner(painted.at(-1)!) - (150 - 10 * (time / 0.5)))).toBeLessThanOrEqual(0.25);
    }
  });

  test("a picture that cannot be painted at once keeps its edges at their distance from the box on uneven frames", async () => {
    const { playback, size, frames, landed } = await resizable(false);
    for (const [gap, height] of UNEVEN) {
      playback.advance(gap);
      size(height);
      const last = frames.at(-1)!;
      if (last.length === 1) expect(Math.abs((70 * height) / last[0]!.image.height - 70)).toBeLessThanOrEqual(1);
      else {
        const rows = last.map(({ sizes }) => sizes.slice(-4));
        expect([rows[0]![1], rows[0]![3]]).toEqual([0, 70]);
        expect(rows.at(-1)![1]! + rows.at(-1)![3]!).toBe(height);
        expect(Math.abs(rows.at(-1)![3]! - 32.5)).toBeLessThanOrEqual(1);
      }
      await landed();
    }
  });

  test("a pose that is late is waited for one frame, then the picture moves on with a drawing it has", async () => {
    const { playback, size, frames, landed, raster } = await resizable(false);
    const shown: number[] = [];
    for (let step = 1; step <= 10; step++) {
      playback.advance(FRAME);
      size(200 + step * 20);
      shown.push(frames.at(-1)![0]!.image.id);
      raster.stalled ||= step >= 5;
      if (!raster.stalled) await landed();
    }
    for (let at = 2; at < shown.length; at++) expect(new Set(shown.slice(at - 2, at + 1)).size).toBeGreaterThan(1);
    expect(new Set(shown.slice(-3)).size).toBe(3);
  });

  test.each([true, false])("once the box rests the full set is drawn at its size and the single poses are let go (painted at once: %s)", async (paintable) => {
    const { playback, layer, size, frames, landed } = await resizable(paintable);
    for (let step = 1; step <= 5; step++) {
      playback.advance(FRAME);
      size(200 + step * 20);
      await landed();
    }
    const poses = () => layer.images[0].poses;
    expect(poses().resizing).toBeDefined();
    await until(() => poses().sets.some((set: any) => !set.released && set.height === 300 && !set.running && set.queue.length === 0), "the resting set");
    playback.advance(FRAME);
    expect(poses().resizing).toBeUndefined();
    expect(frames.at(-1)!).toHaveLength(1);
    expect(frames.at(-1)![0]!.image.height).toBe(300);
  });
});
