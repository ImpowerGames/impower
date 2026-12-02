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

const SOURCE = `morph rim_bend {
  method = match
  timing {
    trigger = change
    duration = 0.04
    easing = linear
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

async function changed(source = SOURCE) {
  const h = createDOMHarness(source, 0, { files: FILES });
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
  const poses = drawPosesOnCanvases(playback, { files: FILES });
  await h.ready;
  h.jumpTo("start");
  await h.display(h.nextBeat()!, false);
  await flushMicrotasks(10);
  const span = () => h.overlay.querySelector(".portrait .image > .instance") as (HTMLElement & { __sdMorph?: MorphLayer }) | null;
  const first = span();
  const raster = playback.raster.bind(playback);
  let held = 0;
  const release: (() => void)[] = [];
  vi.spyOn(playback, "raster").mockImplementation((...args) => {
    if (!args[6]) return raster(...args);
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
  return { h, playback, edge, shown, posed, changedSpan: () => span() !== first && !!shadow(), held: () => held, release: () => release.splice(0).forEach((go) => go()) };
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
    const { h, playback, edge, shown, posed, changedSpan, held } = await changed(SOURCE.replace("    easing = linear", "    easing = linear\n    direction = reverse"));
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(() => changedSpan() && held() > 0 && shown().length > 0, "the change's arriving layer");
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
