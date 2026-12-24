import { describe, expect, test, vi } from "vitest";
import { createMorphHost, inlineMorphSource, type MorphHost } from "@impower/sparkdown/src/morph/hosts";
import { renderMorphAt } from "@impower/sparkdown/src/morph/render";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import type { MorphArtifact } from "@impower/sparkdown/src/morph/types";
import { talkingPortrait } from "@impower/sparkdown/test/morph/fixtures";
import { MorphPlayback, type MorphLayer, type PictureCanvasContext } from "../../src/app/morph/MorphPlayback";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const LIDS = `define morph.lids_blink {
  blend = "fade"
  keyframes {
    (0%) {
      lids {
        state = "off"
      }
    }
    (25%) {
      lids {
        state = "off"
      }
    }
    (50%) {
      lids {
        state = "on"
      }
    }
    (75%) {
      lids {
        state = "on"
      }
    }
    (100%) {
      lids {
        state = "off"
      }
    }
  }
  timing {
    duration = 4
    iterations = "infinite"
    easing = "linear"
  }
}
`;

const CHOMP = `define morph.chomp {
  blend = "cut"
  keyframes {
    (from) {
      mouth {
        state = "open"
      }
    }
    (50%) {
      mouth {
        state = "closed"
      }
    }
    (to) {
      mouth {
        state = "open"
      }
    }
  }
  timing {
    duration = 0.7
    iterations = "infinite"
    easing = "linear"
  }
}
`;

const SOURCE = `${LIDS}
${CHOMP}
define layeredimage.kit {
  assets = {
    ["base"] = image.base_file,
    ["lids.on"] = image.bunny,
  }
}

scene start
  HERO:
    [[show portrait kit]]
    First line.
end
`;

const FILES = [
  { uri: "inmemory:///bunny.svg", type: "image", name: "bunny", ext: "svg", data: talkingPortrait() },
  { uri: "inmemory:///base_file.png", type: "image", name: "base_file", ext: "png", src: "/src/base_file.png" },
];

function leafStates(root: ParentNode): Record<string, boolean[]> {
  const out: Record<string, boolean[]> = {};
  for (const el of Array.from(root.querySelectorAll("[data-morph]"))) {
    (out[el.getAttribute("data-morph")!] ??= []).push(!/display:\s*none/.test(el.getAttribute("style") ?? ""));
  }
  return out;
}

const referenceStates = (artifact: MorphArtifact, offset: Record<string, number>) =>
  leafStates(new DOMParser().parseFromString(renderMorphAt(artifact, offset), "image/svg+xml"));

function inProcessHost(program: () => any): MorphHost {
  return createMorphHost({
    service: new MorphBakeService(),
    channel: () => program().morphs,
    readSource: inlineMorphSource(() => program().context),
  });
}

function recordingCanvases() {
  const canvases = new Map<HTMLCanvasElement, { frames: { src: string; text?: string; alpha: number }[][] }>();
  const factory = (element: HTMLCanvasElement) => {
    const record = { frames: [] as { src: string; text?: string; alpha: number }[][] };
    canvases.set(element, record);
    const context: PictureCanvasContext = {
      globalAlpha: 1,
      imageSmoothingEnabled: true,
      setTransform: () => {},
      clearRect: () => {
        record.frames.push([]);
      },
      drawImage(image) {
        const drawn = image as unknown as { src: string; text?: string };
        record.frames.at(-1)!.push({ src: drawn.src, ...(drawn.text !== undefined ? { text: drawn.text } : {}), alpha: context.globalAlpha });
      },
    };
    return context;
  };
  return { canvases, factory };
}

const textRasterizer = (source: { text: string; src?: string }) =>
  Promise.resolve({ image: { src: source.src ?? "pose", ...(source.src ? {} : { text: source.text }) } as never, release: () => {} });

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 2000; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

describe("an SVG layer keeps its own morphs inside a picture its own morph drives (#2632)", () => {
  async function shown(source = SOURCE, widthOf: (src: string) => number = () => 260, withCanvas = true) {
    const writes: any[] = [];
    const h = createDOMHarness(source, 0, {
      files: FILES,
      afterEachMessage: (message) => {
        const ops = message?.method === "ui/batch" ? message.params.messages : [message];
        for (const op of ops) if (op?.method === "ui/write-image") writes.push(op);
      },
    });
    const host = inProcessHost(() => h.game.program);
    const canvas = recordingCanvases();
    const playback = MorphPlayback.for(h.overlay);
    playback.configure({
      host,
      seed: "test",
      requestFrame: () => 0,
      cancelFrame: () => {},
      pictureCanvas: canvas.factory,
      loadPicture: async (src) => ({ image: { src } as never, width: widthOf(src), height: 140 }),
      rasterizeSvgLayer: (source) => textRasterizer(source as never),
    });
    Object.defineProperty(playback, "placeholders", { configurable: true, get: () => true, set: () => {} });
    await h.ready;
    await h.preview(source.split("\n").findIndex((line) => line.includes("First line.")));
    await flushMicrotasks(10);
    const span = h.overlay.querySelector(".portrait .image > .instance") as HTMLElement;
    const shadow = () => span.querySelector(":scope > span.morph")?.shadowRoot ?? null;
    const layer = () => (span as unknown as { __sdMorph?: MorphLayer }).__sdMorph as unknown as { drawn: boolean; images: any[] } | undefined;
    await until(() => !!shadow()?.querySelector("canvas"), "the SVG layer's drawing");
    if (withCanvas) {
      for (const [name, value] of [["width", "520px"], ["height", "280px"], ["background-size", "100% 100%"], ["background-repeat", "no-repeat"]]) span.style.setProperty(name!, value!);
      playback.requestRelayout();
      await flushMicrotasks(5);
      await until(() => !!layer()?.drawn && (layer()?.images[0]?.inner[0]?.poses?.sets.length ?? 0) > 0, "the SVG layer's poses");
    }
    const write = writes.find((w) => w.params.target === "portrait" && w.params.instructions[0]?.content?.morph);
    const play = write.params.instructions[0].content.morph.plays[0];
    const own = play.picture.files.find((file: any) => file.plays)!.plays[0];
    const handle = await host.resolve(own.ref);
    const lastFrame = () => {
      const canvases = Array.from(shadow()!.querySelectorAll("canvas")) as HTMLCanvasElement[];
      expect(canvases).toHaveLength(1);
      return canvas.canvases.get(canvases[0]!)!.frames.at(-1) ?? [];
    };
    const painted = () => lastFrame().map(({ src }) => src);
    const face = () => lastFrame().filter(({ src }) => src !== "/src/base_file.png");
    const faceAlpha = () => face()[0]?.alpha ?? 0;
    const posed = () => {
      const [drawn, ...more] = face();
      expect(drawn).toBeDefined();
      expect(more).toEqual([]);
      return drawn!.text === undefined ? referenceStates(handle.artifact, {}) : leafStates(new DOMParser().parseFromString(drawn!.text, "image/svg+xml"));
    };
    return { playback, span, shadow, faceAlpha, posed, artifact: handle.artifact, painted, play };
  }

  const chompAt = (seconds: number) => ({ chomp: (seconds % 0.7) / 0.7 });

  test("the SVG layer is drawn on the picture's canvas with its poses while the picture's morph hides, fades and shows it, and a hidden layer draws nothing", async () => {
    const { playback, shadow, faceAlpha, posed, artifact, painted, play } = await shown();
    expect(play.morph).toBe("lids_blink");
    expect(shadow()!.querySelectorAll("[data-morph]")).toHaveLength(0);
    let time = 0;
    const at = (seconds: number) => {
      playback.advance(seconds - time);
      time = seconds;
    };
    at(0.6);
    expect(faceAlpha()).toBe(0);
    expect(painted()).toEqual(["/src/base_file.png"]);
    at(1.6);
    expect(faceAlpha()).toBeCloseTo(0.6, 5);
    expect(posed()).toEqual(referenceStates(artifact, chompAt(1.6)));
    at(2.5);
    expect(faceAlpha()).toBe(1);
    expect(posed()).toEqual(referenceStates(artifact, chompAt(2.5)));
    expect(referenceStates(artifact, chompAt(1.6))).not.toEqual(referenceStates(artifact, chompAt(2.5)));
    expect(painted()[0]).toBe("/src/base_file.png");
  });

  test("the SVG layer's morph keeps its phase across a hide and a show", async () => {
    const { playback, faceAlpha, posed, artifact } = await shown();
    let time = 0;
    const at = (seconds: number) => {
      playback.advance(seconds - time);
      time = seconds;
    };
    at(2.5);
    expect(faceAlpha()).toBe(1);
    at(4.6);
    expect(faceAlpha()).toBe(0);
    at(5.3);
    expect(faceAlpha()).toBeCloseTo(0.3, 5);
    expect(posed()).toEqual(referenceStates(artifact, chompAt(5.3)));
    expect(referenceStates(artifact, chompAt(5.3))).not.toEqual(referenceStates(artifact, chompAt(5.3 - 5)));
  });

  test.each([
    ["an SVG layer in one slot", '["base"] = image.bunny,\n    ["lids.on"] = image.base_file,'],
    ["an SVG used in two slots", '["left"] = image.bunny,\n    ["right"] = image.bunny,\n    ["lids.on"] = image.base_file,'],
  ])("a picture whose morph's files cannot be drawn together shows its rest on its still canvas, with no layer drawn as inline SVG or CSS (%s, #2817)", async (_, slots) => {
    const source = SOURCE.replace('["base"] = image.base_file,\n    ["lids.on"] = image.bunny,', slots);
    const { playback, span, shadow } = await shown(source, (src) => (src.endsWith(".png") ? 130 : 260), false);
    const layer = (span as unknown as { __sdMorph: { images: { broken?: boolean; canvas?: unknown }[]; stills: { canvases?: { box: Element }[] }[] } }).__sdMorph;
    expect(layer.images[0]!.broken).toBe(true);
    expect(layer.images[0]!.canvas).toBeUndefined();
    playback.advance(0.5);
    expect(Array.from(shadow()!.children)).toEqual(layer.stills[0]!.canvases!.map((view) => view.box));
    expect(shadow()!.querySelectorAll("canvas")).toHaveLength(1);
    expect(shadow()!.querySelectorAll("svg, [data-morph], [data-undrawn]")).toHaveLength(0);
    expect(Array.from(shadow()!.children).map((child) => /background-image:\s*([^;]*)/.exec(child.getAttribute("style") ?? "")?.[1]).filter((image) => image && image !== "none")).toEqual([]);
    expect(span.style.backgroundImage.split(",").every((image) => image.trim() === "none")).toBe(true);
  });
});
