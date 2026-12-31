import { afterEach, describe, expect, test, vi } from "vitest";
import { createMorphHost, inlineMorphSource, type MorphHost } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { fixedSize, MorphPlayback, type PictureBitmap, type PictureCanvasContext } from "../../src/app/morph/MorphPlayback";
import { readSvgLayer } from "../../src/app/morph/svgLayerFile";
import { layOutPictures } from "./canvasPoses";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const PORTRAIT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1080">
  <g data-name="mouth.closed default"><path data-name="lip" d="M 400 700 L 680 700 L 680 720 L 400 720 Z" fill="#222222"/></g>
  <g data-name="mouth.open"><path data-name="lip" d="M 400 680 L 680 680 L 680 760 L 400 760 Z" fill="#222222"/></g>
</svg>`;

const EAR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="177" height="76" viewBox="0 0 177 76" preserveAspectRatio="none">
  <g data-name="ear.a default"><path data-name="fold" d="M 10 10 L 160 10 L 160 66 L 10 66 Z" fill="#ffffff"/></g>
  <g data-name="ear.b"><path data-name="fold" d="M 10 14 L 160 14 L 160 62 L 10 62 Z" fill="#eeeeee"/></g>
</svg>`;

const FILES = [
  { uri: "inmemory:///portrait.svg", type: "image", name: "portrait", ext: "svg", data: PORTRAIT_SVG },
  { uri: "inmemory:///ui_dog_ear.svg", type: "image", name: "ui_dog_ear", ext: "svg", data: EAR_SVG },
];

const SOURCE = `replace layout stage {
  portrait {
    image
  }
}
replace layout main {
  talkbox {
    ear {
      image
    }
    content #kind=dialogue #clear {
      text
    }
  }
}

define morph.talk {
  method = "match"
  timing {
    duration = 0.5
    easing = "linear"
    iterations = "infinite"
  }
  keyframes {
    (0%) {
      mouth {
        state = "closed"
      }
    }
    (100%) {
      mouth {
        state = "open"
      }
    }
  }
}

define morph.ear_breathe {
  method = "match"
  timing {
    duration = 0.5
    easing = "linear"
    iterations = "infinite"
  }
  keyframes {
    (0%) {
      ear {
        state = "a"
      }
    }
    (100%) {
      ear {
        state = "b"
      }
    }
  }
}

scene start
  [[show portrait portrait morph talk]]
  [[show ear ui_dog_ear morph ear_breathe]]
  Hello.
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

describe("viewBox-only SVGs rasterize at their viewBox bounds instead of browser default 150x150 (#3730)", () => {
  test("MorphPlayback rasterizes viewBox-only portrait at 1080x1080 while keeping explicit 177x76 UI SVG at 177x76", async () => {
    const h = createDOMHarness(SOURCE, 0, { files: FILES });
    unlayOut = layOutPictures(h.overlay.ownerDocument);
    const win = h.overlay.ownerDocument.defaultView as Window & typeof globalThis;
    Object.defineProperty(win, "devicePixelRatio", { configurable: true, value: 1 });
    Object.defineProperty(win, "screen", { configurable: true, value: { width: 1920, height: 1080 } });

    const playback = MorphPlayback.for(h.overlay);

    playback.configure({
      host: inProcessHost(() => h.game.program),
      seed: "test",
      requestFrame: () => 0,
      cancelFrame: () => {},
      pictureCanvas: () => {
        const context: PictureCanvasContext = {
          globalAlpha: 1,
          imageSmoothingEnabled: true,
          setTransform: () => {},
          clearRect: () => {},
          drawImage: () => {},
        };
        return context;
      },
      loadPicture: async (src): Promise<PictureBitmap | undefined> => {
        const isPortrait = decodeURIComponent(src).includes("1080");
        const text = isPortrait ? PORTRAIT_SVG : EAR_SVG;
        const natural = isPortrait ? { width: 150, height: 150 } : { width: 177, height: 76 };
        const verdict = readSvgLayer(text, new DOMParser(), { natural });
        if ("reason" in verdict) return undefined;
        return {
          image: { src } as never,
          ...natural,
          vector: verdict.source,
        };
      },
      rasterizeSvgLayer: (_source, _natural, width, height) => {
        return Promise.resolve({ image: { width, height } as never, release: vi.fn() });
      },
    });

    await h.ready;
    h.jumpTo("start");
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);

    const portraitSpan = () => h.overlay.querySelector(".portrait .image > .instance") as HTMLElement | null;
    const portraitLayer = () => (portraitSpan() as (HTMLElement & { __sdMorph?: any }) | null)?.__sdMorph;
    const earSpan = () => h.overlay.querySelector(".ear .image > .instance") as HTMLElement | null;
    const earLayer = () => (earSpan() as (HTMLElement & { __sdMorph?: any }) | null)?.__sdMorph;

    await until(() => Boolean(portraitLayer()?.drawn && earLayer()?.drawn), "both portrait and ear morphs to prepare poses");

    const portraitSet = portraitLayer().images[0].poses.sets[0];
    const earSet = earLayer().images[0].poses.sets[0];

    expect({ width: portraitSet.width, height: portraitSet.height }).toEqual({ width: 1080, height: 1080 });
    expect({ width: earSet.width, height: earSet.height }).toEqual({ width: 177, height: 76 });
  });

  test("readSvgLayer records intrinsic viewBox bounds only when explicit width/height are omitted", () => {
    const parser = new DOMParser();

    const viewBoxOnly = readSvgLayer(PORTRAIT_SVG, parser, { natural: { width: 150, height: 150 } });
    expect("source" in viewBoxOnly && viewBoxOnly.source.intrinsic).toEqual({ width: 1080, height: 1080 });

    const viewBoxNoneAspect = readSvgLayer(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1080" preserveAspectRatio="none"/>`,
      parser,
      { natural: { width: 150, height: 150 } },
    );
    expect("source" in viewBoxNoneAspect && viewBoxNoneAspect.source.intrinsic).toEqual({ width: 1080, height: 1080 });

    const percentSized = readSvgLayer(
      `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 1080 1080"/>`,
      parser,
      { natural: { width: 150, height: 150 } },
    );
    expect("source" in percentSized && percentSized.source.intrinsic).toEqual({ width: 1080, height: 1080 });

    const explicitSized = readSvgLayer(EAR_SVG, parser, { natural: { width: 177, height: 76 } });
    expect("source" in explicitSized && explicitSized.source.intrinsic).toBeUndefined();

    const infiniteViewBox = readSvgLayer(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1e309 1e309"/>`, parser, { natural: { width: 150, height: 150 } });
    expect("source" in infiniteViewBox && infiniteViewBox.source.intrinsic).toBeUndefined();
  });

  test("uncapped fixedSize scales small viewBox-only SVGs (24x24, 1x1) to screen fit instead of collapsing below 150x150", () => {
    const view = (devicePixelRatio: number, width: number, height: number) => ({ devicePixelRatio, screen: { width, height } }) as Window & typeof globalThis;

    expect(fixedSize({ width: 24, height: 24 }, view(1, 1920, 1080), 1, true)).toEqual({ width: 1080, height: 1080 });
    expect(fixedSize({ width: 1, height: 1 }, view(1, 1920, 1080), 1, true)).toEqual({ width: 1080, height: 1080 });
    expect(fixedSize({ width: 1080, height: 1080 }, view(2, 1920, 1080), 1, true)).toEqual({ width: 2160, height: 2160 });
    expect(fixedSize({ width: 177, height: 76 }, view(2, 1920, 1080), 1, false)).toEqual({ width: 354, height: 152 });
  });

  test("canvasBacking uses vector intrinsic bounds so zoomed/scaled viewBox-only portraits are not capped at scale 1", async () => {
    const h = createDOMHarness(SOURCE, 0, { files: FILES });
    unlayOut = layOutPictures(h.overlay.ownerDocument);
    const win = h.overlay.ownerDocument.defaultView as Window & typeof globalThis;
    Object.defineProperty(win, "devicePixelRatio", { configurable: true, value: 1 });
    Object.defineProperty(win, "screen", { configurable: true, value: { width: 1920, height: 1080 } });

    const playback = MorphPlayback.for(h.overlay);
    playback.configure({
      host: inProcessHost(() => h.game.program),
      seed: "test",
      requestFrame: () => 0,
      cancelFrame: () => {},
      pictureCanvas: () => ({
        globalAlpha: 1,
        imageSmoothingEnabled: true,
        setTransform: () => {},
        clearRect: () => {},
        drawImage: () => {},
      }),
      loadPicture: async (src): Promise<PictureBitmap | undefined> => {
        const isPortrait = decodeURIComponent(src).includes("1080");
        const text = isPortrait ? PORTRAIT_SVG : EAR_SVG;
        const natural = isPortrait ? { width: 150, height: 150 } : { width: 177, height: 76 };
        const verdict = readSvgLayer(text, new DOMParser(), { natural });
        if ("reason" in verdict) return undefined;
        return { image: { src } as never, ...natural, vector: verdict.source };
      },
      rasterizeSvgLayer: (_source, _natural, width, height) => Promise.resolve({ image: { width, height } as never, release: vi.fn() }),
    });

    await h.ready;
    h.jumpTo("start");
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);

    const portraitSpan = () => h.overlay.querySelector(".portrait .image > .instance") as HTMLElement | null;
    const portraitLayer = () => (portraitSpan() as (HTMLElement & { __sdMorph?: any }) | null)?.__sdMorph;
    await until(() => Boolean(portraitLayer()?.drawn), "portrait morph to prepare poses");

    const layer = portraitLayer();
    const verdict = readSvgLayer(PORTRAIT_SVG, new DOMParser(), { natural: { width: 150, height: 150 } });
    if ("reason" in verdict) throw new Error("expected portrait SVG source");
    const smallVerdict = readSvgLayer(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M5 12h14"/></svg>`, new DOMParser(), {
      natural: { width: 150, height: 150 },
    });
    if ("reason" in smallVerdict) throw new Error("expected small SVG source");

    expect(layer.vectorRasterSize({ width: 150, height: 150, vector: smallVerdict.source })).toEqual({ width: 1080, height: 1080 });

    const files = { width: 150, height: 150, bitmaps: new Map([[0, { width: 150, height: 150, vector: verdict.source }]]) };
    const outline = layer.readyOutline(
      { files: [{ src: "inmemory:///portrait.svg" }], vector: true },
      files,
      [{ bitmap: { width: 150, height: 150, vector: verdict.source }, raster: { image: {}, width: 1080, height: 1080 } }],
    );
    expect({ width: outline.width, height: outline.height }).toEqual({ width: 1080, height: 1080 });

    const still = { picture: { vector: true }, files };
    const plans = [{ tiles: [{ width: 500, height: 500 }] }];

    layer.sizing.style = 2;
    layer.sizing.zoom = 1;
    expect(layer.canvasBacking({ files }, 500, 500, 1)).toEqual({ w: 1000, h: 1000 });
    expect(layer.stillBacking(still, plans, { width: 500, height: 500 }, 1)).toEqual({ w: 1000, h: 1000 });

    layer.sizing.style = 1;
    layer.sizing.zoom = 2;
    expect(layer.canvasBacking({ files }, 500, 500, 1)).toEqual({ w: 1000, h: 1000 });
    expect(layer.stillBacking(still, plans, { width: 500, height: 500 }, 1)).toEqual({ w: 1000, h: 1000 });
  });
});
