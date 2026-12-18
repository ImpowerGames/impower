import { describe, expect, test, vi } from "vitest";
import { MorphPlayback, type PictureBitmap, type PictureCanvasContext } from "../../src/app/morph/MorphPlayback";
import { createDOMHarness } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const svg = (fill: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="${fill}"/></svg>`)}`;

const grow = (name: string, target: string, scale: number) => `define animation.${name} {
  target = layer.${target}
  keyframes {
    { transform = "scale(1)" }
    { transform = "scale(${scale})" }
  }
  timing {
    duration = "1s"
  }
}
`;

const source = (line: string) => `define image.ART {
  src = "${svg("#d33")}"
}

${grow("growself", "self", 2)}

define transition.stagegrow {
  stage = animation.growself
}

layout main {
  stage {
    portrait {
      image
    }
  }
}

scene start
  ${line} Ready.
end
`;

const SCREEN = { width: 400, height: 400 };

async function drawnFor(line: string) {
  const text = source(line);
  const at = text.split("\n").findIndex((row) => row.includes("Ready."));
  const h = createDOMHarness(text, 0, { compose: true });
  await h.ready;
  const drawn = new Set<string>();
  const win = h.overlay.ownerDocument.defaultView as Window & typeof globalThis;
  const effect = (win as unknown as { KeyframeEffect: { prototype: Record<string, unknown> } }).KeyframeEffect.prototype;
  effect["getTiming"] ??= () => ({ delay: 0, duration: 0 });
  effect["getComputedTiming"] ??= () => ({ progress: 0, endTime: 0 });
  Object.defineProperty(win, "devicePixelRatio", { configurable: true, value: 1 });
  Object.defineProperty(win, "screen", { configurable: true, value: SCREEN });
  const sheet = win.document.createElement("style");
  sheet.textContent = `.instance { width: 100px !important; height: 100px !important; background-size: 100% 100% !important; background-position: 0% 0% !important; background-repeat: no-repeat !important; }`;
  win.document.head.appendChild(sheet);
  const proto = win.HTMLElement.prototype as HTMLElement;
  const laidOut = (el: HTMLElement) => el.classList.contains("instance");
  const descriptors = (["offsetWidth", "offsetHeight", "getBoundingClientRect"] as const).map((name) => [name, Object.getOwnPropertyDescriptor(proto, name)] as const);
  Object.defineProperty(proto, "offsetWidth", { configurable: true, get(this: HTMLElement) { return laidOut(this) ? 100 : 0; } });
  Object.defineProperty(proto, "offsetHeight", { configurable: true, get(this: HTMLElement) { return laidOut(this) ? 100 : 0; } });
  Object.defineProperty(proto, "getBoundingClientRect", {
    configurable: true,
    value(this: HTMLElement) {
      const side = laidOut(this) ? 100 : 0;
      return { x: 0, y: 0, left: 0, top: 0, right: side, bottom: side, width: side, height: side, toJSON() {} };
    },
  });
  const configure = () =>
    MorphPlayback.for(h.overlay).configure({
      requestFrame: (callback) => win.setTimeout(() => callback(win.performance.now()), 16) as unknown as number,
      cancelFrame: (handle) => win.clearTimeout(handle),
      pictureCanvas: () => ({ globalAlpha: 1, imageSmoothingEnabled: true, setTransform: () => {}, clearRect: () => {}, drawImage: () => {} }) as PictureCanvasContext,
      loadPicture: async (src): Promise<PictureBitmap> => ({
        image: { src } as never,
        width: 100,
        height: 100,
        vector: { text: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"/>', viewBox: true, src } as never,
      }),
      rasterizeSvgLayer: async (_source, _natural, width, height) => {
        drawn.add(`${width}x${height}`);
        return { image: { src: `raster ${width}x${height}` } as never, release: () => {} };
      },
    });
  await h.rerender(text, at, { afterConnect: configure });
  for (let i = 0; i < 400 && drawn.size === 0; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  h.ui.onDispose();
  for (const [name, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(proto, name, descriptor);
    else delete (proto as unknown as Record<string, unknown>)[name];
  }
  return [...drawn];
}

describe("a picture is drawn at the scale of the animations of its write that enlarge it (I-2854)", () => {
  test.each([
    ["[[show portrait ART]]", 1],
    ["[[show portrait ART with growself]]", 2],
    ["[[show portrait ART with growself with growself]]", 4],
    ["[[show portrait ART using stagegrow]]", 2],
    ["[[show portrait ART using stagegrow with growself]]", 4],
  ])("`%s` draws the picture for %s×", async (line, expected) => {
    expect(await drawnFor(line)).toEqual([`${SCREEN.width * expected}x${SCREEN.height * expected}`]);
  });
});
