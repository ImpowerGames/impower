import { afterEach, describe, expect, test, vi } from "vitest";
import { createMorphHost, inlineMorphSource } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { MorphPlayback, type MorphLayer } from "../../src/app/morph/MorphPlayback";
import { drawPosesOnCanvases, layOutPictures } from "./canvasPoses";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const DIALOGUE = "M10,40 C30,40 70,40 90,40 C70,45 30,45 10,40Z";
const ACTION = "M10,100 C30,100 70,100 90,100 C70,105 30,105 10,100Z";

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 120" width="100" height="120">
<g data-name="rim.dialogue default"><path data-name="edge" d="${DIALOGUE}" fill="#e5bd2f"/></g>
<g data-name="rim.action"><path data-name="edge" d="${ACTION}" fill="#111111"/></g>
</svg>`;

const FILES = [{ uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX }];

const SOURCE = `define morph.box_rim_in {
  method = "match"
  keyframes {
    (from) { rim { state = "dialogue" } }
    (to) { rim { state = "action" } }
  }
  timing {
    trigger = "change"
    duration = 0.04
    easing = "linear"
    frame_rate = 120
  }
}

scene start
  [[show portrait ui_box:rim.dialogue]]
  Talk.
  [[show portrait ui_box:rim.action]]
  Act.
end
`;

const top = (d: string) => (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)[1]!;

let unlayOut: (() => void) | undefined;

afterEach(() => {
  unlayOut?.();
  unlayOut = undefined;
  vi.restoreAllMocks();
});

async function setup(options: { budget?: number; stageElapsed?: number } = {}) {
  const h = createDOMHarness(SOURCE, 0, { files: FILES });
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
  if (options.budget !== undefined) {
    Object.defineProperty(playback, "frameBudget", { configurable: true, value: () => options.budget! });
  }
  const span = () => h.overlay.querySelector(".portrait .image > .instance") as (HTMLElement & { __sdMorph?: MorphLayer }) | null;
  const shadow = () => span()?.querySelector(":scope > span.morph")?.shadowRoot ?? null;
  const visibleEdge = () =>
    Array.from(poses.shownDoc(shadow()).querySelectorAll("path"))
      .filter((el) => !/display:\s*none/.test(el.closest("[style*='display']")?.getAttribute("style") ?? el.getAttribute("style") ?? ""))
      .map((el) => top(el.getAttribute("d") ?? ""))[0];

  await h.ready;
  h.jumpTo("start");
  await h.display(h.nextBeat()!, false);
  await flushMicrotasks(20);
  await vi.waitFor(() => expect(visibleEdge()).toBe(40), { timeout: 4000 });
  playback.attachClock(h);

  const first = span()!;
  let heldLayer: MorphLayer | undefined;
  if (options.stageElapsed !== undefined) {
    const mount = playback.mount.bind(playback);
    vi.spyOn(playback, "mount").mockImplementation((el, content, background, kind, base, group, pictures, held, ahead) => {
      const layer = mount(el, content, background, kind, base, group, pictures, true, ahead);
      if (kind === "background" && content.plays.some((play) => play.timing.trigger === "change")) {
        heldLayer = layer;
      }
      return layer;
    });
  }

  return {
    h,
    playback,
    first,
    span,
    visibleEdge,
    heldLayer: () => heldLayer,
  };
}

describe("a change morph shows the right box style on its first frame (#3713)", () => {
  test("a budgeted-out change morph snaps directly to the target box style without flashing the previous style for a frame", async () => {
    const { h, first, span, visibleEdge } = await setup({ budget: 0 });
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(20);
    await vi.waitFor(() => expect(span()).not.toBe(first), { timeout: 4000 });
    await vi.waitFor(() => expect(span()?.__sdMorph?.drawn).toBe(true), { timeout: 4000 });
    expect(visibleEdge()).toBe(100);
  });

  test("a staged budgeted-out change morph renders the target box style immediately upon release before any frame tick", async () => {
    const { h, playback, first, span, visibleEdge, heldLayer } = await setup({ budget: 0, stageElapsed: 0 });
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(20);
    await vi.waitFor(() => expect(span()).not.toBe(first), { timeout: 4000 });
    await vi.waitFor(() => expect(heldLayer()?.drawn).toBe(true), { timeout: 4000 });
    heldLayer()!.release();
    heldLayer()!.refit();
    expect(visibleEdge()).toBe(100);
    playback.advance(1 / 60);
    expect(visibleEdge()).toBe(100);
  });

  test("a staged change morph whose clock advanced past duration while held renders its start pose immediately upon release", async () => {
    const { h, playback, first, span, visibleEdge, heldLayer } = await setup({ stageElapsed: 0.1 });
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(20);
    await vi.waitFor(() => expect(span()).not.toBe(first), { timeout: 4000 });
    await vi.waitFor(() => expect(heldLayer()?.drawn).toBe(true), { timeout: 4000 });
    playback.advance(0.1);
    heldLayer()!.release();
    expect(visibleEdge()).toBe(40);
    playback.advance(1 / 60);
    expect(visibleEdge()).toBe(40);
    playback.advance(0.02);
    expect(visibleEdge()).toBeGreaterThan(40);
    expect(visibleEdge()).toBeLessThan(100);
  });
});
