import { afterEach, describe, expect, test, vi } from "vitest";
import { createMorphHost, inlineMorphSource } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { MorphPlayback, type MorphLayer, type PictureBitmap } from "../../src/app/morph/MorphPlayback";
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
const SLOW = "inmemory:///slow.svg";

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

async function changed(options: { slowSibling?: boolean; gatePoses?: boolean } = {}) {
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
  if (options.slowSibling) {
    const picture = playback.picture.bind(playback);
    const pending = new Promise<PictureBitmap | undefined>(() => {});
    vi.spyOn(playback, "picture").mockImplementation((src) => (src === SLOW ? pending : picture(src)));
    const mount = playback.mount.bind(playback);
    vi.spyOn(playback, "mount").mockImplementation((span, content, background, kind, base, group, pictures, held, ahead) => {
      if (kind !== "background" || !content.plays.some((play) => play.timing.trigger === "change")) {
        return mount(span, content, background, kind, base, group, pictures, held, ahead);
      }
      return mount(span, content, `url("${SLOW}"), ${background}`, kind, base, group, [
        ...(pictures ?? []),
        { vector: true, layer: 1, span: 1, files: [{ src: SLOW, name: "slow.svg" }] },
      ], held, ahead);
    });
  }
  let unblock = () => {};
  let rasters = 0;
  if (options.gatePoses) {
    const gate = new Promise<void>((resolve) => (unblock = resolve));
    const raster = playback.raster.bind(playback);
    vi.spyOn(playback, "raster").mockImplementation(async (...args) => {
      if (args[6] && ++rasters > 1) await gate;
      return raster(...args);
    });
  }
  const poses = drawPosesOnCanvases(playback, { files: FILES });
  await h.ready;
  h.jumpTo("start");
  await h.display(h.nextBeat()!, false);
  await flushMicrotasks(10);
  const span = () => h.overlay.querySelector(".portrait .image > .instance") as (HTMLElement & { __sdMorph?: MorphLayer }) | null;
  const first = span();
  const shadow = () => span()?.querySelector(":scope > span.morph")?.shadowRoot ?? null;
  const edge = () =>
    Array.from(poses.shownDoc(shadow()).querySelectorAll("path"))
      .filter((el) => !/display:\s*none/.test(el.closest("[style*='display']")?.getAttribute("style") ?? el.getAttribute("style") ?? ""))
      .map((el) => top(el.getAttribute("d") ?? ""))[0];
  const posed = () => span() !== first && !!poses.shownText(shadow())?.includes("data-morph");
  const ready = () => posed() && !!span()?.__sdMorph?.drawn;
  const tick = (now: number) => {
    const run = frame;
    frame = undefined;
    run?.(now * 1000);
  };
  const portrait = () => h.overlay.querySelector(".portrait") as HTMLElement;
  return { h, playback, edge, posed, ready, tick, running: () => !!frame, layer: () => span()?.__sdMorph, portrait, unblock, rasters: () => rasters };
}

const samples = (step: () => void, read: () => number | undefined, count = 4) => {
  const painted: (number | undefined)[] = [];
  for (let i = 0; i < count; i++) {
    step();
    painted.push(read());
  }
  return painted;
};

describe("a change morph's play starts at the first frame it paints (#3105)", () => {
  test("under the player's clock, the first frame after the change paints the start pose and a later frame the pose between", async () => {
    const { h, playback, edge, ready } = await changed();
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(ready, "the change morph's view");
    expect(samples(() => playback.advance(FRAME), edge)).toEqual([40, 70, 100, 100]);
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
    expect(samples(() => tick((now += FRAME)), edge)).toEqual([40, 70, 100, 100]);
  });

  test("under the playback's own animation frames, a change ready before the loop's first frame starts on that frame", async () => {
    const { h, edge, ready, tick, running } = await changed();
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(ready, "the change morph's view");
    expect(running()).toBe(true);
    let now = 0;
    expect(samples(() => tick((now += FRAME)), edge)).toEqual([40, 70, 100, 100]);
  });

  test("a change whose own poses are shown keeps playing while another picture on its layer is still loading", async () => {
    const { h, playback, edge, posed, layer } = await changed({ slowSibling: true });
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(posed, "the change morph's view");
    expect(layer()?.drawn).toBe(false);
    expect(samples(() => playback.advance(FRAME), edge)).toEqual([40, 70, 100, 100]);
  });

  test("a finished change stays on its last pose when a new session starts, as when the player plays the game again (#3800)", async () => {
    const { h, playback, edge, ready } = await changed();
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(ready, "the change morph's view");
    expect(samples(() => playback.advance(FRAME), edge)).toEqual([40, 70, 100, 100]);
    playback.setSession("play again");
    expect(edge()).toBe(100);
    expect(samples(() => playback.advance(FRAME), edge)).toEqual([100, 100, 100, 100]);
  });

  test("a change drawn while the player holds a line's motions stands at its first step and goes on in the frame that lets them go (#3800, I-4950)", async () => {
    const { h, playback, edge, ready } = await changed();
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(ready, "the change morph's view");
    playback.gate();
    expect(samples(() => playback.advance(FRAME), edge)).toEqual([70, 70, 70, 70]);
    playback.open(true);
    expect(edge()).toBe(70);
    expect(samples(() => playback.advance(FRAME), edge)).toEqual([100, 100, 100, 100]);
  });

  test("a change let go in a frame while the game is paused goes on from its first step after the pause (I-4950)", async () => {
    const { h, playback, edge, ready } = await changed();
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(ready, "the change morph's view");
    playback.setPaused(true);
    playback.gate();
    playback.pose();
    playback.open(true);
    expect(edge()).toBe(70);
    playback.setPaused(false);
    expect(samples(() => playback.advance(FRAME), edge)).toEqual([70, 100, 100, 100]);
  });

  test("a change let go outside a frame starts at the time the words were told, whether its next frame is late or early (I-4732)", async () => {
    for (const [first, poses] of [
      [FRAME, [70, 100, 100, 100]],
      [-FRAME, [70, 70, 70, 100]],
    ] as const) {
      const { h, playback, edge, ready } = await changed();
      playback.attachClock(h);
      await h.display(h.nextBeat()!, false);
      await flushMicrotasks(10);
      await until(ready, "the change morph's view");
      playback.gate();
      playback.advance(FRAME);
      let late = first - FRAME;
      playback.open(false, () => late);
      expect(
        samples(() => {
          late += FRAME;
          playback.advance(FRAME);
        }, edge),
      ).toEqual(poses);
    }
  });

  test("a change drawn behind a hidden beat starts at the first frame after the beat is shown", async () => {
    const { h, playback, edge, ready, portrait } = await changed();
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(ready, "the change morph's view");
    portrait().style.setProperty("visibility", "hidden", "important");
    expect(samples(() => playback.advance(FRAME), edge, 6)).toEqual([40, 40, 40, 40, 40, 40]);
    portrait().style.removeProperty("visibility");
    expect(samples(() => playback.advance(FRAME), edge)).toEqual([40, 70, 100, 100]);
  });

  test("a change drawn while its picture is not displayed starts at the first frame after it is displayed", async () => {
    const { h, playback, edge, ready, portrait } = await changed();
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(ready, "the change morph's view");
    portrait().style.setProperty("display", "none", "important");
    samples(() => playback.advance(FRAME), edge, 6);
    portrait().style.removeProperty("display");
    expect(samples(() => playback.advance(FRAME), edge)).toEqual([40, 70, 100, 100]);
  });

  test("a drawn change sits under no fully transparent ancestor once its beat is displayed", async () => {
    const { h, ready } = await changed();
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(ready, "the change morph's view");
    const view = h.overlay.ownerDocument.defaultView!;
    const transparent: string[] = [];
    for (let el: Element | null = h.overlay.querySelector(".portrait .image > .instance"); el; el = el.parentElement) {
      if (view.getComputedStyle(el).opacity === "0") transparent.push(`${el.tagName}.${el.className}`);
    }
    expect(transparent).toEqual([]);
  });

  test("a change drawn under a fully transparent ancestor starts at the first frame after it is visible", async () => {
    const { h, playback, edge, ready, portrait } = await changed();
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(ready, "the change morph's view");
    portrait().style.setProperty("opacity", "0", "important");
    expect(samples(() => playback.advance(FRAME), edge, 6)).toEqual([40, 40, 40, 40, 40, 40]);
    portrait().style.removeProperty("opacity");
    expect(samples(() => playback.advance(FRAME), edge)).toEqual([40, 70, 100, 100]);
  });

  const fadeOf = (over: { currentTime: number; startTime: number | null; delay?: number; endTime?: number; playbackRate?: number }) => {
    const { delay = 0, endTime = 300, ...timing } = over;
    return {
      playState: "running",
      pending: timing.startTime === null,
      playbackRate: 1,
      timeline: { currentTime: 5000 },
      effect: {
        getTiming: () => ({ delay }),
        getComputedTiming: () => ({ endTime }),
        getKeyframes: () => [
          { opacity: "0", computedOffset: 0 },
          { opacity: "1", computedOffset: 1 },
        ],
      },
      ...timing,
    };
  };

  const changedUnder = async (fade: ReturnType<typeof fadeOf>) => {
    const { h, playback, edge, ready, portrait } = await changed();
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(ready, "the change morph's view");
    portrait().style.setProperty("opacity", "0", "important");
    Object.assign(portrait(), { getAnimations: () => [fade] });
    return () => samples(() => playback.advance(FRAME), edge);
  };

  test("a change starts with the fade that has just begun around it, which takes the same start (I-4927)", async () => {
    const fade = fadeOf({ currentTime: 0, startTime: null });
    const play = await changedUnder(fade);
    expect(play()).toEqual([40, 70, 100, 100]);
    expect(fade.startTime).toBe(5000);
  });

  test("a change starts with a fade whose clock reads a rounding error below its start, and leaves that start alone (I-4927)", async () => {
    const fade = fadeOf({ currentTime: -1.8e-12, startTime: 4990 });
    const play = await changedUnder(fade);
    expect(play()).toEqual([40, 70, 100, 100]);
    expect(fade.startTime).toBe(4990);
  });

  test.each([
    ["that still waits out its delay", { currentTime: 20, startTime: 4980, delay: 200, endTime: 500 }],
    ["that is yet to start its delay", { currentTime: 0, startTime: null, delay: 200, endTime: 500 }],
    ["that never ends", { currentTime: 0, startTime: null, endTime: Infinity }],
    ["that stands still", { currentTime: 0, startTime: null, playbackRate: 0 }],
  ])("a change under an invisible element with a fade %s waits, and leaves the fade's start alone (I-4927)", async (_, timing) => {
    const fade = fadeOf(timing);
    const play = await changedUnder(fade);
    expect(play()).toEqual([40, 40, 40, 40]);
    expect(fade.startTime).toBe(timing.startTime);
  });

  test("a change gives its start to what arrives with it, and to nothing beside that (I-4927)", async () => {
    const { h, playback, edge, ready, portrait } = await changed();
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(ready, "the change morph's view");
    const pending = () => fadeOf({ currentTime: 0, startTime: null });
    const [own, inside, around, beside] = [pending(), pending(), pending(), pending()];
    const animate = (el: Element, animations: unknown[], within: unknown[]) =>
      Object.assign(el, { getAnimations: ({ subtree = false } = {}) => (subtree ? [...animations, ...within] : animations) });
    portrait().setAttribute("data-presence", "show");
    animate(portrait(), [own], [inside]);
    animate(portrait().parentElement!, [around], [own, inside, beside]);
    expect(samples(() => playback.advance(FRAME), edge)).toEqual([40, 70, 100, 100]);
    expect([own, inside, around, beside].map(({ startTime }) => startTime)).toEqual([5000, 5000, 5000, null]);
  });

  test("a change under a zero-opacity ancestor that generates no box plays without waiting", async () => {
    const { h, playback, edge, ready, portrait } = await changed();
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(ready, "the change morph's view");
    portrait().style.setProperty("display", "contents", "important");
    portrait().style.setProperty("opacity", "0", "important");
    expect(samples(() => playback.advance(FRAME), edge)).toEqual([40, 70, 100, 100]);
  });

  test("a change whose start pose is shown while its later poses are still drawing waits for them", async () => {
    const { h, playback, edge, posed, ready, unblock, rasters } = await changed({ gatePoses: true });
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(() => posed() && edge() === 40 && rasters() >= 2, "the change's start pose");
    expect(ready()).toBe(false);
    expect(samples(() => playback.advance(FRAME), edge)).toEqual([40, 40, 40, 40]);
    unblock();
    await until(ready, "the change's later poses");
    expect(samples(() => playback.advance(FRAME), edge)).toEqual([40, 70, 100, 100]);
  });

  test("a change preempted before its first frame starts at the first frame after it is released", async () => {
    const { h, playback, edge, ready } = await changed();
    playback.attachClock(h);
    await h.display(h.nextBeat()!, false);
    await flushMicrotasks(10);
    await until(ready, "the change morph's view");
    const resume = playback.preempt(playback.occurrenceKeys[0]!);
    playback.advance(1);
    resume();
    expect(samples(() => playback.advance(FRAME), edge)).toEqual([40, 70, 100, 100]);
  });
});
