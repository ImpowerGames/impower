import { afterEach, describe, expect, test, vi } from "vitest";
import type { LayeredPicture } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { getCssBgFit } from "../../../sparkle-style-transformer/src/utils/transformers";
import { MorphPlayback, type PictureBitmap, type PictureCanvasContext } from "../../src/app/morph/MorphPlayback";
import { createDOMHarness, flushMicrotasks, installJSDOM } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

let restore: (() => void) | undefined;
afterEach(() => {
  restore?.();
  restore = undefined;
});

const CARD_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100" viewBox="0 0 400 100" preserveAspectRatio="none">
  <path data-name="frame" d="M0 0L400 0L360 100L40 100Z" fill="#000000"/>
  <path data-name="paper" d="M20 10L380 10L345 90L55 90Z" fill="#ffffff"/>
  <path data-name="wedge header.off" d="M0 0L10 0L0 10Z" fill="#ff0000"/>
  <path data-name="wedge header.on" d="M390 0L400 0L400 10Z" fill="#0000ff"/>
</svg>`;

const SOURCE = `replace layout textbox {
  plain { image }
  stated { image }
  filled { image }
}

replace layout dialogue {
  content #clear { text }
}

override style.textbox {
  (>> plain) {
    width = "400px"
    height = "100px"
    image = "card"
  }
  (>> stated) {
    width = "400px"
    height = "200px"
    image = "card:header.on"
  }
  (>> filled) {
    background_fit = "fill"
  }
}

scene start
  ADA: Hello.
end
`;

const FILES = [{ uri: "inmemory:///card.svg", type: "image", name: "card", ext: "svg", data: CARD_SVG }];

function recordingCanvas() {
  const frames: { x: number; y: number; width: number; height: number }[][] = [];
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
        const [x, y, width, height] = args as [number, number, number, number];
        frames.at(-1)!.push({ x, y, width, height });
      } else if (args.length === 8) {
        const [, , , , x, y, width, height] = args as [number, number, number, number, number, number, number, number];
        frames.at(-1)!.push({ x, y, width, height });
      }
    }) as PictureCanvasContext["drawImage"],
    fillRect: () => {},
  };
  return { frames, factory: () => context };
}

describe("a style's image picture fills its element's box (#3695)", () => {
  test("builtins style.image and style.mask stretch style-image children to 100% 100% while keeping framed portraits at auto 100%", async () => {
    const h = createDOMHarness(SOURCE, 0, { files: FILES, autoOpenAll: false });
    await h.ready;
    await flushMicrotasks(10);
    const css = [...h.overlay.querySelectorAll("style")].map((style) => style.textContent ?? "").join("\n");

    const imageStart = css.indexOf(" .image {");
    const objectStart = css.indexOf(" .object {", imageStart);
    const imageRule = css.slice(imageStart, objectStart);

    expect(imageRule).toContain(":where([data-style-image])>&>* {");
    expect(imageRule).toContain("background-size: 100% 100%;");
    expect(imageRule).toContain("width: 100%;");
    expect(imageRule).toContain("object-fit: fill;");
    expect(imageRule.indexOf(":where([data-style-image])>&>* {")).toBeLessThan(imageRule.indexOf(">.framed {"));
    const framedRule = imageRule.slice(imageRule.indexOf(">.framed {"));
    expect(framedRule).toContain("background-size: auto 100%;");
    expect(framedRule).toContain("width: auto;");
    expect(framedRule).toContain("object-fit: cover;");

    const maskStart = css.indexOf(" .mask {");
    const maskRule = css.slice(maskStart, css.indexOf(" .loading {", maskStart));
    expect(maskRule).toContain(":where([data-style-image])>&>* {");
    expect(maskRule).toContain("mask-size: 100% 100%;");

    const filledRule = css.slice(css.indexOf(" .filled {"));
    expect(filledRule).toContain("background-size: 100% 100%;");
  });

  test("getCssBgFit maps fill to 100% 100%", () => {
    expect(getCssBgFit("fill")).toBe("100% 100%");
    expect(getCssBgFit("cover")).toBe("cover");
    expect(getCssBgFit("contain")).toBe("contain");
    expect(getCssBgFit("contain-vertically")).toBe("auto 100%");
  });

  test("MorphPlayback stretches a preserveAspectRatio=none SVG to fill a 400x200 box under background-size: 100% 100% and keeps auto 100% cropped for portraits", async () => {
    const env = installJSDOM();
    restore = env.restore;
    const canvas = recordingCanvas();
    const frames: ((now: number) => void)[] = [];
    const cardBitmap: PictureBitmap = {
      image: { src: "card.svg", width: 400, height: 100 } as never,
      width: 400,
      height: 100,
      vector: { text: CARD_SVG, viewBox: true },
    };
    const playback = new MorphPlayback(env.overlay, {
      requestFrame: (callback) => frames.push(callback),
      cancelFrame: () => {},
      pictureCanvas: canvas.factory,
      rasterizeSvgLayer: async (_source, _natural, width, height) => ({
        image: { src: "card.svg", width, height } as never,
        release: () => {},
      }),
      loadPicture: async () => cardBitmap,
    });
    const picture: LayeredPicture = {
      layer: 0,
      span: 1,
      vector: true,
      files: [{ src: "card.svg", name: "card.svg" }],
    };

    const mountWith = async (backgroundSize: string, fit?: { width: number; height: number; alignX: number; alignY: number; slice: boolean }) => {
      canvas.frames.length = 0;
      cardBitmap.vector = { text: CARD_SVG, viewBox: true, ...(fit ? { fit } : {}) };
      const span = env.overlay.ownerDocument.createElement("span");
      span.style.setProperty("width", "400px");
      span.style.setProperty("height", "200px");
      span.style.setProperty("background-size", backgroundSize);
      span.style.setProperty("background-position", "center");
      span.style.setProperty("background-repeat", "no-repeat");
      span.style.setProperty("background-image", 'url("card.svg")');
      env.overlay.appendChild(span);
      playback.mount(span, { plays: [], epoch: 0 }, 'url("card.svg")', "background", `box:${backgroundSize}:${fit ? "meet" : "none"}`, undefined, [picture]);
      await flushMicrotasks(10);
      for (const callback of frames.splice(0)) callback(0);
      await flushMicrotasks(10);
      span.remove();
      return canvas.frames.at(-1)?.[0];
    };

    expect(await mountWith("100% 100%")).toEqual({ x: 0, y: 0, width: 400, height: 200 });
    expect(await mountWith("100% 100%", { width: 400, height: 100, alignX: 0.5, alignY: 0.5, slice: false })).toEqual({
      x: 0,
      y: 50,
      width: 400,
      height: 100,
    });
    expect(await mountWith("auto 100%")).toEqual({ x: -200, y: 0, width: 800, height: 200 });
  });
});
