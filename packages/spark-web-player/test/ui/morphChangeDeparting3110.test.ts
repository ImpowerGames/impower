import { afterEach, describe, expect, test, vi } from "vitest";
import { createMorphHost, inlineMorphSource } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { MorphPlayback, type MorphLayer } from "../../src/app/morph/MorphPlayback";
import { drawPosesOnCanvases, layOutPictures } from "./canvasPoses";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const FLAT = "M10,40 C30,40 70,40 90,40 C70,45 30,45 10,40Z";
const BENT = "M10,100 C30,100 70,100 90,100 C70,105 30,105 10,100Z";

const box = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 120" width="100" height="120">
<g data-name="rim.dialogue default"><path data-name="edge" d="${FLAT}" fill="#a33"/></g>
<g data-name="rim.action"><path data-name="edge" d="${BENT}" fill="#a33"/></g>
</svg>`;

const FILES = [{ uri: "inmemory:///box.svg", type: "image", name: "box", ext: "svg", data: box }];

const SOURCE = `define morph.rim_bend {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.04
    easing = "linear"
  }
}

scene start
  [[show portrait box:rim.dialogue]]
  Talk.
  [[show portrait box:rim.action]]
  Act.
end
`;

const FRAME = 1 / 60;

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 2000; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const top = (d: string) => (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)[1]!;

let unlayOut: (() => void) | undefined;

afterEach(() => {
  unlayOut?.();
  unlayOut = undefined;
  vi.restoreAllMocks();
});

const THREE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 120" width="100" height="120">
<g data-name="rim.low default"><path data-name="edge" d="M10,25 C30,25 70,25 90,25 C70,30 30,30 10,25Z" fill="#a33"/></g>
<g data-name="rim.mid"><path data-name="edge" d="M10,65 C30,65 70,65 90,65 C70,70 30,70 10,65Z" fill="#a33"/></g>
<g data-name="rim.high"><path data-name="edge" d="M10,95 C30,95 70,95 90,95 C70,100 30,100 10,95Z" fill="#a33"/></g>
</svg>`;

const THREE_FILES = [{ uri: "inmemory:///box.svg", type: "image", name: "box", ext: "svg", data: THREE }];

const THREE_SOURCE = SOURCE.replace(
  "  [[show portrait box:rim.dialogue]]\n  Talk.\n  [[show portrait box:rim.action]]\n  Act.",
  "  [[show portrait box:rim.low]]\n  Low.\n  [[show portrait box:rim.mid]]\n  Mid.\n  [[show portrait box:rim.high]]\n  High.",
);

const GLOW = box.replace(
  "</svg>",
  `<g data-name="glow.dim default"><circle data-name="lamp" cx="15" cy="15" r="3" fill="#999"/></g>
<g data-name="glow.bright"><circle data-name="lamp" cx="15" cy="15" r="6" fill="#fe0"/></g>
</svg>`,
);

const GLOW_FILES = [{ uri: "inmemory:///box.svg", type: "image", name: "box", ext: "svg", data: GLOW }];

const GLOW_SOURCE = `define morph.glow_grow {
  method = "match"
  timing {
    trigger = "appear"
    duration = 0.1
  }
  keyframes {
    (0%) {
      glow {
        state = "dim"
      }
    }
    (100%) {
      glow {
        state = "bright"
      }
    }
  }
}

${SOURCE}`;

const BACK_SOURCE =SOURCE.replace("  Act.", "  Act.\n  [[show portrait box:rim.dialogue]]\n  Talk again.");

const layer = (name: string, y: number) => ({
  uri: `inmemory:///${name}.svg`,
  type: "image",
  name,
  ext: "svg",
  data: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 120" width="100" height="120"><path d="M10,${y} L90,${y} L90,${y + 5} L10,${y + 5}Z" fill="#a33"/></svg>`,
});

const KIT_FILES = [layer("backing", 12), layer("low", 20), layer("high", 80)];

const RASTER_KIT_FILES = KIT_FILES.map((entry) => ({ ...entry, uri: entry.uri.replace(".svg", ".png"), ext: "png" }));

const KIT_SOURCE = `define layeredimage.box {
  assets = {
    ["base"] = image.backing,
    ["rim.dialogue"] = image.low,
    ["rim.action"] = image.high,
  }
}

${BACK_SOURCE}`;

async function changed(source = SOURCE, files = FILES, options: { refuseStart?: boolean | string; decoding?: boolean } = {}) {
  const h = createDOMHarness(source, 0, { files: files.map((entry) => (entry.ext === "png" ? { ...entry, data: undefined } : entry)) });
  unlayOut = layOutPictures(h.overlay.ownerDocument);
  const playback = MorphPlayback.for(h.overlay);
  playback.configure({
    host: createMorphHost({
      service: new MorphBakeService(),
      channel: () => h.game.program.morphs,
      readSource: inlineMorphSource(() => h.game.program.context),
    }),
    seed: "test",
    requestFrame: () => 1,
    cancelFrame: () => {},
  });
  const poses = drawPosesOnCanvases(playback, { files });
  await h.ready;
  h.jumpTo("start");
  await h.display(h.nextBeat()!, false);
  await flushMicrotasks(10);
  const span = () => h.overlay.querySelector(".portrait .image > .instance") as (HTMLElement & { __sdMorph?: MorphLayer }) | null;
  let first = span();
  const raster = playback.raster.bind(playback);
  let held = 0;
  let holding = true;
  const release: (() => void)[] = [];
  vi.spyOn(playback, "raster").mockImplementation((...args) => {
    const stack = new Error().stack ?? "";
    const refused = options.refuseStart === true || (!!options.refuseStart && !!args[0].text?.includes(options.refuseStart));
    if (refused && !args[6] && stack.includes("acquireDeparture")) return Promise.resolve(undefined);
    const waits = options.decoding ? stack.includes("decodePicture") : !!args[6] && stack.includes("drawPoses");
    if (!waits || !holding) return raster(...args);
    held++;
    return new Promise((resolve) => release.push(() => resolve(raster(...args))));
  });
  const picture = playback.picture.bind(playback);
  vi.spyOn(playback, "picture").mockImplementation((src) => {
    if (!options.decoding || !holding || !src.includes(".png") || !new Error().stack?.includes("decodePicture")) return picture(src);
    held++;
    return new Promise((resolve) => release.push(() => resolve(picture(src))));
  });
  const shadow = () => span()?.querySelector(":scope > span.morph")?.shadowRoot ?? null;
  const shown = () => poses.shownTexts(shadow());
  const edge = () =>
    Array.from(poses.shownDoc(shadow()).querySelectorAll("path"))
      .filter((el) => !/display:\s*none/.test(el.closest("[style*='display']")?.getAttribute("style") ?? el.getAttribute("style") ?? ""))
      .map((el) => top(el.getAttribute("d") ?? ""))[0];
  const edgesOf = (texts: string[]) => texts.map((text) => top(new DOMParser().parseFromString(text, "image/svg+xml").querySelector("path")!.getAttribute("d")!));
  const edges = () => edgesOf(shown());
  const edgesIn = (el: HTMLElement) => edgesOf(poses.shownTexts(el.querySelector(":scope > span.morph")?.shadowRoot));
  const posed = () => !!poses.shownText(shadow())?.includes("data-morph");
  return {
    h,
    playback,
    edge,
    edges,
    edgesIn,
    shown,
    posed,
    changedSpan: () => span() !== first && !!shadow(),
    held: () => held,
    release: () => release.splice(0).forEach((go) => go()),
    hold: (on: boolean) => {
      holding = on;
    },
    rebase: () => {
      first = span();
      held = 0;
    },
    layer: () => span()?.__sdMorph,
  };
}

const samples = (step: () => void, read: () => number | undefined, count = 4) => {
  const painted: (number | undefined)[] = [];
  for (let i = 0; i < count; i++) {
    step();
    painted.push(read());
  }
  return painted;
};

describe("a change morph's arriving layer shows the departing drawing until its first pose is drawn (#3110)", () => {
  test("while every pose raster of the change is pending, the arriving layer shows the departing drawing on every frame", async () => {
    const { h, playback, edge, shown, posed, changedSpan, held } = await changed();
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(() => changedSpan() && held() > 0 && shown().length > 0, "the change's arriving layer");
    await flushMicrotasks(10);
    expect(posed()).toBe(false);
    expect([edge(), ...samples(() => playback.advance(FRAME), edge, 3)]).toEqual([40, 40, 40, 40]);
  });

  test("a reverse change, which starts from the arriving drawing, shows the arriving drawing while its pose rasters are pending", async () => {
    const { h, playback, edge, shown, posed, changedSpan, held } = await changed(SOURCE.replace('    easing = "linear"', '    easing = "linear"\n    direction = "reverse"'));
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(() => changedSpan() && held() > 0 && shown().length > 0, "the change's arriving layer");
    await flushMicrotasks(10);
    expect(posed()).toBe(false);
    expect([edge(), ...samples(() => playback.advance(FRAME), edge, 3)]).toEqual([100, 100, 100, 100]);
  });

  test("when the start drawing cannot be rasterized, the arriving layer shows the arriving drawing rather than nothing", async () => {
    const { h, playback, edge, posed, changedSpan, held } = await changed(SOURCE, FILES, { refuseStart: true });
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(() => changedSpan() && held() > 0, "the change's arriving layer");
    await new Promise((resolve) => setTimeout(resolve, 200));
    await flushMicrotasks(10);
    expect(posed()).toBe(false);
    expect([edge(), ...samples(() => playback.advance(FRAME), edge, 3)]).toEqual([100, 100, 100, 100]);
  });

  test("with animation off, the arriving layer shows the arriving drawing while the change's pose rasters are pending", async () => {
    const { h, playback, edge, shown, changedSpan } = await changed();
    playback.attachClock(h);
    playback.setEnabled(false);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(() => changedSpan() && shown().length > 0, "the change's arriving layer");
    await flushMicrotasks(10);
    expect([edge(), ...samples(() => playback.advance(FRAME), edge, 3)]).toEqual([100, 100, 100, 100]);
  });

  test("a change shown while the previous change still waits for its poses starts from the drawing its own pair starts from", async () => {
    const { h, playback, edge, shown, changedSpan, held, rebase } = await changed(THREE_SOURCE, THREE_FILES);
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(() => changedSpan() && held() > 0 && shown().length > 0, "the second beat's arriving layer");
    await flushMicrotasks(10);
    expect(edge()).toBe(25);
    rebase();
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(() => changedSpan() && held() > 0 && shown().length > 0, "the third beat's arriving layer");
    await flushMicrotasks(10);
    expect([edge(), ...samples(() => playback.advance(FRAME), edge, 3)]).toEqual([65, 65, 65, 65]);
  });

  test("a change on a picture that also plays a morph of another trigger shows the departing drawing while its poses are pending", async () => {
    const { h, playback, edge, shown, posed, changedSpan, held } = await changed(GLOW_SOURCE, GLOW_FILES);
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(() => changedSpan() && held() > 0 && shown().length > 0, "the change's arriving layer");
    await flushMicrotasks(10);
    expect(posed()).toBe(false);
    expect([edge(), ...samples(() => playback.advance(FRAME), edge, 3)]).toEqual([40, 40, 40, 40]);
  });

  test("the departing drawing still shows when the departing picture's bitmap has left the shared picture cache", async () => {
    const { h, playback, edge, shown, posed, changedSpan, held } = await changed();
    playback.attachClock(h);
    const cache = playback as unknown as { pictures: Map<string, unknown>; loadedPictures: Map<string, unknown> };
    cache.pictures.clear();
    cache.loadedPictures.clear();
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(() => changedSpan() && held() > 0 && shown().length > 0, "the change's arriving layer");
    await flushMicrotasks(10);
    expect(posed()).toBe(false);
    expect([edge(), ...samples(() => playback.advance(FRAME), edge, 3)]).toEqual([40, 40, 40, 40]);
  });

  test("a change that turns back from a pose on screen keeps showing that pose until its own poses are drawn", async () => {
    const { h, playback, edge, shown, posed, changedSpan, held, hold, rebase, layer } = await changed(BACK_SOURCE);
    playback.attachClock(h);
    hold(false);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(() => changedSpan() && posed() && !!layer()?.drawn, "the first change's poses");
    expect(samples(() => playback.advance(FRAME), edge, 2)).toEqual([40, 70]);
    hold(true);
    rebase();
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(() => changedSpan() && held() > 0 && shown().length > 0, "the turning change's arriving layer");
    await flushMicrotasks(10);
    expect([edge(), ...samples(() => playback.advance(FRAME), edge, 3)]).toEqual([70, 70, 70, 70]);
  });

  test("when one start file of a picture that loses a file cannot be drawn, the arriving layer shows only the arriving drawing (#3119)", async () => {
    const source = KIT_SOURCE.replace('    ["rim.action"]', '    ["shade rim.dialogue"] = image.shade,\n    ["rim.action"]');
    const p = await changed(source, [...KIT_FILES, layer("shade", 50)], { refuseStart: "M10,50", decoding: true });
    p.playback.attachClock(p.h);
    expect(p.edges()).toEqual([12, 20, 50]);
    await p.h.display(p.h.nextBeat()!, false);
    await flushMicrotasks(10);
    await vi.waitFor(() => expect({ waiting: p.changedSpan() && p.held() > 0, shown: p.edges() }).toEqual({ waiting: true, shown: [12, 80] }), { timeout: 20_000 });
    expect([0, 1, 2].map(() => (p.playback.advance(FRAME), p.edges()))).toEqual(Array.from({ length: 3 }, () => [12, 80]));
  });

  const midChange = async () => {
    const p = await changed(KIT_SOURCE, KIT_FILES, { decoding: true });
    p.playback.attachClock(p.h);
    p.hold(false);
    await p.h.display(p.h.nextBeat()!, false);
    await until(() => p.changedSpan() && !!p.layer()?.live && !!p.layer()?.drawn, "the first change's canvas");
    return p;
  };

  const preparedTurn = async (options: { blend?: string; unpainted?: boolean } = {}) => {
    const recorded = await midChange();
    recorded.playback.advance(FRAME);
    const mounted = vi.spyOn(recorded.playback, "mount");
    await recorded.h.display(recorded.h.nextBeat()!, false);
    await flushMicrotasks(10);
    const turning = mounted.mock.calls.find(([, , , kind, , , pictures]) => kind === "background" && !!pictures?.length)!;
    expect(turning).toBeDefined();
    const [, content, background, kind, base, , pictures] = turning;
    unlayOut?.();
    vi.restoreAllMocks();

    const p = await midChange();
    expect(p.edges()).toEqual([12, 20]);
    p.hold(true);
    const image = p.h.overlay.ownerDocument.createElement("div");
    image.className = "image";
    const target = image.appendChild(p.h.overlay.ownerDocument.createElement("span"));
    target.className = "instance";
    if (options.blend) target.style.setProperty("background-blend-mode", options.blend);
    p.h.overlay.appendChild(image);
    if (options.unpainted) {
      p.playback.advance(FRAME);
      p.playback.advance(FRAME);
      (p.layer() as unknown as { images: { canvas: { painted?: string } }[] }).images[0]!.canvas.painted = undefined;
    }
    const prepared = p.playback.mount(target, content, background, kind, base, undefined, pictures, true);
    await vi.waitFor(() => expect(p.edgesIn(target)).toEqual([12, 20]), { timeout: 20_000 });
    p.playback.advance(FRAME);
    if (!options.unpainted) p.playback.advance(FRAME);
    expect({ departing: p.edges(), prepared: p.edgesIn(target) }).toEqual({ departing: [12, 20, 80], prepared: [12, 20] });
    return { p, target, prepared };
  };

  test("a turning change prepared ahead shows the frame on screen when it is let go, not the one from when it was prepared (#3119)", async () => {
    const { p, target, prepared } = await preparedTurn();
    prepared.release();
    expect({ released: p.edgesIn(target), live: prepared.live }).toEqual({ released: [12, 20, 80], live: false });
  });

  test("a turning change prepared while the departing canvas is cleared shows only the frame on screen when it is let go, on every canvas its blend modes split it into (#3119)", async () => {
    const { p, target, prepared } = await preparedTurn({ blend: "multiply, normal", unpainted: true });
    expect(target.querySelector(":scope > span.morph")!.shadowRoot!.querySelectorAll("canvas")).toHaveLength(2);
    prepared.release();
    expect({ released: p.edgesIn(target), live: prepared.live }).toEqual({ released: [12, 20, 80], live: false });
  });

  const setOpacity = (p: Awaited<ReturnType<typeof changed>>, opacity: string) => {
    p.h.overlay.querySelector<HTMLElement>(".portrait")!.style.opacity = opacity;
    p.playback.requestRelayout();
    return flushMicrotasks(4);
  };

  const turnedBack = async (source = KIT_SOURCE, files = KIT_FILES, unseen = false) => {
    const p = await changed(source, files, { decoding: true });
    p.playback.attachClock(p.h);
    p.hold(false);
    await p.h.display(p.h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(() => p.changedSpan() && !!p.layer()?.live && !!p.layer()?.drawn, "the first change's canvas");
    p.playback.advance(FRAME);
    if (unseen) await setOpacity(p, "0");
    p.playback.advance(FRAME);
    expect(p.edges()).toEqual(unseen ? [12, 20] : [12, 20, 80]);
    p.hold(true);
    p.rebase();
    await p.h.display(p.h.nextBeat()!, false);
    await flushMicrotasks(10);
    await vi.waitFor(() => expect({ waiting: p.changedSpan() && p.held() > 0, painted: p.shown().length > 0 }).toEqual({ waiting: true, painted: true }), { timeout: 20_000 });
    await flushMicrotasks(10);
    return p;
  };

  test.each([
    { kind: "vector", files: KIT_FILES },
    { kind: "raster", files: RASTER_KIT_FILES },
  ])("a layered picture of $kind files that turns back keeps the frame on screen until its own canvas is painted (#3119)", async ({ files }) => {
    const p = await turnedBack(KIT_SOURCE, files);
    expect([p.edges(), ...[0, 1, 2].map(() => (p.playback.advance(FRAME), p.edges()))]).toEqual(Array.from({ length: 4 }, () => [12, 20, 80]));
    p.hold(false);
    p.release();
    await until(() => !!p.layer()?.live && !!p.layer()?.drawn, "the turning change's canvas");
    expect(p.edges()).toEqual([12, 20, 80]);
    for (let i = 0; i < 6; i++) p.playback.advance(FRAME);
    expect(p.edges()).toEqual([12, 20]);
  });

  test("a layered picture that turns back while it cannot be seen starts from the pose its change had reached (#5184)", async () => {
    const p = await turnedBack(KIT_SOURCE, KIT_FILES, true);
    await setOpacity(p, "1");
    expect(p.edges()).toEqual([12, 20, 80]);
  });

  test("a layered picture that turns back again while still waiting keeps the frame on screen (#3119)", async () => {
    const p = await turnedBack(KIT_SOURCE.replace("  Talk again.", "  Talk again.\n  [[show portrait box:rim.action]]\n  Act again."));
    p.rebase();
    await p.h.display(p.h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(() => p.changedSpan() && p.held() > 0 && p.shown().length > 0, "the second turning change's arriving layer");
    await flushMicrotasks(10);
    expect(p.edges()).toEqual([12, 20, 80]);
  });

  test("once the change's poses are drawn, it plays from the departing drawing to the arriving one", async () => {
    const { h, playback, edge, shown, changedSpan, held, release, posed } = await changed();
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(() => changedSpan() && held() > 0 && shown().length > 0, "the change's arriving layer");
    expect(edge()).toBe(40);
    await until(() => {
      release();
      return posed() && !!(h.overlay.querySelector(".portrait .image > .instance") as (HTMLElement & { __sdMorph?: MorphLayer }) | null)?.__sdMorph?.drawn;
    }, "the change's poses");
    expect(samples(() => playback.advance(FRAME), edge)).toEqual([40, 70, 100, 100]);
  });
});
