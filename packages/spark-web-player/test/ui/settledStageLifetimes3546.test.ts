import { afterEach, describe, expect, test, vi } from "vitest";
import { BeginReconcileMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/BeginReconcileMessage";
import type { LayeredPicture, WriteImageParams } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { pictureViewOf } from "../../../spark-dom/src/utils/placePicture";
import { pendingBatchImageSrcs } from "../../src/app/managers/UIManager";
import { MorphLayer, MorphPlayback, type PictureBitmap, type PictureCanvasContext } from "../../src/app/morph/MorphPlayback";
import type { SvgLayerRaster } from "../../src/app/morph/svgLayerFile";
import { createDOMHarness, flushMicrotasks, untilShown } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const SOURCE = `replace layout stage {
  other {
    image
  }
  wrapper {
    nested {
      image
    }
  }
  sigil {
    image
    mask
  }
}
replace layout main {
  talkbox {
    content #kind=dialogue #clear {
      text
    }
  }
}

scene start
  Nothing yet.
end
`;

const BOX = { width: 400, height: 225 };
const SCREEN = { width: 800, height: 450 };
const DRAWN = { width: 160, height: 90 };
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
  instructions: [
    {
      control: "show",
      content: {
        background: `url("${src}")`,
        imageNames: name,
        srcs: [src],
        pictures: [picture(name, src)],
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
  const screen = Object.getOwnPropertyDescriptor(win, "screen");
  Object.defineProperty(win, "screen", { configurable: true, value: SCREEN });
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
  const ui = h.ui as unknown as { applyBatch: (...args: unknown[]) => void; _drawTimeout: number; _pins: unknown[] };
  const apply = ui.applyBatch.bind(h.ui);
  ui.applyBatch = (...args: unknown[]) => {
    events.push(`applied ${(args[0] as { source?: { range: { start: { line: number } } } }).source?.range.start.line}`);
    apply(...args);
  };
  const send = (
    line: number,
    messages: { id?: string | null; method: string; params: unknown }[],
    waitsForPictures?: { id: string; method: string; params: unknown }[],
    beatNumber: number | null = 1,
    settled: { settles?: boolean; settledBy?: { id?: string; method: string; params: unknown }[]; settledPictures?: { id: string; method: string; params: unknown }[]; openingPictures?: { id: string; method: string; params: unknown }[]; time?: number; passes?: boolean } = {},
  ) => {
    h.ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "ui/batch",
      params: {
        messages: messages.map(({ id, ...message }, i) => (id === null ? { jsonrpc: "2.0", ...message } : { jsonrpc: "2.0", id: id ?? `op-${line}-${i}`, ...message })),
        ...(waitsForPictures ? { waitsForPictures: waitsForPictures.map((message) => ({ jsonrpc: "2.0", ...message })) } : {}),
        ...(settled.settledBy ? { settledBy: settled.settledBy.map((message) => ({ jsonrpc: "2.0", ...message })) } : {}),
        ...(settled.settledPictures ? { settledPictures: settled.settledPictures.map((message) => ({ jsonrpc: "2.0", ...message })) } : {}),
        ...(settled.openingPictures ? { openingPictures: settled.openingPictures.map((message) => ({ jsonrpc: "2.0", ...message })) } : {}),
        ...(settled.time !== undefined ? { time: settled.time } : {}),
        ...(settled.settles ? { settled: true } : {}),
        ...(settled.passes ? { passes: true } : {}),
        ...(beatNumber !== null ? { beat: beatNumber } : {}),
        source: { uri: "file:///main.sd", range: { start: { line, character: 0 }, end: { line, character: 1 } } },
      },
    } as never);
  };
  const idOf = (selector: string) => (h.overlay.querySelector(selector) as HTMLElement & { __sdId?: string }).__sdId!;
  const originalComputed = win.getComputedStyle.bind(win);
  cleanup = () => {
    win.getComputedStyle = originalComputed;
    h.ui.onDispose();
    if (width) Object.defineProperty(proto, "offsetWidth", width);
    else delete (proto as unknown as Record<string, unknown>)["offsetWidth"];
    if (height) Object.defineProperty(proto, "offsetHeight", height);
    else delete (proto as unknown as Record<string, unknown>)["offsetHeight"];
    if (rect) Object.defineProperty(proto, "getBoundingClientRect", rect);
    if (screen) Object.defineProperty(win, "screen", screen);
  };
  const laterLayers = () =>
    [...(playback as unknown as { layers: Set<{ span: HTMLElement; active: boolean }> }).layers].filter((layer) => !h.overlay.contains(layer.span) && layer.active);
  const pins = () => ui._pins.length;
  return { h, win, ui, playback, events, rasters, send, idOf, laterLayers, pins, originalComputed };
}

type T = Awaited<ReturnType<typeof setup>>;

const boxChange = (t: T) => ({ method: "ui/update", params: { element: t.idOf(".content[data-kind=dialogue]"), attributes: { class: "content speaking" }, breakpoints: {} } });

const exchange = { method: "ui/showing", params: { changes: { exchange: 1 }, reset: true } };

const shownIn = (t: T, selector: string) => ({ method: "ui/update", params: { element: t.idOf(selector), style: { display: null }, breakpoints: {} } });

const styledImage = (t: T, pick: (el: Element) => string) => {
  const computed = t.originalComputed;
  t.win.getComputedStyle = ((el: Element, pseudo?: string | null) =>
    new Proxy(computed(el, pseudo), {
      get(target, key) {
        if (key === "getPropertyValue") {
          return (name: string) => (name === "--image" ? pick(el) : target.getPropertyValue(name));
        }
        return Reflect.get(target, key);
      },
    })) as typeof t.win.getComputedStyle;
};

describe("what a batch draws for its settled style pictures lives until the beat uses it (#3546)", () => {
  test("a batch whose beat settles on another layout waits for the box picture that layout's style gives, pins only its source, and the later write finds it drawn", async () => {
    const t = await setup();
    styledImage(t, (el) =>
      el.classList.contains("other")
        ? el.closest('[data-showing~="exchange"]')
          ? '"box:header.on"'
          : '"box:plain"'
        : "",
    );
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
    expect(pendingBatchImageSrcs(t.h.overlay)).toEqual(["/src/box-header.svg"]);
    expect(t.rasters.map((asked) => [asked.src, asked.width, asked.height])).toEqual([["/src/box-header.svg", DRAWN.width, DRAWN.height]]);
    expect(t.h.overlay.parentElement!.children).toHaveLength(1);

    t.rasters[0]!.resolve(raster("/src/box-header.svg", DRAWN.width, DRAWN.height));
    await until(() => t.events.length === 2, "the batch that changes the box");
    expect(t.events).toEqual(["applied 348", "applied 350"]);

    t.send(352, [boxArt("box:header.on", "/src/box-header.svg")], undefined, 2);
    await until(() => t.events.length === 3, "the box's picture write");
    expect(t.rasters).toHaveLength(1);
  });

  test("a plain file a box opens with keeps its source while the line waits for its time (I-4881)", async () => {
    const t = await setup();
    styledImage(t, (el) => (el.classList.contains("other") ? '"plain_box"' : ""));
    const src = "/src/plain-box.png";
    const plain = {
      id: "art-plain",
      method: "ui/write-image",
      params: {
        target: "other",
        instant: false,
        elements: [t.idOf(".other")],
        instructions: [{ control: "show", content: { background: `url("${src}")`, imageNames: "plain_box", srcs: [src] } }],
      },
    };
    const words = {
      method: "ui/write-text",
      params: { target: "content", instant: false, elements: [t.idOf(".content[data-kind=dialogue]")], instructions: [{ control: "show", text: "Hello" }] },
    };
    const ui = t.h.ui as unknown as { getDisplayTime: (time: number) => number; documentNow: () => number };
    const due = ui.documentNow() + 600;
    ui.getDisplayTime = () => due;

    t.send(370, [shownIn(t, ".other"), words], undefined, 2, { openingPictures: [plain], time: 1 });
    await flushMicrotasks(20);
    expect(t.events).toEqual([]);
    expect(t.rasters).toEqual([]);
    expect(pendingBatchImageSrcs(t.h.overlay)).toEqual([src]);

    await until(() => t.events.length === 1, "the line's time");
    expect(pendingBatchImageSrcs(t.h.overlay)).toEqual([]);
    expect(t.h.overlay.querySelector(".other")!.innerHTML).toContain(src);
  });

  test("a batch that completes a line draws the picture its own changes give a box, with no report from the page (I-4917)", async () => {
    const t = await setup();
    const other = t.h.overlay.querySelector(".other")!;
    styledImage(t, (el) => (el.classList.contains("other") ? (el.hasAttribute("data-came-in") ? '"line_box"' : '"old_box"') : ""));
    const art = (name: string) => ({
      id: `art-${name}`,
      method: "ui/write-image",
      params: {
        target: "other",
        instant: true,
        elements: [t.idOf(".other")],
        instructions: [{ control: "show", content: { background: `url("/src/${name}.png")`, imageNames: name, srcs: [`/src/${name}.png`] } }],
      },
    });
    const comesIn = { method: "ui/update", params: { element: t.idOf(".other"), attributes: { "data-came-in": "" }, breakpoints: {} } };

    t.send(380, [comesIn], undefined, null, { openingPictures: [art("old_box"), art("line_box")] });
    expect([...other.querySelectorAll(".instance")].map((el) => el.getAttribute("image"))).toEqual(["line_box"]);
  });

  test("a passed line waits for the picture a later line of its exchange gets from a style, and both show with nothing left prepared (I-5179)", async () => {
    const t = await setup();
    styledImage(t, (el) => (el.classList.contains("other") ? '"box:plain"' : ""));
    const src = "/src/box-plain.svg";
    const art = { id: "art-plain", method: "ui/write-image", params: { ...show("other", "box:plain", src), elements: [t.idOf(".other")] } };
    t.send(390, [boxChange(t)], undefined, 2, { settles: true, passes: true });
    t.send(392, [shownIn(t, ".other")], undefined, 3, { openingPictures: [art] });
    await until(() => t.rasters.length === 1 || t.events.length > 0, "the later line's box picture");
    await flushMicrotasks(20);
    expect(t.events).toEqual([]);
    expect(t.rasters.map((asked) => asked.src)).toEqual([src]);
    t.rasters[0]!.resolve(raster(src, DRAWN.width, DRAWN.height));
    await until(() => t.events.length === 2, "both lines");
    expect(t.events).toEqual(["applied 390", "applied 392"]);
    expect(t.rasters).toHaveLength(1);
    expect((t.ui as unknown as { _prepared: Map<unknown, unknown> })._prepared.size).toBe(0);
  });

  test("a passed line waits for a picture the last line only waits for, on an element not made yet, and the picture is drawn once (I-5179)", async () => {
    const t = await setup();
    const src = "/src/late-box.svg";
    const write = { id: "art-late", method: "ui/write-image", params: { ...show("not_made_yet", "box:late", src), elements: ["not-made-yet"] } };
    t.send(400, [boxChange(t)], undefined, 2, { settles: true, passes: true });
    t.send(402, [boxChange(t)], [write], 3);
    await until(() => t.rasters.length === 1 || t.events.length > 0, "the waited picture");
    await flushMicrotasks(20);
    expect(t.events).toEqual([]);
    expect(t.rasters.map((asked) => asked.src)).toEqual([src]);
    t.rasters[0]!.resolve(raster(src, DRAWN.width, DRAWN.height));
    await until(() => t.events.length === 2, "both lines");
    expect(t.events).toEqual(["applied 400", "applied 402"]);
    expect(t.rasters).toHaveLength(1);
    expect(t.laterLayers()).toHaveLength(0);
    expect((t.ui as unknown as { _prepared: Map<unknown, unknown> })._prepared.size).toBe(0);
  });

  test("a style picture that starts at a later arrival stays prepared after the exchange that carries it has shown (I-5179)", async () => {
    const t = await setup();
    styledImage(t, (el) => (el.classList.contains("other") ? '"box:next"' : ""));
    const src = "/src/box-next.svg";
    const other = t.idOf(".other");
    const instructions = show("other", "box:next", src).instructions;
    const arrives = {
      method: "ui/presence",
      params: {
        effects: [{ element: other, presence: "show", arrival: 7 }],
        bend: { bend: 1, choices: [{ element: other, target: "other", writes: [{ picture: "box:next", instructions, instant: false }] }] },
      },
    };
    t.send(410, [boxChange(t)], undefined, 2, { settles: true, passes: true });
    t.send(412, [shownIn(t, ".other"), arrives], undefined, 3);
    await until(() => t.rasters.length === 1 || t.events.length > 0, "the arriving picture");
    t.rasters[0]?.resolve(raster(src, DRAWN.width, DRAWN.height));
    await until(() => t.events.length === 2, "both lines");
    expect(t.events).toEqual(["applied 410", "applied 412"]);
    const ui = t.ui as unknown as { _prepared: Map<unknown, unknown[]> };
    expect(instructions.map((each) => ui._prepared.get(each)?.length)).toEqual([1]);
  });

  test("an unwritten style-picture holder carrying inline display none from initial hiding still draws when its settled style names a picture", async () => {
    const t = await setup();
    styledImage(t, (el) =>
      el.classList.contains("other") && el.closest('[data-showing~="exchange"]') ? '"box:header.on"' : "",
    );
    const holder = t.idOf(".other");
    (t.h.overlay.querySelector(".other") as HTMLElement).style.display = "none";
    const boxArt = (name: string, src: string) => ({ id: `art-${name}`, method: "ui/write-image", params: { ...show("other", name, src), elements: [holder] } });

    t.send(360, [boxChange(t)], undefined, 2, {
      settledBy: [exchange],
      settledPictures: [boxArt("box:header.on", "/src/box-header.svg")],
    });
    await until(() => t.rasters.length === 1 || t.events.length > 0, "the unwritten holder's settled raster");
    await flushMicrotasks(20);
    expect(t.events).toEqual([]);
    expect(t.rasters.map((asked) => asked.src)).toEqual(["/src/box-header.svg"]);

    t.rasters[0]!.resolve(raster("/src/box-header.svg", DRAWN.width, DRAWN.height));
    await until(() => t.events.length === 1, "the batch after drawing");
  });

  test("a holder hidden by its cleared content shows in the same batch that draws its settled style picture (#3748)", async () => {
    const t = await setup();
    styledImage(t, (el) =>
      el.classList.contains("other") && el.closest('[data-showing~="exchange"]') ? '"box:header.on"' : "",
    );
    const holderEl = t.h.overlay.querySelector(".other") as HTMLElement;
    const holder = t.idOf(".other");
    t.h.ui.onReceiveNotification({ jsonrpc: "2.0", ...exchange } as never);
    holderEl.style.display = "none";
    const boxArt = (name: string, src: string) => ({ id: `art-${name}`, method: "ui/write-image", params: { ...show("other", name, src), elements: [holder] } });

    t.send(370, [boxChange(t)], undefined, 2, {
      settles: true,
      settledPictures: [boxArt("box:header.on", "/src/box-header.svg")],
    });
    await until(() => t.rasters.length === 1, "the settled raster");
    t.rasters[0]!.resolve(raster("/src/box-header.svg", DRAWN.width, DRAWN.height));
    await until(() => t.events.length === 1, "the batch after drawing");

    expect(holderEl.style.display).not.toBe("none");
    expect(holderEl.querySelector("span.instance[image='box:header.on']")).not.toBeNull();
  });

  test("a style-picture holder hidden by settledBy or inside a hidden parent is skipped with no raster", async () => {
    const t = await setup();
    styledImage(t, (el) =>
      el.classList.contains("other") || el.classList.contains("nested") ? '"box:header.on"' : "",
    );
    t.send(10, [shownIn(t, ".other"), shownIn(t, ".wrapper"), shownIn(t, ".nested")]);
    await until(() => t.events.length === 1, "the holders shown");
    const otherId = t.idOf(".other");
    const wrapperId = t.idOf(".wrapper");
    const nestedId = t.idOf(".nested");

    t.send(20, [boxChange(t)], undefined, 2, {
      settledBy: [
        { id: "hide-other", method: "ui/update", params: { element: otherId, style: { display: "none" }, breakpoints: {} } },
        { id: "hide-wrapper", method: "ui/update", params: { element: wrapperId, style: { display: "none" }, breakpoints: {} } },
      ],
      settledPictures: [
        { id: "art-other", method: "ui/write-image", params: { ...show("other", "box:header.on", "/src/box-header.svg"), elements: [otherId] } },
        { id: "art-nested", method: "ui/write-image", params: { ...show("nested", "box:header.on", "/src/nested.svg"), elements: [nestedId] } },
      ],
    });
    await until(() => t.events.length === 2, "the batch firing immediately with hidden holders skipped");
    await flushMicrotasks(20);
    expect(t.rasters).toEqual([]);
    expect(t.h.overlay.parentElement!.children).toHaveLength(1);
  });

  test("a retiring holder destroyed by settledBy is skipped, while an entering parent revealed by settledBy lets its holder draw", async () => {
    const t = await setup();
    styledImage(t, (el) =>
      el.classList.contains("other") || el.classList.contains("nested") ? '"box:header.on"' : "",
    );
    t.send(10, [
      shownIn(t, ".other"),
      { method: "ui/update", params: { element: t.idOf(".wrapper"), style: { display: "none" }, breakpoints: {} } },
      shownIn(t, ".nested"),
    ]);
    await until(() => t.events.length === 1, "initial visibility");
    const otherId = t.idOf(".other");
    const wrapperId = t.idOf(".wrapper");
    const nestedId = t.idOf(".nested");

    t.send(20, [boxChange(t)], undefined, 2, {
      settledBy: [
        { id: "retire-other", method: "ui/destroy", params: { element: otherId, retired: true } },
        { id: "enter-wrapper", method: "ui/update", params: { element: wrapperId, style: { display: "flex" }, breakpoints: {} } },
      ],
      settledPictures: [
        { id: "art-other", method: "ui/write-image", params: { ...show("other", "box:header.on", "/src/retired.svg"), elements: [otherId] } },
        { id: "art-nested", method: "ui/write-image", params: { ...show("nested", "box:header.on", "/src/entering.svg"), elements: [nestedId] } },
      ],
    });
    await until(() => t.rasters.length === 1 || t.events.length > 1, "the entering holder's raster");
    await flushMicrotasks(20);
    expect(t.events).toEqual(["applied 10"]);
    expect(t.rasters.map((asked) => asked.src)).toEqual(["/src/entering.svg"]);
    expect(t.h.overlay.querySelector(".other")).not.toBeNull();

    t.rasters[0]!.resolve(raster("/src/entering.svg", DRAWN.width, DRAWN.height));
    await until(() => t.events.length === 2, "the batch after entering holder draws");
  });

  test("a speaker change carried in the batch ops resolves settledPictures without settledBy and without mutating live overlay attributes", async () => {
    const t = await setup();
    styledImage(t, (el) =>
      el.classList.contains("other")
        ? el.closest('[data-line-speaker="hero"]')
          ? '"box:hero"'
          : '"box:plain"'
        : "",
    );
    t.send(10, [shownIn(t, ".other")]);
    await until(() => t.events.length === 1, "the box shown");
    const holder = t.idOf(".other");
    const boxArt = (name: string, src: string) => ({ id: `art-${name}`, method: "ui/write-image", params: { ...show("other", name, src), elements: [holder] } });

    t.send(
      20,
      [
        boxChange(t),
        { id: null, method: "ui/showing", params: { changes: {}, line: { variant: "", speaker: "hero" } } },
      ],
      undefined,
      2,
      {
        settledPictures: [boxArt("box:plain", "/src/box-plain.svg"), boxArt("box:hero", "/src/box-hero.svg")],
      },
    );
    await until(() => t.rasters.length === 1 || t.events.length > 1, "the speaker's settled box picture");
    await flushMicrotasks(20);
    expect(t.events).toEqual(["applied 10"]);
    expect(t.h.overlay.getAttribute("data-line-speaker")).toBeNull();
    expect(t.rasters.map((asked) => asked.src)).toEqual(["/src/box-hero.svg"]);

    t.rasters[0]!.resolve(raster("/src/box-hero.svg", DRAWN.width, DRAWN.height));
    await until(() => t.events.length === 2, "the batch after speaker picture draws");
    expect(t.h.overlay.getAttribute("data-line-speaker")).toBe("hero");
  });

  test("when the wait for a settled picture runs out, the later write marks it late after grace instead of waiting the limit out again", async () => {
    const t = await setup();
    styledImage(t, (el) =>
      el.classList.contains("other") && el.closest('[data-showing~="exchange"]') ? '"box:header.on"' : "",
    );
    const overdue: MorphLayer[] = [];
    const original = MorphLayer.prototype.overdue;
    MorphLayer.prototype.overdue = function (this: MorphLayer) {
      overdue.push(this);
      return original.call(this);
    };
    try {
      t.ui._drawTimeout = 1.5;
      t.send(370, [shownIn(t, ".other")]);
      await until(() => t.events.length === 1, "the box shown");
      const holder = t.idOf(".other");
      const art = { id: "art-header", method: "ui/write-image", params: { ...show("other", "box:header.on", "/src/box-header.svg"), elements: [holder] } };

      t.send(372, [boxChange(t)], undefined, 2, { settledBy: [exchange], settledPictures: [art] });
      await until(() => t.rasters.length === 1 || t.events.length > 1, "the settled picture's raster");
      expect(t.rasters).toHaveLength(1);
      await until(() => t.events.length === 2, "the first batch after the time limit");

      overdue.length = 0;
      const sent = performance.now();
      t.send(374, [art], undefined, 2);
      await until(() => t.events.length === 3, "the later write after grace");
      expect(performance.now() - sent).toBeLessThan(750);
      expect(overdue.length).toBeGreaterThan(0);
    } finally {
      MorphLayer.prototype.overdue = original;
    }
  });

  test("dispose during the wait and a reconcile after the batch let go of settled drawings, pins and sources", async () => {
    const t = await setup();
    styledImage(t, (el) =>
      el.classList.contains("other") && el.closest('[data-showing~="exchange"]') ? '"box:header.on"' : "",
    );
    t.send(198, [shownIn(t, ".other")]);
    await until(() => t.events.length === 1, "the box shown");
    const holder = t.idOf(".other");
    const boxArt = (name: string, src: string) => ({ id: `art-${name}`, method: "ui/write-image", params: { ...show("other", name, src), elements: [holder] } });

    t.send(200, [boxChange(t)], undefined, 2, { settledBy: [exchange], settledPictures: [boxArt("box:header.on", "/src/box-header.svg")] });
    await until(() => t.rasters.length === 1 || t.events.length > 1, "the settled box picture's raster");
    expect(t.rasters).toHaveLength(1);
    expect(t.laterLayers().length).toBeGreaterThan(0);
    expect(pendingBatchImageSrcs(t.h.overlay)).toEqual(["/src/box-header.svg"]);

    t.rasters[0]!.resolve(raster("/src/box-header.svg", DRAWN.width, DRAWN.height));
    await until(() => t.events.length === 2, "the first batch");
    expect(t.laterLayers()).toHaveLength(0);
    expect(t.pins()).toBe(1);
    expect(pendingBatchImageSrcs(t.h.overlay)).toEqual(["/src/box-header.svg"]);

    t.h.ui.onReceiveNotification(BeginReconcileMessage.type.notification({ content: true }));
    expect(t.pins()).toBe(0);
    expect(pendingBatchImageSrcs(t.h.overlay)).toEqual([]);

    t.send(202, [boxChange(t)], undefined, 3, { settledBy: [exchange], settledPictures: [boxArt("box:header.on", "/src/box-header-2.svg")] });
    await until(() => t.rasters.length === 2, "the second settled box picture's raster");
    expect(t.laterLayers().length).toBeGreaterThan(0);
    t.h.ui.onDispose();
    expect(t.laterLayers()).toHaveLength(0);
    expect(t.pins()).toBe(0);
    expect(pendingBatchImageSrcs(t.h.overlay)).toEqual([]);
    expect(t.h.overlay.parentElement!.children).toHaveLength(1);
  });

  test("real scoped spark-web-player #game stylesheet rules resolve --image through the synchronous probe without mocking getComputedStyle", async () => {
    const t = await setup();
    const doc = t.h.overlay.ownerDocument;
    const host = doc.createElement("spark-web-player");
    const game = doc.createElement("div");
    game.id = "game";
    host.appendChild(game);
    doc.body.appendChild(host);
    game.appendChild(t.h.overlay);
    const rules = doc.createElement("style");
    rules.textContent = `
      spark-web-player #game .other { --image: "box:plain"; }
      spark-web-player #game [data-showing~="exchange"] .other { --image: "box:header.on"; }
    `;
    doc.head.appendChild(rules);
    try {
      t.send(410, [shownIn(t, ".other")]);
      await until(() => t.events.length === 1, "the box shown");
      const holder = t.idOf(".other");
      const boxArt = (name: string, src: string) => ({ id: `scoped-${name}`, method: "ui/write-image", params: { ...show("other", name, src), elements: [holder] } });

      t.send(412, [boxChange(t)], undefined, 2, {
        settledBy: [exchange],
        settledPictures: [boxArt("box:plain", "/src/scoped-plain.svg"), boxArt("box:header.on", "/src/scoped-header.svg")],
      });
      await until(() => t.rasters.length === 1 || t.events.length > 1, "the scoped stylesheet settled raster");
      await flushMicrotasks(20);
      expect(t.events).toEqual(["applied 410"]);
      expect(t.rasters.map((asked) => asked.src)).toEqual(["/src/scoped-header.svg"]);
      expect(game.children).toHaveLength(1);
      expect(t.h.overlay.getAttribute("data-showing")).toBeNull();

      t.rasters[0]!.resolve(raster("/src/scoped-header.svg", DRAWN.width, DRAWN.height));
      await until(() => t.events.length === 2, "the batch after scoped stylesheet draw");
      expect(t.pins()).toBe(1);

      t.send(414, [boxArt("box:header.on", "/src/scoped-header.svg")], undefined, 2);
      await until(() => t.events.length === 3, "the later write hitting the pinned raster");
      expect(t.rasters).toHaveLength(1);
    } finally {
      rules.remove();
      host.remove();
    }
  });
});
