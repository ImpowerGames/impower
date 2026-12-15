import NOVA from "../../../../../.agents/skills/drive-vscode-web/fixtures/pacing/project/assets/nova.svg";
import { MorphPlayback } from "../../../src/app/morph/MorphPlayback";
import { browserSvgLayerRasterizer, readSvgLayer } from "../../../src/app/morph/svgLayerFile";

const SIZE = { width: 640, height: 480 };

async function parsesPerRaster() {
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
  raster.release();
  return parses;
}

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

const overlay = document.body.appendChild(document.createElement("div"));

const shadow = () =>
  MorphPlayback.for(overlay).outline({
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

async function drawOutline() {
  const hold = shadow();
  const url = await hold.outline.ready;
  hold.release();
  return url;
}

async function showOutline() {
  await frame();
  const url = await shadow().outline.ready;
  const shown = document.body.appendChild(document.createElement("div"));
  shown.setAttribute("style", `position:absolute;inset:0 auto auto 0;width:${SIZE.width}px;height:${SIZE.height}px;background:#1b2a6b;mask-image:url("${url}");mask-size:100% 100%`);
  return url;
}

Object.assign(window, { parsesPerRaster, drawOutline, showOutline });
