import { afterEach, describe, expect, test, vi } from "vitest";
import { createMorphHost, inlineMorphSource } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { MorphPlayback } from "../../src/app/morph/MorphPlayback";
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
});

async function changed() {
  const h = createDOMHarness(SOURCE, 0, { files: FILES });
  unlayOut = layOutPictures(h.overlay.ownerDocument);
  const playback = MorphPlayback.for(h.overlay);
  let frame: ((now: number) => void) | undefined;
  playback.configure({
    host: createMorphHost({
      service: new MorphBakeService(),
      channel: () => h.game.program.morphs,
      readSource: inlineMorphSource(() => h.game.program.context),
    }),
    seed: "test",
    requestFrame: (callback) => {
      frame = callback;
      return 1;
    },
    cancelFrame: () => {
      frame = undefined;
    },
  });
  const poses = drawPosesOnCanvases(playback, { files: FILES });
  await h.ready;
  h.jumpTo("start");
  await h.display(h.nextBeat()!, false);
  await flushMicrotasks(10);
  const span = () => h.overlay.querySelector(".portrait .image > .instance") as (HTMLElement & { __sdMorph?: { drawn: boolean } }) | null;
  const shadow = () => span()?.querySelector(":scope > span.morph")?.shadowRoot ?? null;
  const edge = () =>
    Array.from(poses.shownDoc(shadow()).querySelectorAll("path"))
      .filter((el) => !/display:\s*none/.test(el.closest("[style*='display']")?.getAttribute("style") ?? el.getAttribute("style") ?? ""))
      .map((el) => top(el.getAttribute("d") ?? ""))[0];
  const ready = () => !!span()?.__sdMorph?.drawn && !!poses.shownText(shadow())?.includes("data-morph");
  const tick = (now: number) => {
    const run = frame;
    frame = undefined;
    run?.(now * 1000);
  };
  return { h, playback, edge, ready, tick, running: () => !!frame };
}

describe("a change morph's play starts at the first frame it paints (#3105)", () => {
  test("under the player's clock, the first frame after the change paints the start pose and a later frame the pose between", async () => {
    const { h, playback, edge, ready } = await changed();
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(ready, "the change morph's view");
    const painted: number[] = [];
    for (let i = 0; i < 4; i++) {
      playback.advance(FRAME);
      painted.push(edge()!);
    }
    expect(painted).toEqual([40, 70, 100, 100]);
  });

  test("under the playback's own animation frames, a change whose poses finish drawing between frames starts at the next frame", async () => {
    const { h, edge, ready, tick, running } = await changed();
    let now = 0;
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(() => {
      if (ready()) return true;
      if (running()) tick((now += FRAME));
      return false;
    }, "the change morph's view");
    expect(running()).toBe(true);
    const painted: number[] = [];
    for (let i = 0; i < 4; i++) {
      tick((now += FRAME));
      painted.push(edge()!);
    }
    expect(painted).toEqual([40, 70, 100, 100]);
  });
});
