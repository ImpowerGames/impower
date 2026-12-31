import { afterEach, describe, expect, test, vi } from "vitest";
import { createMorphHost, inlineMorphSource, type MorphHost } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { AssetCache } from "../../src/app/assets/AssetCache";
import { fixedSize, MorphPlayback } from "../../src/app/morph/MorphPlayback";
import { drawPosesOnCanvases, layOutPictures } from "./canvasPoses";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const EAR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="177" height="76" viewBox="0 0 177 76" preserveAspectRatio="none">
  <g data-name="ear.a default"><path data-name="fold" d="M 10 10 L 160 10 L 160 66 L 10 66 Z" fill="#ffffff"/></g>
  <g data-name="ear.b"><path data-name="fold" d="M 10 14 L 160 14 L 160 62 L 10 62 Z" fill="#eeeeee"/></g>
</svg>`;

const BOX_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="815" height="223" viewBox="0 0 815 223" preserveAspectRatio="none">
  <g data-name="rim.dialogue default"><path data-name="rim" d="M 20 20 L 795 20 L 795 203 L 20 203 Z" fill="#e5bd2f"/></g>
  <g data-name="rim.action"><path data-name="rim" d="M 20 40 L 795 40 L 795 183 L 20 183 Z" fill="#ffffff"/></g>
</svg>`;

const FILES = [
  { uri: "inmemory:///ui_dog_ear.svg", type: "image", name: "ui_dog_ear", ext: "svg", data: EAR_SVG },
  { uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX_SVG },
];

const SOURCE = `replace layout main {
  talkbox {
    ear {
      image
    }
    frame {
      image
    }
    content #kind=dialogue #clear {
      text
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

define morph.box_rim_in {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.35
    easing = "linear(0, 1.15 60%, 1)"
  }
}

scene start
  [[show ear ui_dog_ear]]
  [[show frame ui_box:rim.dialogue]]
  Hello.
  [[show frame ui_box:rim.action]]
  Action.
end
`;

const BUDGET_300_MIB = 300 * 1024 * 1024;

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

const firstPathY = (doc: Document): number => {
  const path = Array.from(doc.querySelectorAll("path")).find(
    (el) => !/display:\s*none/.test(el.closest("[style*='display']")?.getAttribute("style") ?? el.getAttribute("style") ?? ""),
  );
  const d = path?.getAttribute("d") ?? "";
  const nums = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  return nums[1]!;
};

let unlayOut: (() => void) | undefined;

afterEach(() => {
  unlayOut?.();
  unlayOut = undefined;
});

describe("small UI SVGs stay within their natural size so box morphs do not exhaust the 300 MiB pose budget (#3715)", () => {
  test.each([1.25, 2])("at 1920x1080 dpr=%s with a 300 MiB budget, switching ui_box from dialogue to action plans inbetween poses and morphs smoothly", async (dpr) => {
    const h = createDOMHarness(SOURCE, 0, { files: FILES });
    unlayOut = layOutPictures(h.overlay.ownerDocument);
    const win = h.overlay.ownerDocument.defaultView as Window & typeof globalThis;
    Object.defineProperty(win, "devicePixelRatio", { configurable: true, value: dpr });
    Object.defineProperty(win, "screen", { configurable: true, value: { width: 1920, height: 1080 } });
    const playback = MorphPlayback.for(h.overlay);
    playback.configure({ host: inProcessHost(() => h.game.program), seed: "test", requestFrame: () => 0, cancelFrame: () => {} });
    const poses = drawPosesOnCanvases(playback, { files: FILES });
    Object.defineProperty(playback, "frameBudget", { configurable: true, get: () => () => BUDGET_300_MIB, set: () => {} });

    await h.ready;
    h.jumpTo("start");

    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);

    const earSpan = () => h.overlay.querySelector(".ear .image > .instance") as HTMLElement | null;
    const earLayer = () => (earSpan() as (HTMLElement & { __sdMorph?: any }) | null)?.__sdMorph;
    await until(() => Boolean(earLayer()?.drawn), "the ear morph to prepare its poses");

    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);

    const frameSpan = () => h.overlay.querySelector(".frame .image > .instance") as HTMLElement | null;
    const frameLayer = () => (frameSpan() as (HTMLElement & { __sdMorph?: any }) | null)?.__sdMorph;
    const frameShadow = () => frameSpan()?.querySelector(":scope > span.morph")?.shadowRoot ?? null;

    await until(() => Boolean(frameLayer()?.drawn && poses.shownText(frameShadow()) !== undefined), "the box change morph to prepare its poses");

    const set = frameLayer().images[0].poses.sets[0];
    expect(set.grids[0]).toBeGreaterThan(1);
    expect(set.frames.size).toBeGreaterThan(2);

    playback.advance(0);
    playback.advance(0.0875);
    const midY = firstPathY(poses.shownDoc(frameShadow()));
    expect(midY).toBeGreaterThan(22);
    expect(midY).toBeLessThan(38);
  });

  test("fixedSize uses min(screenFit, natural * dpr * reach) clamped to MAX_CANVAS_PIXELS", () => {
    const view = (devicePixelRatio: number, width: number, height: number) => ({ devicePixelRatio, screen: { width, height } }) as Window & typeof globalThis;

    expect(fixedSize({ width: 177, height: 76 }, view(1, 1920, 1080))).toEqual({ width: 177, height: 76 });
    expect(fixedSize({ width: 177, height: 76 }, view(1.25, 1920, 1080))).toEqual({ width: 221, height: 95 });
    expect(fixedSize({ width: 177, height: 76 }, view(2, 1920, 1080))).toEqual({ width: 354, height: 152 });
    expect(fixedSize({ width: 177, height: 76 }, view(1, 1920, 1080), 2)).toEqual({ width: 354, height: 152 });

    expect(fixedSize({ width: 815, height: 223 }, view(1, 1920, 1080))).toEqual({ width: 815, height: 223 });
    expect(fixedSize({ width: 815, height: 223 }, view(2, 1920, 1080))).toEqual({ width: 1630, height: 446 });

    expect(fixedSize({ width: 3840, height: 2160 }, view(1, 1920, 1080), 1)).toEqual({ width: 1920, height: 1080 });
    expect(fixedSize({ width: 3840, height: 2160 }, view(1, 1920, 1080), 2)).toEqual({ width: 3840, height: 2160 });

    const capped = fixedSize({ width: 8000, height: 8000 }, view(2, 8000, 8000), 2);
    expect(capped.width * capped.height).toBeLessThanOrEqual(4096 * 4096);
  });

  test("AssetCache.drawingRoom excludes derived-pinned playing/displayed assets, matching maybeEvict", async () => {
    const cache = new AssetCache(
      {
        createImage: () => {
          const img = {
            onload: null as ((ev?: unknown) => void) | null,
            onerror: null as ((ev?: unknown) => void) | null,
            naturalWidth: 4000,
            naturalHeight: 4000,
            set src(_v: string) {
              queueMicrotask(() => this.onload?.({}));
            },
          };
          return img;
        },
      },
      { predictBytes: 100 * 1024 * 1024 },
    );
    cache.setDerivedPins(() => ["/bg-active.webp", "/bg-active-2.webp"]);
    cache.predict(
      [
        { kind: "image", src: "/bg-active.webp" },
        { kind: "image", src: "/bg-active-2.webp" },
        { kind: "image", src: "/bg-predicted.webp" },
      ],
      2,
      true,
      [1, 2, 3],
    );
    cache.followDrawings({ keptAhead: () => [], makeRoom: () => true }, "listed");
    await until(() => cache.stats().resident === 3, "all three images resident");
    const oneImageBytes = 4000 * 4000 * 4;
    expect(cache.drawingRoom(2)).toBe(100 * 1024 * 1024);
    expect(cache.drawingRoom(3)).toBe(100 * 1024 * 1024 - oneImageBytes);
  });
});
