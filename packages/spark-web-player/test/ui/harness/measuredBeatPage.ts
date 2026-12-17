import UIManager from "../../../src/app/managers/UIManager";
import { MorphPlayback, type PictureBitmap, type PictureCanvasContext } from "../../../src/app/morph/MorphPlayback";
import type { SvgLayerRaster } from "../../../src/app/morph/svgLayerFile";

let beatNumber = 0;

let id = 0;

const request = (method: string, params: unknown) => ({ jsonrpc: "2.0", id: `probe-${++id}`, method, params }) as never;

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 80"/>';

const STAGE = `<style>
body { margin: 0; }
#game { position: relative; width: 640px; height: 360px; container-type: size; container-name: screen; overflow: clip; }
spark-web-player #game-ui { position: absolute; inset: 0; }
.card { position: absolute; left: 10.5px; top: 7.25px; width: 100px; height: 60px; background-color: red; visibility: visible; --reach: 2; }
@keyframes pulse { from { scale: 1; } to { scale: 2; } }
@keyframes reach { from { scale: 1; } to { scale: var(--reach); } }
.card.pulsing { animation: pulse 10s linear infinite; }
.card.reaching { animation: reach 10s linear infinite; }
.card.rem { width: 10rem; }
.card.em { width: 10em; }
body > spark-web-player:last-child .card.last { width: 300px; }
#shell:has(> .marker) { font-size: 30px; }
#game:has(.wide) .card { width: 300px !important; background-color: rgb(0, 128, 0) !important; }
#game-ui:first-child .card.first { width: 300px; }
.card .image .instance { display: block; width: 100%; height: 50px; background-size: 100% 100%; background-repeat: no-repeat; }
</style><spark-web-player><div id="game"><div id="game-ui"></div></div></spark-web-player>`;

async function stage(holdLoad: boolean) {
  document.body.innerHTML = STAGE;
  const overlay = document.getElementById("game-ui") as HTMLElement & { __sdBatch?: unknown };
  const rasters: { width: number; height: number; resolve: (raster: SvgLayerRaster | undefined) => void }[] = [];
  const context: PictureCanvasContext = { globalAlpha: 1, imageSmoothingEnabled: true, setTransform: () => {}, clearRect: () => {}, drawImage: () => {} };
  MorphPlayback.for(overlay).configure({
    loadPicture: holdLoad
      ? () => new Promise<PictureBitmap | undefined>(() => {})
      : async (src) => ({ image: { src } as never, width: 160, height: 80, vector: { text: SVG, viewBox: true, src } as never }),
    rasterizeSvgLayer: (_source, _natural, width, height) => new Promise((resolve) => rasters.push({ width, height, resolve })),
    pictureCanvas: () => context,
  });
  const ui = new UIManager({ overlay, answer() {}, emit() {}, audioClock: { reading: { outputLatency: 0 }, toDocumentTime: (time: number) => time } } as never);
  let applied = 0;
  const target = ui as unknown as { applyBatch: (...args: unknown[]) => void };
  const apply = target.applyBatch.bind(ui);
  target.applyBatch = (...args: unknown[]) => {
    applied += 1;
    apply(...args);
  };
  await ui.onReceiveRequest(request("ui/create", { parent: null, element: "card", type: "div", name: "card", breakpoints: {} }));
  await ui.onReceiveRequest(request("ui/create", { parent: "card", element: "card-image", type: "div", name: "image", breakpoints: {} }));
  const show = request("ui/write-image", {
    target: "card",
    instructions: [
      {
        control: "show",
        content: {
          background: 'url("/picture.svg")',
          imageNames: "picture",
          srcs: ["/picture.svg"],
          pictures: [{ name: "picture", layer: 0, span: 1, vector: true, files: [{ src: "/picture.svg", name: "picture.svg" }] }],
        },
      },
    ],
  });
  const batch = (messages: unknown[]) => ui.onReceiveNotification({ jsonrpc: "2.0", method: "ui/batch", params: { beat: ++beatNumber, messages } } as never);
  const sheet = (styles: Record<string, Record<string, string>>) =>
    ui.onReceiveRequest(request("ui/create", { parent: null, element: "sheet", type: "style", name: "sheet", content: { styles }, breakpoints: {} }));
  const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  return {
    ui,
    card: ui.getElement("card") as HTMLElement,
    rasters,
    show,
    batch,
    sheet,
    settle,
    applied: () => applied,
    waiting: () => Boolean(overlay.__sdBatch),
    veiled: () => Boolean((ui as unknown as { _veil?: unknown })._veil),
    look: () => {
      const card = ui.getElement("card") as HTMLElement;
      return { width: card.offsetWidth, color: getComputedStyle(card).backgroundColor };
    },
  };
}

type Staged = Awaited<ReturnType<typeof stage>>;

async function measured(t: Staged, messages: unknown[]) {
  const asked = t.rasters.length;
  const applied = t.applied();
  const before = t.look();
  t.batch(messages);
  for (let i = 0; i < 100 && t.rasters.length <= asked; i++) await t.settle(10);
  await t.settle(30);
  const during = {
    asked: t.rasters.slice(asked).map(({ width, height }) => [width, height]),
    applied: t.applied() - applied,
    waiting: t.waiting(),
    look: t.look(),
    root: document.documentElement.style.fontSize,
  };
  const seen = t.rasters.length;
  for (const raster of t.rasters.slice(asked)) raster.resolve({ image: document.createElement("canvas"), release: () => {} });
  for (let i = 0; i < 100 && t.applied() === applied; i++) await t.settle(10);
  await t.settle(100);
  const after = {
    applied: t.applied() - applied,
    later: t.rasters.slice(seen).map(({ width, height }) => [width, height]),
    look: t.look(),
    root: document.documentElement.style.fontSize,
  };
  t.ui.onDispose();
  document.documentElement.style.removeProperty("font-size");
  return { before, during, after };
}

async function sheetChanged() {
  const t = await stage(false);
  await t.sheet({ card: { width: "100px", background_color: "rgb(0, 0, 255)" } });
  return measured(t, [request("ui/update", { element: "sheet", content: { styles: { card: { width: "300px", background_color: "rgb(0, 128, 0)" } } }, breakpoints: {} }), t.show]);
}

async function sheetEnabled() {
  const t = await stage(false);
  await t.ui.onReceiveRequest(
    request("ui/create", {
      parent: null,
      element: "sheet",
      type: "style",
      name: "sheet",
      content: { styles: { card: { width: "300px", background_color: "rgb(0, 128, 0)" } } },
      attributes: { media: "not all" },
      breakpoints: {},
    }),
  );
  return measured(t, [request("ui/update", { element: "sheet", attributes: { media: "all" }, breakpoints: {} }), t.show]);
}

async function rootTextSized() {
  const t = await stage(false);
  t.card.classList.add("rem");
  return measured(t, [request("ui/theme", { breakpoints: {}, variables: [], root_text_size: "20px" }), t.show]);
}

async function ancestorSelector() {
  const t = await stage(false);
  return measured(t, [request("ui/create", { parent: "card", element: "marker", type: "div", name: "wide", breakpoints: {} }), t.show]);
}

async function siblingPosition() {
  const t = await stage(false);
  t.card.classList.add("first");
  return measured(t, [t.show]);
}

async function scaledAncestor() {
  const t = await stage(false);
  (document.querySelector("spark-web-player") as HTMLElement).style.cssText = "display: block; transform: scale(2); transform-origin: 0 0";
  return measured(t, [t.show]);
}

const showOf = (src: string) =>
  request("ui/write-image", {
    target: "card",
    instructions: [
      {
        control: "show",
        content: {
          background: `url("${src}")`,
          imageNames: "other",
          srcs: [src],
          pictures: [{ name: "other", layer: 0, span: 1, vector: true, files: [{ src, name: src.slice(1) }] }],
        },
      },
    ],
  });

async function sheetEnabledThenShown() {
  const t = await stage(false);
  await t.ui.onReceiveRequest(
    request("ui/create", {
      parent: null,
      element: "sheet",
      type: "style",
      name: "sheet",
      content: { styles: { card: { width: "300px", background_color: "rgb(0, 128, 0)" } } },
      attributes: { media: "not all" },
      breakpoints: {},
    }),
  );
  t.batch([request("ui/update", { element: "sheet", attributes: { media: "all" }, breakpoints: {} }), t.show]);
  for (let i = 0; i < 100 && t.rasters.length < 1; i++) await t.settle(10);
  const first = t.rasters.map(({ width, height }) => [width, height]);
  for (const raster of t.rasters) raster.resolve({ image: document.createElement("canvas"), release: () => {} });
  for (let i = 0; i < 100 && t.applied() < 1; i++) await t.settle(10);
  await t.settle(100);
  return { first, ...(await measured(t, [showOf("/other.svg")])) };
}

async function cascadeOrder() {
  const t = await stage(false);
  const later = document.createElement("style");
  later.textContent = ".card.ordered { width: 300px; }";
  document.body.append(later);
  t.card.classList.add("ordered");
  await t.ui.onReceiveRequest(request("ui/create", { parent: null, element: "sheet", type: "style", name: "sheet", content: ".card.ordered { width: 200px; }", breakpoints: {} }));
  return measured(t, [request("ui/update", { element: "sheet", content: ".card.ordered { width: 250px; }", breakpoints: {} }), t.show]);
}

async function rootEmSized() {
  const t = await stage(false);
  t.card.classList.add("em");
  return measured(t, [request("ui/theme", { breakpoints: {}, variables: [], root_text_size: "20px" }), t.show]);
}

async function structuralPlace() {
  const t = await stage(false);
  t.card.classList.add("last");
  return measured(t, [t.show]);
}

async function cssomSheet() {
  const t = await stage(false);
  const sheet = document.createElement("style");
  document.head.append(sheet);
  sheet.sheet!.insertRule(".card.cssom { width: 300px; }");
  t.card.classList.add("cssom");
  const result = await measured(t, [t.show]);
  sheet.remove();
  return result;
}

async function ancestorChildren() {
  const t = await stage(false);
  const shell = document.createElement("div");
  shell.id = "shell";
  shell.innerHTML = '<div class="marker"></div>';
  document.body.append(shell);
  shell.append(document.querySelector("spark-web-player")!);
  t.card.classList.add("em");
  return measured(t, [t.show]);
}

const PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

async function hostHandlers() {
  const t = await stage(false);
  const image = document.createElement("img");
  const loaded = new Promise((resolve) => image.addEventListener("load", resolve, { once: true }));
  image.setAttribute("onload", "parent.document.querySelector('.card').style.backgroundColor = 'rgb(0, 128, 0)'");
  image.src = PIXEL;
  document.body.append(image);
  await loaded;
  await t.settle(50);
  t.card.style.backgroundColor = "rgb(255, 0, 0)";
  const field = document.createElement("input");
  field.setAttribute("autofocus", "");
  document.body.append(field);
  field.focus();
  const result = await measured(t, [t.show]);
  return { ...result, focused: document.activeElement === field };
}

async function beatHandlers() {
  const t = await stage(false);
  return measured(t, [
    request("ui/create", {
      parent: "card",
      element: "pixel",
      type: "img",
      name: "pixel",
      attributes: { src: PIXEL, onload: "parent.document.querySelector('.card').style.backgroundColor = 'rgb(0, 128, 0)'" },
      breakpoints: {},
    }),
    t.show,
  ]);
}

async function sheetRemoved() {
  const t = await stage(false);
  await t.sheet({ card: { width: "300px" } });
  t.batch([t.show]);
  for (let i = 0; i < 100 && t.rasters.length < 1; i++) await t.settle(10);
  const first = t.rasters[0];
  first?.resolve({ image: document.createElement("canvas"), release: () => {} });
  for (let i = 0; i < 100 && t.applied() < 1; i++) await t.settle(10);
  await t.settle(50);
  return { first: first && [first.width, first.height], ...(await measured(t, [request("ui/destroy", { element: "sheet" })])) };
}

let held: Awaited<ReturnType<typeof stage>> | undefined;

async function holdStyleChange() {
  held = await stage(true);
  await held.settle(50);
  const scroller = document.scrollingElement!;
  return { width: scroller.scrollWidth, height: scroller.scrollHeight };
}

async function startStyleChange() {
  const t = held!;
  t.batch([request("ui/update", { element: "card", style: { width: "3000px", background_color: "rgb(0, 128, 0)" }, breakpoints: {} }), t.show]);
  await t.settle(50);
  const scroller = document.scrollingElement!;
  return { applied: t.applied(), waiting: t.waiting(), scroll: { width: scroller.scrollWidth, height: scroller.scrollHeight } };
}

function endStyleChange() {
  held?.ui.onDispose();
  held = undefined;
}

async function styledAnimation(kind: string) {
  const t = await stage(false);
  t.card.classList.add(kind === "variable" ? "reaching" : "pulsing");
  t.batch([t.show]);
  for (let i = 0; i < 100 && t.rasters.length < 1; i++) await t.settle(10);
  const result = { asked: t.rasters.map(({ width, height }) => [width, height]), applied: t.applied(), waiting: t.waiting() };
  t.ui.onDispose();
  return result;
}

(window as unknown as { measuredBeatProbe: unknown }).measuredBeatProbe = {
  sheetChanged,
  sheetEnabled,
  rootTextSized,
  ancestorSelector,
  structuralPlace,
  cssomSheet,
  ancestorChildren,
  hostHandlers,
  beatHandlers,
  sheetEnabledThenShown,
  cascadeOrder,
  rootEmSized,
  siblingPosition,
  scaledAncestor,
  sheetRemoved,
  holdStyleChange,
  startStyleChange,
  endStyleChange,
  styledAnimation,
};
