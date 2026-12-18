import { afterEach, describe, expect, test, vi } from "vitest";
import { createMorphHost, layeredMorphSource } from "@impower/sparkdown/src/morph/hosts";
import { buildMorphRecipe, serializeMorphRecipe } from "@impower/sparkdown/src/morph/recipe";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { talk, talkingPortrait } from "@impower/sparkdown/test/morph/fixtures";
import type { LayeredPicture, WriteImageParams } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { pictureViewOf } from "../../../spark-dom/src/utils/placePicture";
import { MorphPlayback, type PictureBitmap, type PictureCanvasContext } from "../../src/app/morph/MorphPlayback";
import type { SvgLayerRaster } from "../../src/app/morph/svgLayerFile";
import { createDOMHarness, flushMicrotasks, untilShown } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const SOURCE = `layout main {
  stage {
    sigil {
      image
    }
    badge {
      image
    }
    portrait {
      image
      mask
    }
  }
}

scene start
  Nothing yet.
end
`;

const SVG = { text: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"/>', viewBox: true };
const vector = (src: string): PictureBitmap => ({ image: { src } as never, width: 160, height: 90, vector: { ...SVG, src } as never });
const bitmap = (src: string, w = 100, h = 100): PictureBitmap => ({ image: { src } as never, width: w, height: h });

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 1000; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

async function setup(options: {
  css?: string;
  dpr?: number;
  screen?: { width: number; height: number };
  boxOf?: (el: HTMLElement) => { width: number; height: number };
  stretchOf?: (el: HTMLElement) => { x: number; y: number };
  holdRasters?: boolean;
  square?: boolean;
} = {}) {
  const h = createDOMHarness(SOURCE, 0, { compose: true });
  await h.ready;
  await h.rerender(SOURCE, 0);
  await untilShown(h.overlay);
  const win = h.overlay.ownerDocument.defaultView as Window & typeof globalThis;
  const effect = (win as unknown as { KeyframeEffect: { prototype: Record<string, unknown> } }).KeyframeEffect.prototype;
  effect["getTiming"] ??= () => ({ delay: 0, duration: 0 });
  effect["getComputedTiming"] ??= () => ({ progress: 0, endTime: 0 });
  Object.defineProperty(win, "devicePixelRatio", { configurable: true, value: options.dpr ?? 1 });
  Object.defineProperty(win, "screen", { configurable: true, value: options.screen ?? { width: 1920, height: 1080 } });
  const sheet = win.document.createElement("style");
  sheet.textContent = options.css ?? `.instance { width: 400px !important; height: 225px !important; background-size: 100% 100% !important; background-position: 0% 0% !important; background-repeat: no-repeat !important; }`;
  win.document.head.appendChild(sheet);
  const proto = win.HTMLElement.prototype as HTMLElement;
  const laidOut = (el: HTMLElement) => {
    for (let at: HTMLElement | null = el; at; at = at.parentElement) if (at.style.getPropertyValue("display") === "none") return false;
    return el.classList.contains("instance");
  };
  const boxOf = options.boxOf ?? ((el: HTMLElement) => (el.closest(".wide") ? { width: 800, height: 450 } : { width: 400, height: 225 }));
  const widthDesc = Object.getOwnPropertyDescriptor(proto, "offsetWidth");
  const heightDesc = Object.getOwnPropertyDescriptor(proto, "offsetHeight");
  const rectDesc = Object.getOwnPropertyDescriptor(proto, "getBoundingClientRect");
  Object.defineProperty(proto, "offsetWidth", { configurable: true, get(this: HTMLElement) { return laidOut(this) ? boxOf(this).width : 0; } });
  Object.defineProperty(proto, "offsetHeight", { configurable: true, get(this: HTMLElement) { return laidOut(this) ? boxOf(this).height : 0; } });
  Object.defineProperty(proto, "getBoundingClientRect", {
    configurable: true,
    value(this: HTMLElement) {
      if (!laidOut(this)) return { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON() {} };
      const box = boxOf(this);
      const zoom = pictureViewOf(this).zoom;
      const stretch = options.stretchOf?.(this) ?? { x: 1, y: 1 };
      const w = box.width * stretch.x * zoom;
      const ht = box.height * stretch.y * zoom;
      return { x: 0, y: 0, left: 0, top: 0, right: w, bottom: ht, width: w, height: ht, toJSON() {} };
    },
  });
  const rasters: { src: string; width: number; height: number; resolve: (r: SvgLayerRaster | undefined) => void }[] = [];
  const events: string[] = [];
  let outlineCount = 0;
  const playback = MorphPlayback.for(h.overlay);
  playback.configure({
    requestFrame: (cb) => win.setTimeout(() => cb(win.performance.now()), 16) as unknown as number,
    cancelFrame: (id) => win.clearTimeout(id),
    pictureCanvas: () => ({ globalAlpha: 1, imageSmoothingEnabled: true, setTransform: () => {}, clearRect: () => {}, drawImage: () => {} } as PictureCanvasContext),
    loadPicture: async (src) => (src.endsWith(".svg") ? (options.square ? { ...vector(src), width: 100, height: 100 } : vector(src)) : bitmap(src)),
    rasterizeSvgLayer: (source, _natural, w, ht) => {
      const src = (source as unknown as { src?: string }).src ?? "pose";
      return new Promise((resolve) => {
        const entry = { src, width: w, height: ht, resolve };
        rasters.push(entry);
        if (!options.holdRasters) resolve({ image: { src: `raster ${src} ${w}x${ht}`, width: w, height: ht } as never, release: () => {} });
      });
    },
    encodeOutline: async () => ({ url: `blob:outline-${++outlineCount}`, release: () => {} }),
  });
  const mounted: { kind: string; base: string; held: boolean }[] = [];
  const mount = playback.mount.bind(playback);
  playback.mount = ((...args: Parameters<typeof playback.mount>) => {
    mounted.push({ kind: args[3], base: args[4], held: args[7] === true });
    return mount(...args);
  }) as typeof playback.mount;
  const ui = h.ui as unknown as { applyBatch: (...args: unknown[]) => void };
  const origApply = ui.applyBatch.bind(h.ui);
  const posesAtApply: number[] = [];
  const afterApply: (() => void)[] = [];
  ui.applyBatch = (...args: unknown[]) => {
    events.push("applied");
    posesAtApply.push(rasters.filter((r) => r.src === "pose").length);
    origApply(...args);
    for (const check of afterApply) check();
  };
  let id = 0;
  let beatNumber = 0;
  const batch = (writes: WriteImageParams[], line = 20, before: { method: string; params: unknown; notification?: boolean }[] = [], extra: Record<string, unknown> = {}) => {
    h.ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "ui/batch",
      params: {
        beat: ++beatNumber,
        messages: [
          ...before.map(({ notification, ...m }) => (notification ? { jsonrpc: "2.0", ...m } : { jsonrpc: "2.0", id: `op-${++id}`, ...m })),
          ...writes.map((params) => ({ jsonrpc: "2.0", id: `write-${++id}`, method: "ui/write-image", params })),
        ],
        source: { uri: "file:///main.sd", range: { start: { line, character: 0 }, end: { line, character: 1 } } },
        ...extra,
      },
    } as never);
  };
  const spanOf = (target: string, kind = "image") => (Array.from(h.overlay.querySelectorAll(`.${target} > .${kind} > .instance`)) as HTMLElement[]).at(-1);
  const canvasOf = (target: string) => spanOf(target)?.querySelector(":scope > span.morph")?.shadowRoot?.querySelector("canvas") ?? null;
  cleanup = () => {
    h.ui.onDispose();
    if (widthDesc) Object.defineProperty(proto, "offsetWidth", widthDesc);
    else delete (proto as unknown as Record<string, unknown>)["offsetWidth"];
    if (heightDesc) Object.defineProperty(proto, "offsetHeight", heightDesc);
    else delete (proto as unknown as Record<string, unknown>)["offsetHeight"];
    if (rectDesc) Object.defineProperty(proto, "getBoundingClientRect", rectDesc);
  };
  const idOf = (selector: string) => (h.overlay.querySelector(selector) as HTMLElement & { __sdId?: string }).__sdId!;
  return { h, win, playback, rasters, events, posesAtApply, mounted, afterApply, batch, spanOf, canvasOf, idOf };
}

const OUTSIDE_REPEATS = `span.instance { background-repeat: repeat; } .stage span.instance { width: 400px !important; height: 225px !important; background-size: 100% 100% !important; background-position: 0% 0% !important; background-repeat: no-repeat !important; }`;

const KIT = ["base", "closed", "open"];

const kitContext = {
  image: Object.fromEntries(KIT.map((name) => [name, { $type: "image", $name: name, src: `/src/${name}.png`, uri: `file:///${name}.png` }])),
  layeredimage: {
    kit: { $type: "layeredimage", $name: "kit", assets: { base: { $name: "base" }, "mouth.closed default": { $name: "closed" }, "mouth.open": { $name: "open" } } },
  },
};

const talkingKit = (target: string): WriteImageParams => {
  const files = KIT.map((name) => ({ src: `/src/${name}.png`, name: `${name}.png` }));
  return {
    target,
    instant: false,
    instructions: [
      {
        control: "show",
        content: {
          background: 'url("/src/closed.png"), url("/src/base.png")',
          imageNames: "kit",
          srcs: files.map((f) => f.src),
          morph: {
            plays: [
              {
                layer: 0,
                picture: { span: 2, files },
                ref: { morphs: ["m"], key: "kit-bitmap", image: "kit", selection: "{}", groups: ["mouth"] },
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
  };
};

const kitHost = () => {
  const recipe = serializeMorphRecipe(buildMorphRecipe("m", { blend: "cut", keyframes: [{ offset: 0, mouth: { state: "closed" } }, { offset: 1, mouth: { state: "open" } }] } as never));
  return createMorphHost({ service: new MorphBakeService(), channel: () => ({ recipes: { m: recipe }, variants: {} }), readSource: layeredMorphSource(() => kitContext as never) });
};

const showVector = (target: string): WriteImageParams => ({
  target,
  instant: false,
  instructions: [{ control: "show", content: { background: 'url("/src/dusk.svg")', imageNames: "dusk", srcs: ["/src/dusk.svg"], pictures: [{ layer: 0, span: 1, name: "dusk", vector: true, files: [{ src: "/src/dusk.svg", name: "dusk.svg" }] }] } }],
});

describe("a picture drawn on the stage outside the player is drawn as the player draws it (#3670)", () => {
  test("a layered picture's morph canvas is built even where the page outside the player repeats backgrounds", async () => {
    const t = await setup({ css: OUTSIDE_REPEATS });
    t.playback.configure({ host: kitHost() });
    t.batch([talkingKit("badge")], 20);
    await until(() => t.events.includes("applied"), "the beat");
    await until(() => t.canvasOf("badge") !== null, "the morph canvas");
    expect(t.canvasOf("badge")).not.toBeNull();
  });

  test("a layered picture whose morph canvas could not be built on the stage builds it once taken into the player", async () => {
    const t = await setup({ css: OUTSIDE_REPEATS.replace("span.instance { background-repeat: repeat; }", "span.instance { background-repeat: repeat !important; }") });
    t.playback.configure({ host: kitHost() });
    t.batch([talkingKit("badge")], 20);
    await until(() => t.events.includes("applied"), "the beat");
    await until(() => t.canvasOf("badge") !== null, "the morph canvas");
    expect(t.canvasOf("badge")).not.toBeNull();
  });

  test("the poses of an SVG layer inside a layered picture are drawn before its beat fires", async () => {
    const t = await setup({ css: OUTSIDE_REPEATS });
    const sway = buildMorphRecipe("sway", { blend: "cut", keyframes: [{ offset: 0, face: { opacity: "1" } }, { offset: 1, face: { opacity: "50%" } }] } as never);
    const layered =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><image data-name="base" data-layer="0" x="0" y="0" width="100" height="100"/><g data-name="face"><image data-name="nova" data-layer="1" x="0" y="0" width="100" height="100"/></g></svg>';
    t.playback.configure({
      loadPicture: async (src) => (src.endsWith(".svg") ? { image: { src } as never, width: 100, height: 100, vector: { text: talkingPortrait(), viewBox: true, src } as never } : bitmap(src, 100, 100)),
      host: createMorphHost({
        service: new MorphBakeService(),
        channel: () => ({ recipes: { talk: serializeMorphRecipe(talk({ blend: "cut", clips: [] })), sway: serializeMorphRecipe(sway) }, variants: {} }),
        readSource: async (ref) => ({ text: ref.image === "kit" ? layered : talkingPortrait() }),
      }),
    });
    const timing = { duration: 0.4, delay: 0, easing: "linear", iterations: 1, direction: "normal" } as never;
    const talkPlay = { ref: { morphs: ["talk"], key: "poses-inner", image: "nova", selection: "{}", groups: ["mouth"] }, morph: "talk", timing, definition: "talk" };
    t.batch(
      [
        {
          target: "badge",
          instant: false,
          instructions: [
            {
              control: "show",
              content: {
                background: 'url("/src/nova.svg"), url("/src/base.png")',
                imageNames: "kit",
                srcs: ["/src/base.png", "/src/nova.svg"],
                morph: {
                  plays: [
                    {
                      layer: 0,
                      picture: { span: 2, files: [{ src: "/src/base.png", name: "base.png", layer: 0 }, { src: "/src/nova.svg", name: "nova.svg", layer: 1, plays: [talkPlay] }] },
                      ref: { morphs: ["sway"], key: "poses-kit", image: "kit", selection: "{}", groups: [] },
                      morph: "sway",
                      timing,
                      definition: "sway",
                    },
                  ],
                  epoch: 0,
                },
                pictures: [{ layer: 0, span: 2, name: "kit", vector: true, files: [{ src: "/src/base.png", name: "base.png" }, { src: "/src/nova.svg", name: "nova.svg" }] }],
              },
            },
          ],
        },
      ],
      20,
    );
    await until(() => t.events.includes("applied"), "the beat");
    expect(t.posesAtApply[0]).toBeGreaterThan(0);
  });
});

describe("a shown picture's canvas follows its screen scale at once (#3670)", () => {
  test("a picture whose box and scale change together is recomposed at the size a fresh showing has", async () => {
    const t = await setup({
      css: `.instance { width: 400px !important; height: 225px !important; background-size: 100% 100% !important; background-position: 0% 0% !important; background-repeat: no-repeat !important; } .wide .instance { width: 800px !important; height: 450px !important; }`,
      stretchOf: (el) => (el.closest(".big") ? { x: 2, y: 2 } : { x: 1, y: 1 }),
    });
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    const badge = t.h.overlay.querySelector(".badge") as HTMLElement & { __sdId?: string };
    sigil.style.removeProperty("display");
    badge.style.removeProperty("display");
    t.batch([showVector("sigil")], 20);
    await until(() => t.events.length === 1, "the first beat");
    expect([t.canvasOf("sigil")!.width, t.canvasOf("sigil")!.height]).toEqual([400, 225]);
    t.batch([showVector("badge")], 22, [
      { method: "ui/update", params: { element: sigil.__sdId, attributes: { class: "sigil wide big" }, breakpoints: {} } },
      { method: "ui/update", params: { element: badge.__sdId, attributes: { class: "badge wide big" }, breakpoints: {} } },
    ]);
    await until(() => t.events.length === 2, "the second beat");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect([t.canvasOf("badge")!.width, t.canvasOf("badge")!.height]).toEqual([1600, 900]);
    expect([t.canvasOf("sigil")!.width, t.canvasOf("sigil")!.height]).toEqual([1600, 900]);
  });

  test("a picture taken while hidden is recomposed at its screen scale as soon as it is shown", async () => {
    const t = await setup({
      css: `.instance { width: 64px !important; height: 64px !important; background-size: 100% 100% !important; background-position: 0% 0% !important; background-repeat: no-repeat !important; } [style*="display: none"] .instance { width: auto !important; height: auto !important; }`,
      boxOf: () => ({ width: 64, height: 64 }),
      stretchOf: (el) => (el.closest(".sigil") ? { x: 2, y: 2 } : { x: 1, y: 1 }),
    });
    const sigil = t.h.overlay.querySelector(".sigil") as HTMLElement & { __sdId?: string };
    sigil.style.setProperty("display", "none");
    t.batch([showVector("sigil")], 20);
    await until(() => t.events.length === 1, "the hidden beat");
    t.batch([], 22, [{ method: "ui/update", params: { element: sigil.__sdId, style: { display: null }, breakpoints: {} } }]);
    await until(() => t.events.length === 2, "the reveal");
    await flushMicrotasks(20);
    expect([t.canvasOf("sigil")!.width, t.canvasOf("sigil")!.height]).toEqual([128, 128]);
  });
});

const nova: LayeredPicture = { layer: 0, span: 1, name: "nova", vector: true, files: [{ src: "/src/nova.svg", name: "nova.svg" }] };

const showNova = (target: string, extra: Partial<WriteImageParams["instructions"][0]> = {}): WriteImageParams => ({
  target,
  instant: false,
  instructions: [{ control: "show", content: { background: 'url("/src/nova.svg")', imageNames: "nova", srcs: ["/src/nova.svg"], pictures: [nova] }, ...extra }],
});

type Layered = HTMLElement & { __sdMorph?: { base: string; group: unknown; drawn: boolean } };

const OUTLINED = /^url\("blob:outline-/;

describe("the stage reads a batch as the page will be once the batch applies (#3670)", () => {
  test("a target a created element takes by the batch's own class update has its image and its outline in place as the beat applies", async () => {
    const t = await setup();
    const atApply: { mask: string; drawn: boolean | undefined }[] = [];
    t.afterApply.push(() => atApply.push({ mask: t.spanOf("dynamic", "mask")?.style.getPropertyValue("mask-image") ?? "", drawn: (t.spanOf("dynamic") as Layered | undefined)?.__sdMorph?.drawn }));
    t.batch([showNova("dynamic")], 22, [
      { method: "ui/create", params: { parent: t.idOf(".stage"), element: "made-dyn", type: "div", name: "holder", breakpoints: {} } },
      { method: "ui/create", params: { parent: "made-dyn", element: "made-dyn-img", type: "div", name: "image", breakpoints: {} } },
      { method: "ui/create", params: { parent: "made-dyn", element: "made-dyn-mask", type: "div", name: "mask", breakpoints: {} } },
      { method: "ui/update", params: { element: "made-dyn", attributes: { class: "dynamic" }, breakpoints: {} } },
    ]);
    await until(() => t.events.length === 1, "the beat");
    expect(atApply[0]!.drawn).toBe(true);
    expect(atApply[0]!.mask).toMatch(OUTLINED);
    const image = (t.spanOf("dynamic") as Layered).__sdMorph!;
    const mask = (t.spanOf("dynamic", "mask") as Layered).__sdMorph!;
    expect(image.group).toBe(mask.group);
    expect(image.base).toBe("made-dyn:background_image:0");
    expect(t.mounted.filter((entry) => !entry.held)).toEqual([]);
  });

  test("a shown element the batch renames to the target has its image and its outline in place as the beat applies", async () => {
    const t = await setup();
    const portrait = t.idOf(".portrait");
    const atApply: { mask: string; drawn: boolean | undefined }[] = [];
    t.afterApply.push(() => atApply.push({ mask: t.spanOf("hero", "mask")?.style.getPropertyValue("mask-image") ?? "", drawn: (t.spanOf("hero") as Layered | undefined)?.__sdMorph?.drawn }));
    t.batch([showNova("hero")], 22, [{ method: "ui/update", params: { element: portrait, attributes: { class: "hero" }, breakpoints: {} } }]);
    await until(() => t.events.length === 1, "the beat");
    expect(atApply[0]!.drawn).toBe(true);
    expect(atApply[0]!.mask).toMatch(OUTLINED);
    expect((t.spanOf("hero") as Layered).__sdMorph!.base).toBe(`${portrait}:background_image:0`);
    expect(t.mounted.filter((entry) => !entry.held)).toEqual([]);
  });

  test("a batch that sends again the elements a target already has stages each of the target's pictures once", async () => {
    const t = await setup();
    const portrait = t.idOf(".portrait");
    t.batch(
      [showNova("portrait")],
      22,
      [
        { notification: true, method: "ui/reconcile-begin", params: {} },
        { method: "ui/create", params: { parent: t.idOf(".stage"), element: portrait, type: "div", name: "portrait", breakpoints: {} } },
        { method: "ui/create", params: { parent: portrait, element: t.idOf(".portrait > .image"), type: "div", name: "image", breakpoints: {} } },
        { method: "ui/create", params: { parent: portrait, element: t.idOf(".portrait > .mask"), type: "div", name: "mask", breakpoints: {} } },
      ],
      { sweep: true },
    );
    await until(() => t.events.length === 1, "the beat");
    expect(t.mounted.filter((entry) => entry.held).map((entry) => entry.base)).toEqual([`${portrait}:background_image:0`, `${portrait}:mask_image:0`]);
  });

  test("a second element of a target's name, made beside the first one sent again, takes the picture drawn for it", async () => {
    const t = await setup();
    const main = t.idOf(".main");
    const stage = t.idOf(".stage");
    const portrait = t.idOf(".portrait");
    const atApply: (boolean | undefined)[] = [];
    t.afterApply.push(() => atApply.push((t.h.overlay.querySelectorAll(".portrait")[1]?.querySelector(".image > .instance") as Layered | null)?.__sdMorph?.drawn));
    t.batch(
      [showNova("portrait#1")],
      22,
      [
        { notification: true, method: "ui/reconcile-begin", params: {} },
        { method: "ui/create", params: { parent: null, element: main, type: "div", name: "main", breakpoints: {} } },
        { method: "ui/create", params: { parent: main, element: stage, type: "div", name: "stage", breakpoints: {} } },
        { method: "ui/create", params: { parent: stage, element: portrait, type: "div", name: "portrait", breakpoints: {} } },
        { method: "ui/create", params: { parent: portrait, element: t.idOf(".portrait > .image"), type: "div", name: "image", breakpoints: {} } },
        { method: "ui/create", params: { parent: portrait, element: t.idOf(".portrait > .mask"), type: "div", name: "mask", breakpoints: {} } },
        { method: "ui/create", params: { parent: stage, element: "second", type: "div", name: "portrait", breakpoints: {} } },
        { method: "ui/create", params: { parent: "second", element: "second-image", type: "div", name: "image", breakpoints: {} } },
      ],
      { sweep: true },
    );
    await until(() => t.events.length === 1, "the beat");
    expect(atApply).toEqual([true]);
    expect(t.mounted.map((entry) => `${entry.held ? "held" : "fresh"} ${entry.base}`)).toEqual(["held second:background_image:0"]);
  });

  test("an outline whose size the page sets once a sweep has removed its target's siblings keeps the page's size", async () => {
    const t = await setup({
      css: `.instance { width: 400px !important; height: 225px !important; background-size: 100% 100% !important; background-position: 0% 0% !important; background-repeat: no-repeat !important; } .stage > .portrait:only-child > .mask > .instance { mask-size: 100% 100%; }`,
    });
    const main = t.idOf(".main");
    const stage = t.idOf(".stage");
    const portrait = t.idOf(".portrait");
    t.batch(
      [showNova("portrait")],
      22,
      [
        { notification: true, method: "ui/reconcile-begin", params: {} },
        { method: "ui/create", params: { parent: null, element: main, type: "div", name: "main", breakpoints: {} } },
        { method: "ui/create", params: { parent: main, element: stage, type: "div", name: "stage", breakpoints: {} } },
        { method: "ui/create", params: { parent: stage, element: portrait, type: "div", name: "portrait", breakpoints: {} } },
        { method: "ui/create", params: { parent: portrait, element: t.idOf(".portrait > .image"), type: "div", name: "image", breakpoints: {} } },
        { method: "ui/create", params: { parent: portrait, element: t.idOf(".portrait > .mask"), type: "div", name: "mask", breakpoints: {} } },
      ],
      { sweep: true },
    );
    await until(() => t.events.length === 1, "the beat");
    await until(() => OUTLINED.test(t.spanOf("portrait", "mask")?.style.getPropertyValue("mask-image") ?? ""), "the outline");
    const mask = t.spanOf("portrait", "mask")!;
    expect(t.h.overlay.querySelector(".portrait")!.matches(":only-child")).toBe(true);
    expect(mask.style.getPropertyValue("mask-size")).toBe("");
    expect(t.win.getComputedStyle(mask).getPropertyValue("mask-size")).toBe("100% 100%");
  });

  test("a picture written to an element the batch makes is drawn at the scale its animations nest to, as on a shown element", async () => {
    const t = await setup({ screen: { width: 400, height: 400 }, square: true });
    const targetAnimations = [
      { keyframes: [{ scale: 1 }, { scale: 2 }], timing: { duration: 100 } },
      { target: { $name: "image" }, keyframes: [{ scale: 1 }, { scale: 3 }], timing: { duration: 100 } },
    ] as never;
    t.batch([showNova("portrait", { targetAnimations })], 22);
    await until(() => t.events.length === 1, "the shown element's beat");
    expect(t.rasters.map((entry) => `${entry.width}x${entry.height}`)).toEqual(["2400x2400"]);
    t.batch([showNova("fresh", { targetAnimations })], 24, [
      { method: "ui/create", params: { parent: t.idOf(".stage"), element: "fresh", type: "div", name: "fresh", breakpoints: {} } },
      { method: "ui/create", params: { parent: "fresh", element: "fresh-image", type: "div", name: "image", breakpoints: {} } },
    ]);
    await until(() => t.events.length === 2, "the made element's beat");
    expect((t.spanOf("fresh") as Layered).__sdMorph!.drawn).toBe(true);
    expect(t.rasters.map((entry) => `${entry.width}x${entry.height}`)).toEqual(["2400x2400"]);
  });
});
