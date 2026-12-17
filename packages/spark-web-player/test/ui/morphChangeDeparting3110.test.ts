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

async function changed(source = SOURCE, files = FILES, options: { refuseStart?: boolean } = {}) {
  const h = createDOMHarness(source, 0, { files });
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
    if (options.refuseStart && !args[6] && stack.includes("acquireDeparture")) return Promise.resolve(undefined);
    if (!args[6] || !holding || !stack.includes("drawPoses")) return raster(...args);
    held++;
    return new Promise((resolve) => release.push(() => resolve(raster(...args))));
  });
  const shadow = () => span()?.querySelector(":scope > span.morph")?.shadowRoot ?? null;
  const shown = () => poses.shownTexts(shadow());
  const edge = () =>
    Array.from(poses.shownDoc(shadow()).querySelectorAll("path"))
      .filter((el) => !/display:\s*none/.test(el.closest("[style*='display']")?.getAttribute("style") ?? el.getAttribute("style") ?? ""))
      .map((el) => top(el.getAttribute("d") ?? ""))[0];
  const posed = () => !!poses.shownText(shadow())?.includes("data-morph");
  return {
    h,
    playback,
    edge,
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
