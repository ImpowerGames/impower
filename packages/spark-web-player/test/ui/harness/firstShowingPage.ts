import type { MorphHost } from "@impower/sparkdown/src/morph/hosts";
import { MORPH_BAKE_FORMAT, type MorphRef } from "@impower/sparkdown/src/morph/types";
import NOVA from "../../../../../.agents/skills/drive-vscode-web/fixtures/pacing/project/assets/nova.svg";
import { MorphPlayback } from "../../../src/app/morph/MorphPlayback";
import { browserSvgLayerRasterizer, readSvgLayer } from "../../../src/app/morph/svgLayerFile";

const SIZE = { width: 640, height: 480 };

function portrait() {
  const verdict = readSvgLayer(NOVA, new DOMParser(), { view: window });
  if (!("source" in verdict)) throw new Error("the fixture portrait is refused");
  return verdict.source;
}

async function parsesPerRaster() {
  const source = portrait();
  const parse = DOMParser.prototype.parseFromString;
  let parses = 0;
  DOMParser.prototype.parseFromString = function (...args) {
    parses += 1;
    return parse.apply(this, args);
  };
  const raster = await browserSvgLayerRasterizer(source, { width: 1600, height: 1200 }, SIZE.width, SIZE.height, document).finally(() => {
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

const settled = () => new Promise((resolve) => setTimeout(resolve, 100));

async function drawTwice() {
  const source = portrait();
  const work = { drawn: 0, released: 0 };
  const playback = MorphPlayback.for(overlay);
  playback.configure({
    rasterizeSvgLayer: async (...args) => {
      const raster = await browserSvgLayerRasterizer(...args);
      if (!raster) return undefined;
      work.drawn += 1;
      return {
        image: raster.image,
        release: () => {
          work.released += 1;
          raster.release();
        },
      };
    },
  });
  const after: (typeof work)[] = [];
  for (let i = 0; i < 2; i++) {
    const drawing = await playback.raster(source, { width: 1600, height: 1200 }, SIZE.width, SIZE.height, document);
    drawing!.release();
    after.push({ ...work });
    await settled();
  }
  return after;
}

const early = (playback: MorphPlayback, key: string) => {
  const ref: MorphRef = { morphs: ["blink"], key, image: key, selection: "{}", groups: [], src: key };
  const controller = new AbortController();
  const host = (playback as unknown as { host: MorphHost }).host;
  host.resolve(ref, { signal: controller.signal }).then(
    (handle) => handle.release(),
    () => undefined,
  );
  return () => controller.abort();
};

async function callsOff() {
  const own = window.fetch;
  let signal: AbortSignal | null | undefined;
  window.fetch = (_input, init) => {
    signal = init?.signal;
    return new Promise(() => {});
  };
  try {
    const playback = new MorphPlayback(overlay);
    const first = early(playback, "a");
    const second = early(playback, "a");
    await settled();
    const called = [signal?.aborted];
    first();
    called.push(signal?.aborted);
    second();
    called.push(signal?.aborted);
    return called;
  } finally {
    window.fetch = own;
  }
}

async function artifactsAskedFor(keys: string[], megabytes: number) {
  const asked: string[] = [];
  const own = window.fetch;
  window.fetch = async (input) => {
    asked.push(String(input));
    return new Response(JSON.stringify({ format: MORPH_BAKE_FORMAT, key: "", status: "live", rest: "x".repeat((megabytes * 1024 * 1024) / 2), parts: [], segments: [] }));
  };
  try {
    const playback = new MorphPlayback(overlay);
    for (const key of keys) {
      early(playback, key);
      await settled();
    }
  } finally {
    window.fetch = own;
  }
  return asked;
}

Object.assign(window, { parsesPerRaster, drawOutline, showOutline, drawTwice, artifactsAskedFor, callsOff });
