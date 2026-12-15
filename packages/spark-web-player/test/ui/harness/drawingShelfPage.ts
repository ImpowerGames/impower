import NOVA from "../../../../../.agents/skills/drive-vscode-web/fixtures/pacing/project/assets/nova.svg";
import { browserDrawingPacker } from "../../../src/app/morph/drawingShelf";
import { MorphPlayback, workerOutlineEncode } from "../../../src/app/morph/MorphPlayback";
import { browserSvgLayerRasterizer, readSvgLayer } from "../../../src/app/morph/svgLayerFile";

const SIZE = { width: 640, height: 480 };

const pixelsOf = (image: CanvasImageSource) => {
  const canvas = Object.assign(document.createElement("canvas"), SIZE);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, SIZE.width, SIZE.height);
  return data.map((value, i) => (i % 4 === 3 ? value : Math.round((value * data[i - (i % 4) + 3]!) / 255)));
};

const farthest = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.reduce((most, value, i) => Math.max(most, Math.abs(value - b[i]!)), 0);

async function roundTrip() {
  const verdict = readSvgLayer(NOVA, new DOMParser(), { view: window });
  if (!("source" in verdict)) throw new Error("the fixture portrait is refused");
  const parse = DOMParser.prototype.parseFromString;
  let parses = 0;
  DOMParser.prototype.parseFromString = function (...args) {
    parses += 1;
    return parse.apply(this, args);
  };
  const raster = await browserSvgLayerRasterizer(verdict.source, { width: 1600, height: 1200 }, SIZE.width, SIZE.height, document).finally(() => {
    DOMParser.prototype.parseFromString = parse;
  });
  if (!raster) throw new Error("the rasterizer refused the portrait");
  const packer = browserDrawingPacker(window, workerOutlineEncode);
  if (!packer) return { parses, packs: false as const };
  const drawn = pixelsOf(raster.image);
  const packed = await packer.pack(raster.image);
  const opened = packed && (await packer.open(packed));
  if (!opened) throw new Error("the drawing was not packed and opened");
  const once = pixelsOf(opened.image);
  const again = await packer.pack(opened.image);
  const reopened = again && (await packer.open(again));
  if (!reopened) throw new Error("the reopened drawing was not packed and opened again");
  return { parses, packs: true as const, painted: drawn.some((value) => value > 0), once: farthest(drawn, once), twice: farthest(once, pixelsOf(reopened.image)) };
}

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

async function keepOutline() {
  const overlay = document.body.appendChild(document.createElement("div"));
  const hold = MorphPlayback.for(overlay).outline({
    state: "ready",
    key: "shadow",
    ...SIZE,
    natural: SIZE,
    draw: (context) => {
      const block = Object.assign(document.createElement("canvas"), SIZE);
      block.getContext("2d")!.fillRect(0, 0, SIZE.width, SIZE.height);
      context.drawImage(block, 0, 0, SIZE.width, SIZE.height);
    },
  });
  const url = await hold.outline.ready;
  hold.release();
  Object.assign(window, { outlineUrl: url });
  return !!url;
}

async function showOutline() {
  await frame();
  const { outlineUrl } = window as unknown as { outlineUrl: string };
  const shadow = document.body.appendChild(document.createElement("div"));
  shadow.setAttribute("style", `position:absolute;inset:0 auto auto 0;width:${SIZE.width}px;height:${SIZE.height}px;background:#1b2a6b;mask-image:url("${outlineUrl}");mask-size:100% 100%`);
}

Object.assign(window, { roundTrip, keepOutline, showOutline });
