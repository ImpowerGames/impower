import { afterEach, describe, expect, test, vi } from "vitest";
import { createMorphHost } from "@impower/sparkdown/src/morph/hosts";
import { buildMorphRecipe, serializeMorphRecipe } from "@impower/sparkdown/src/morph/recipe";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import type { MorphArtifact, MorphRef, MorphTiming } from "@impower/sparkdown/src/morph/types";
import type { LayeredPicture } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { talkingPortrait } from "@impower/sparkdown/test/morph/fixtures";
import { MorphGroup, MorphPlayback, type MorphImageContent } from "../../src/app/morph/MorphPlayback";
import { clipsAway, shrunkAway } from "../../src/app/morph/pictureHider";
import { drawPosesOnCanvases, layOutPictures, showsPose, untilDrawn } from "./canvasPoses";
import { flushMicrotasks, installJSDOM } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const CHOMP = buildMorphRecipe("chomp", {
  blend: "cut",
  fallback: "cut",
  keyframes: [
    { offset: 0, mouth: { state: "closed" } },
    { offset: 0.5, mouth: { state: "open" } },
    { offset: 1, mouth: { state: "closed" } },
  ],
});

const timing: MorphTiming = { duration: 1, delay: 0, easing: "linear", iterations: "infinite", direction: "normal" };
const ref: MorphRef = { morphs: ["chomp"], key: "k-chomp", image: "bunny", selection: "{}", groups: ["mouth"] };
const BACKGROUND = 'url("rest.svg")';
const content: MorphImageContent = { plays: [{ layer: 0, ref, morph: "chomp", timing, definition: "d" }], epoch: 0 };
const pictures: LayeredPicture[] = [{ layer: 0, span: 1, name: "bunny", vector: true, files: [{ src: "rest.svg", name: "rest.svg" }] }];

interface Place {
  left: number;
  top: number;
  width: number;
  height: number;
}

const PLACE: Place = { left: 0, top: 0, width: 400, height: 300 };

let restore: (() => void) | undefined;
afterEach(() => {
  restore?.();
  restore = undefined;
});

const layOut = (element: Element, place: Place) => {
  const { left, top, width, height } = place;
  element.getClientRects = () => [{ ...place, x: left, y: top, right: left + width, bottom: top + height }] as unknown as DOMRectList;
};

const clip = (element: HTMLElement) => {
  element.style.overflowX = "hidden";
  element.style.overflowY = "hidden";
};

const transition = (property: string, { playState = "running", endTime = 400 } = {}) =>
  ({
    playState,
    playbackRate: 1,
    currentTime: 0,
    effect: { getKeyframes: () => [{ [property]: "0" }, { [property]: "1" }], getTiming: () => ({ delay: 0 }), getComputedTiming: () => ({ endTime }) },
  }) as unknown as Animation;

async function setup() {
  const env = installJSDOM();
  const doc = env.overlay.ownerDocument;
  const unlayOut = layOutPictures(doc, { width: PLACE.width, height: PLACE.height }, "span.portrait");
  restore = () => {
    unlayOut();
    env.restore();
  };
  const frames: (() => void)[] = [];
  const artifact: { baked?: MorphArtifact } = {};
  const inner = createMorphHost({
    service: new MorphBakeService({ createObjectURL: () => "blob:rest", revokeObjectURL: () => {} }),
    channel: () => ({ recipes: { chomp: serializeMorphRecipe(CHOMP) }, variants: {} }),
    readSource: async () => ({ text: talkingPortrait() }),
  });
  const playback = new MorphPlayback(env.overlay, {
    host: {
      resolve: async (asked, options) => {
        const handle = await inner.resolve(asked, options);
        artifact.baked = handle.artifact;
        return handle;
      },
    },
    seed: "s",
    requestFrame: (callback) => frames.push(() => callback(0)),
    cancelFrame: () => {},
  });
  playback.attachClock({});
  const poses = drawPosesOnCanvases(playback, { text: (src) => (src === "rest.svg" ? talkingPortrait() : undefined) });
  const count = { paints: 0 };
  const canvasOf = playback.pictureCanvas;
  playback.pictureCanvas = (canvas) => {
    const context = canvasOf(canvas);
    if (!context) return context;
    const clear = context.clearRect.bind(context);
    context.clearRect = (...area) => {
      count.paints += 1;
      clear(...area);
    };
    return context;
  };
  const holder = doc.createElement("div");
  const span = doc.createElement("span");
  span.className = "portrait";
  span.style.backgroundImage = BACKGROUND;
  holder.append(span);
  env.overlay.append(holder);
  layOut(span, PLACE);
  playback.mount(span, content, BACKGROUND, "background", "portrait:0", new MorphGroup(), pictures);
  await untilDrawn(playback, "the artifact's poses");
  const shows = (offset: number) =>
    showsPose(poses.shownText(span.querySelector(":scope > span.morph")?.shadowRoot), artifact.baked!, { chomp: offset });
  const play = (steps: number) => {
    const before = count.paints;
    for (let i = 0; i < steps; i++) playback.advance(0.25);
    return count.paints - before;
  };
  const lineChanges = () => {
    playback.requestRelayout();
    return flushMicrotasks(4);
  };
  const watch = () => {
    for (const frame of frames.splice(0)) frame();
  };
  play(1);
  return { playback, holder, span, shows, play, lineChanges, watch };
}

type Subject = Awaited<ReturnType<typeof setup>>;

const collapsed = (side: "width" | "height") => ({
  hide: (t: Subject) => {
    clip(t.holder);
    layOut(t.holder, { ...PLACE, [side]: 0 });
  },
  show: (t: Subject) => layOut(t.holder, { ...PLACE, [side]: 2 }),
});

const WAYS: Record<string, { hide: (t: Subject) => void; show: (t: Subject) => void }> = {
  "its own `opacity = 0`": { hide: (t) => (t.span.style.opacity = "0"), show: (t) => (t.span.style.opacity = "0.05") },
  "a parent's `opacity = 0`": { hide: (t) => (t.holder.style.opacity = "0"), show: (t) => (t.holder.style.opacity = "1") },
  "`visibility = hidden`": { hide: (t) => (t.span.style.visibility = "hidden"), show: (t) => (t.span.style.visibility = "visible") },
  "a parent's `display = none`": { hide: (t) => (t.holder.style.display = "none"), show: (t) => (t.holder.style.display = "block") },
  "no size on the page": { hide: (t) => layOut(t.span, { ...PLACE, width: 0, height: 0 }), show: (t) => layOut(t.span, { ...PLACE, width: 4, height: 3 }) },
  "a place off screen": { hide: (t) => layOut(t.span, { ...PLACE, left: -4000 }), show: (t) => layOut(t.span, { ...PLACE, left: -390 }) },
  "a parent that clips, with no width": collapsed("width"),
  "a parent that clips, with no height": collapsed("height"),
  "a place outside a parent that clips": {
    hide: (t) => {
      clip(t.holder);
      layOut(t.holder, { ...PLACE, left: 500 });
    },
    show: (t) => layOut(t.holder, { ...PLACE, left: 390 }),
  },
};

describe("an endless morph on a picture that cannot be seen is not redrawn (#5184)", () => {
  test("a picture on screen is redrawn as its pose changes", async () => {
    const t = await setup();
    expect(t.play(8)).toBeGreaterThanOrEqual(4);
  });

  for (const [way, { hide, show }] of Object.entries(WAYS)) {
    test(`${way}: no redraw while unseen, and the pose of the moment in the frame that shows it`, async () => {
      const t = await setup();
      hide(t);
      await t.lineChanges();
      expect(t.shows(0)).toBe(true);
      expect(t.play(9)).toBe(0);
      expect(t.shows(0)).toBe(true);
      show(t);
      expect(t.play(1)).toBe(1);
      expect(t.shows(0.5)).toBe(true);
    });
  }

  test("a picture that goes out of sight with no line to say so stops being redrawn within a tenth of a second of playing", async () => {
    const t = await setup();
    t.span.style.opacity = "0";
    t.play(1);
    expect(t.play(8)).toBe(0);
  });

  test("a picture is drawn from the frame its fade in starts, before its opacity has left 0", async () => {
    const t = await setup();
    t.span.style.opacity = "0";
    await t.lineChanges();
    t.play(1);
    expect(t.shows(0.5)).toBe(false);
    t.span.getAnimations = () => [transition("opacity")];
    await t.lineChanges();
    expect(t.shows(0.5)).toBe(true);
  });

  test.each([
    ["an endless animation that never leaves 0", transition("opacity", { endTime: Infinity })],
    ["a fade that has ended", transition("opacity", { playState: "finished" })],
    ["an animation of something else", transition("color")],
  ])("%s does not count as starting to show", async (_, animation) => {
    const t = await setup();
    t.span.style.opacity = "0";
    t.span.getAnimations = () => [animation];
    await t.lineChanges();
    expect(t.play(8)).toBe(0);
  });

  test("a picture shown while the game is paused is drawn in the next frame, at the pose the clock stopped on", async () => {
    const t = await setup();
    t.span.style.opacity = "0";
    await t.lineChanges();
    t.play(1);
    t.playback.setPaused(true);
    t.span.style.opacity = "1";
    t.watch();
    expect(t.shows(0.5)).toBe(true);
  });

  test("a picture that a new filter spreads past its clip while the game is paused is drawn within six frames", async () => {
    const t = await setup();
    clip(t.holder);
    layOut(t.holder, { ...PLACE, left: 500 });
    await t.lineChanges();
    t.play(1);
    t.playback.setPaused(true);
    t.span.style.filter = "blur(4px)";
    for (let i = 0; i < 6; i++) t.watch();
    expect(t.shows(0.5)).toBe(true);
  });

  test("an unseen picture that is frozen takes the pose of the moment with it", async () => {
    const t = await setup();
    t.span.style.opacity = "0";
    await t.lineChanges();
    t.play(1);
    t.playback.freezeWithin(t.holder);
    expect(t.shows(0.5)).toBe(true);
  });

  test("a clip only counts for what it holds, and a filter that spreads shows past it", async () => {
    const t = await setup();
    clip(t.holder);
    layOut(t.holder, { ...PLACE, left: 500 });
    t.span.style.position = "absolute";
    await t.lineChanges();
    expect(t.play(8)).toBeGreaterThanOrEqual(4);
    t.holder.style.position = "relative";
    await t.lineChanges();
    expect(t.play(8)).toBe(0);
    t.span.style.filter = "blur(4px)";
    await t.lineChanges();
    expect(t.play(8)).toBeGreaterThanOrEqual(4);
  });

  test("a picture in several boxes counts as seen, whatever its first box is", async () => {
    const t = await setup();
    const box = { ...PLACE, x: 0, y: 0, right: 0, bottom: 300, width: 0 };
    t.span.getClientRects = () => [box, { ...box, width: 400, right: 400 }] as unknown as DOMRectList;
    await t.lineChanges();
    expect(t.play(8)).toBeGreaterThanOrEqual(4);
  });

  test.each([
    ["inset(100%)", true],
    ["inset(0% 100% 0% 0%)", true],
    ["inset(60% 0px 40%)", true],
    ["inset(0px 99% 0px 0px round 4px)", false],
    ["inset(40px)", false],
    ["circle(0px at 50% 50%)", true],
    ["circle(50% at 0px 0px)", false],
    ["ellipse(20px 0% at 50% 50%)", true],
    ["circle(at 0px 50%)", false],
    ["polygon(0px 0px, 0px 0px)", false],
    ["none", false],
  ])("`clip_path = %s` cuts the whole picture away: %s", (path, away) => {
    expect(clipsAway(path)).toBe(away);
  });

  test.each([
    ["0", true],
    ["0 1", true],
    ["1 0", true],
    ["1 1 0", false],
    ["0.01", false],
    ["none", false],
    ["", false],
  ])("`scale = %s` shrinks the whole picture away: %s", (scale, away) => {
    expect(shrunkAway({ scale })).toBe(away);
  });
});
