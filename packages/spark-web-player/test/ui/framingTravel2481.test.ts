import { afterEach, describe, expect, test } from "vitest";
import { writeBeatText } from "@impower/spark-engine/src/game/core/classes/presenters/VisualNovelPresenter";
import { writeStage } from "@impower/spark-engine/src/game/core/classes/presenters/stage";
import { createDOMHarness, flushMicrotasks, type DOMHarness } from "./domTestHarness";
import { animations, TimedAnimation, TimedEffect, timeline } from "./timedAnimation";

const SOURCE = `define image.BG {
  src = "https://example.com/bg.png"
}

define image.SKY {
  src = "https://example.com/sky.png"
}

define image.P {
  src = "https://example.com/p.png"
}

define framing.sofa {
  x = "60%"
  y = "100%"
  zoom = 1.2
}

replace layout stage {
  backdrop #clear {
    image
  }
  portrait #clear {
    mask.shade
    image
  }
}
replace layout main {
  talkbox {
    content #kind=dialogue #clear {
      text
    }
    content #kind=action #clear {
      text
    }
  }
}






scene start
  [[show backdrop BG at right]]
  [[show portrait P]]
  Placed.
  [[animate backdrop to left over 4s ease linear]]
  [[animate portrait to sofa over 2s]]
  Travelling.
  [[animate backdrop to sofa over 2s ease linear]]
  Redirected.
  [[show backdrop SKY]]
  A new picture.
end

scene hidden
  [[show backdrop BG at right]]
  Placed.
  [[animate backdrop to left over 4s ease linear]]
  Travelling.
  [[hide backdrop]]
  Hidden.
end

scene reshown
  [[show backdrop BG at right]]
  Placed.
  [[animate backdrop to left over 4s ease linear]]
  Travelling.
  [[show backdrop]]
  Shown while it travels.
end

scene repeated
  [[show backdrop BG at right]]
  Placed.
  [[animate backdrop to left over 4s ease linear]]
  Travelling.
  [[animate backdrop to left over 4s ease linear]]
  The same travel again.
end

scene same_beat
  [[show backdrop BG at right]]
  Placed.
  [[animate backdrop to left over 4s ease linear]]
  [[show backdrop]]
  Travelling and shown.
  [[animate backdrop to right over 2s ease linear]]
  Redirected.
end

scene twice
  [[show backdrop BG at right]]
  Placed.
  [[animate backdrop to left over 4s ease linear]]
  [[animate backdrop to sofa over 2s ease linear]]
  Two travels on one line.
end

scene flash
  [[show backdrop BG at right]]
  Placed.
  [[animate backdrop to left over 4s with whitepulse]]
  Travelling in a flash.
end

scene replaced_later
  [[show backdrop BG at right]]
  Placed.
  [[animate backdrop to left over 4s ease linear]]
  Travelling.
  [[show backdrop SKY after 2s]]
  Replaced in two seconds.
end

scene hidden_later
  [[show backdrop BG at right]]
  Placed.
  [[animate backdrop to left over 4s ease linear]]
  Travelling.
  [[hide backdrop after 2s]]
  Hidden in two seconds.
end

scene waited
  [[show backdrop BG at right]]
  Placed.
  [[animate backdrop to left over 4s ease linear wait]][[animate backdrop to right over 2s ease linear]]
  There and back.
end

scene delayed_redirect
  [[show backdrop BG at right]]
  Placed.
  [[animate backdrop to left over 4s ease linear]]
  Travelling.
  [[animate backdrop to right over 2s after 2s ease linear]]
  Redirected in two seconds.
end

scene out_of_order
  [[show backdrop BG at right]]
  Placed.
  [[animate backdrop to left over 2s after 4s ease linear]][[animate backdrop to sofa over 4s after 2s ease linear]]
  Moving.
  [[show backdrop]]
  Shown while it travels.
end

scene crossed
  [[show backdrop BG at right]]
  Placed.
  [[animate backdrop to left over 4s after 1.01s ease linear]][[animate backdrop to sofa over 4s after 1s ease linear]]
  Moving.
end

scene jump_then_move
  [[show backdrop BG at right]]
  Placed.
  [[animate backdrop to left]][[animate backdrop to sofa over 2s ease linear]]
  Jumped, then moving.
  [[animate backdrop to right after 1s]][[animate backdrop to left over 2s after 1s ease linear]]
  Jumping and moving later.
end

scene immediate_after_scheduled
  [[show backdrop BG at right]]
  Placed.
  [[animate backdrop to left over 2s after 2s ease linear]][[animate backdrop to center over 1s ease linear]]
  Moving.
end

scene replaced_waiting
  [[show backdrop BG at right]]
  Placed.
  [[animate backdrop to left over 2s after 3s ease linear]]
  Waiting to travel.
  [[animate backdrop to sofa over 1s ease linear]]
  A later line travels first.
end

scene empty_layer
  [[show backdrop BG at right]]
  Placed.
  [[animate portrait to sofa over 1s]]
  Nothing to move.
end

scene later
  [[show backdrop BG at right]]
  [[show portrait P]]
  Placed.
  [[animate backdrop to left over 4s ease linear]]
  Travelling.
  [[show portrait P at sofa]]
  A later line.
  Another later line.
end
`;

const RIGHT = { translate: "calc(100cqw - 100%) calc(50cqh - 50%)", scale: "1" };
const LEFT = { translate: "0px calc(50cqh - 50%)", scale: "1" };
const SOFA = { translate: "calc(60cqw - 62%) calc(100cqh - 110%)", scale: "1.2" };
const QUARTER_TO_LEFT = { translate: "calc(75cqw - 75%) calc(50cqh - 50%)", scale: "1" };
const CENTER = { translate: "calc(50cqw - 50%) calc(50cqh - 50%)", scale: "1" };
const THREE_QUARTERS_TO_LEFT = { translate: "calc(25cqw - 25%) calc(50cqh - 50%)", scale: "1" };

const viewOf = (el: HTMLElement) => {
  const running = travelsOf(el).filter((a) => a.playState === "running");
  if (running.length !== 1) {
    return placed(el);
  }
  const [from, to] = keyframesOf(running[0]!) as { translate: string; scale: string }[];
  return { progress: running[0]!.effect.getComputedTiming().progress, from, to };
};

const pictureEls = (overlay: HTMLElement, layer: string) =>
  Array.from(
    overlay.querySelectorAll(`.${layer} > .image > .instance, .${layer} > .mask > .instance`),
  ) as HTMLElement[];

const placed = (el: HTMLElement) => ({
  translate: el.style.getPropertyValue("translate"),
  scale: el.style.getPropertyValue("scale") || "1",
});

const travelsOf = (el: Element) =>
  animations.filter(
    (animation) => animation.effect.target === el && "translate" in (animation.effect.getKeyframes()[0] ?? {}),
  );

const keyframesOf = (animation: TimedAnimation) =>
  animation.effect.getKeyframes() as Record<string, unknown>[];

const frames: FrameRequestCallback[] = [];

const advance = async (ms: number) => {
  timeline.currentTime += ms;
  for (const animation of animations) {
    animation.update();
  }
  for (const frame of frames.splice(0)) {
    frame(timeline.currentTime);
  }
  await flushMicrotasks(10);
};

let restore: (() => void) | undefined;

const installTimedAnimations = () => {
  const g = globalThis as any;
  const view = document.defaultView as any;
  const previous = {
    Animation: g.Animation,
    KeyframeEffect: g.KeyframeEffect,
    timeline: (document as any).timeline,
    requestAnimationFrame: view.requestAnimationFrame,
  };
  animations.length = 0;
  frames.length = 0;
  view.requestAnimationFrame = (callback: FrameRequestCallback) => frames.push(callback);
  timeline.currentTime = 0;
  g.Animation = TimedAnimation;
  g.KeyframeEffect = TimedEffect;
  Object.defineProperty(document, "timeline", { configurable: true, value: timeline });
  restore = () => {
    g.Animation = previous.Animation;
    g.KeyframeEffect = previous.KeyframeEffect;
    Object.defineProperty(document, "timeline", { configurable: true, value: previous.timeline });
    view.requestAnimationFrame = previous.requestAnimationFrame;
  };
};

afterEach(() => {
  restore?.();
  restore = undefined;
});

async function start(scene = "start") {
  const h = createDOMHarness(SOURCE);
  await h.ready;
  installTimedAnimations();
  h.jumpTo(scene);
  return h;
}

async function play(h: DOMHarness, instant: boolean) {
  const beat = h.nextBeat();
  expect(beat).toBeTruthy();
  void writeBeatText(h.game.module.ui, beat!, instant);
  writeStage(h.game, beat!, instant);
  await flushMicrotasks(20);
}

describe("a layer's picture travels to a framing (I-2481)", () => {
  test("to creates no picture element, animates translate and scale only, and rests at the framing", async () => {
    const h = await start();
    await play(h, true);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    expect(placed(backdrop!)).toEqual(RIGHT);
    const portrait = pictureEls(h.overlay, "portrait");
    expect(portrait.map((el) => el.parentElement!.classList.contains("mask"))).toEqual([true, false]);
    await play(h, false);
    expect(pictureEls(h.overlay, "backdrop")).toEqual([backdrop]);
    expect(pictureEls(h.overlay, "portrait")).toEqual(portrait);
    for (const el of [backdrop!, ...portrait]) {
      expect(travelsOf(el)).toHaveLength(1);
      const [travel, ...more] = travelsOf(el);
      expect(more).toEqual([]);
      for (const keyframe of keyframesOf(travel!)) {
        expect(Object.keys(keyframe).sort()).toEqual(["scale", "translate"]);
      }
    }
    expect(keyframesOf(travelsOf(backdrop!)[0]!)).toEqual([RIGHT, LEFT]);
    await advance(4000);
    expect(travelsOf(backdrop!)[0]!.playState).toBe("finished");
    expect(placed(backdrop!)).toEqual(LEFT);
    for (const el of portrait) {
      expect(placed(el)).toEqual(SOFA);
      expect(el.classList.contains("framed")).toBe(true);
    }
  });

  test("a second to during a travel starts from the view in flight", async () => {
    const h = await start();
    await play(h, true);
    await play(h, false);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    const [first] = travelsOf(backdrop!);
    expect(first).toBeDefined();
    await advance(1000);
    await play(h, false);
    expect(first!.playState).toBe("idle");
    const [, second] = travelsOf(backdrop!);
    expect(keyframesOf(second!)).toEqual([QUARTER_TO_LEFT, SOFA]);
    await advance(2000);
    expect(placed(backdrop!)).toEqual(SOFA);
  });

  test("a travel keeps going while later lines write text and other layers", async () => {
    const h = await start("later");
    await play(h, true);
    await play(h, false);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    const [travel] = travelsOf(backdrop!);
    expect(travel).toBeDefined();
    await advance(1000);
    await play(h, false);
    expect(h.overlay.textContent).toContain("A later line.");
    expect(pictureEls(h.overlay, "portrait").map(placed)).toContainEqual(SOFA);
    await advance(500);
    await play(h, false);
    expect(h.overlay.textContent).toContain("Another later line.");
    await advance(500);
    expect(travel!.playState).toBe("running");
    expect(travel!.currentTime).toBe(2000);
    await advance(2000);
    expect(travel!.playState).toBe("finished");
    expect(placed(backdrop!)).toEqual(LEFT);
  });

  test("the same to written again during a travel starts a new travel from the view in flight", async () => {
    const h = await start("repeated");
    await play(h, true);
    await play(h, false);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    const [first] = travelsOf(backdrop!);
    expect(first).toBeDefined();
    await advance(1000);
    await play(h, false);
    const [, second] = travelsOf(backdrop!);
    expect(second).toBeDefined();
    expect(first!.playState).toBe("idle");
    expect(keyframesOf(second!)).toEqual([QUARTER_TO_LEFT, LEFT]);
    await advance(3000);
    expect(second!.playState).toBe("running");
    await advance(1000);
    expect(second!.playState).toBe("finished");
  });

  test("a show on the same line as a to keeps the travel, so a later to starts from the view in flight", async () => {
    const h = await start("same_beat");
    await play(h, true);
    await play(h, false);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    const [first] = travelsOf(backdrop!);
    expect(first).toBeDefined();
    expect(first!.playState).toBe("running");
    await advance(1000);
    await play(h, false);
    expect(first!.playState).toBe("idle");
    const running = travelsOf(backdrop!).filter((a) => a.playState === "running");
    expect(running).toHaveLength(1);
    expect(keyframesOf(running[0]!)).toEqual([QUARTER_TO_LEFT, RIGHT]);
  });

  test("an animation on the same line as a to plays with the travel, not after it", async () => {
    const h = await start("flash");
    await play(h, true);
    await play(h, false);
    const [travel] = pictureEls(h.overlay, "backdrop").flatMap(travelsOf);
    expect(travel).toBeDefined();
    const layer = h.overlay.querySelector(".backdrop");
    const pulses = animations.filter((a) => a.effect.target === layer && Number(a.effect.timing.duration) > 0);
    expect(pulses.length).toBeGreaterThan(0);
    for (const pulse of pulses) {
      expect(pulse.startTime).toBe(travel!.startTime);
    }
  });

  test("a to after a wait on the same line travels once the first travel has arrived", async () => {
    const h = await start("waited");
    await play(h, true);
    await play(h, false);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    await advance(2000);
    expect(viewOf(backdrop!)).toEqual({ progress: 0.5, from: RIGHT, to: LEFT });
    await advance(2000);
    await advance(1000);
    expect(viewOf(backdrop!)).toEqual({ progress: 0.5, from: LEFT, to: RIGHT });
    await advance(1000);
    expect(placed(backdrop!)).toEqual(RIGHT);
  });

  test("a to with after redirects from the view on screen when it starts, not when it is written", async () => {
    const h = await start("delayed_redirect");
    await play(h, true);
    await play(h, false);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    await advance(1000);
    await play(h, false);
    await advance(1000);
    expect(viewOf(backdrop!)).toEqual({ progress: 0.5, from: RIGHT, to: LEFT });
    expect(placed(backdrop!)).toEqual(LEFT);
    await advance(1000);
    await advance(1000);
    expect(viewOf(backdrop!)).toEqual({ progress: 0.5, from: THREE_QUARTERS_TO_LEFT, to: RIGHT });
    await advance(1000);
    expect(placed(backdrop!)).toEqual(RIGHT);
  });

  test("travels written out of start order take effect in start order, and a show keeps both", async () => {
    const h = await start("out_of_order");
    await play(h, true);
    await play(h, false);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    await advance(2000);
    await advance(1000);
    expect(viewOf(backdrop!)).toEqual({ progress: 0.25, from: RIGHT, to: SOFA });
    await play(h, false);
    expect(viewOf(backdrop!)).toEqual({ progress: 0.25, from: RIGHT, to: SOFA });
    await advance(1000);
    await advance(1000);
    expect(viewOf(backdrop!)).toMatchObject({ progress: 0.5, to: LEFT });
    await advance(1000);
    expect(placed(backdrop!)).toEqual(LEFT);
  });

  test("an undelayed to written after a delayed one on the same line runs first, then the delayed one", async () => {
    const h = await start("immediate_after_scheduled");
    await play(h, true);
    await play(h, false);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    await advance(500);
    expect(viewOf(backdrop!)).toEqual({ progress: 0.5, from: RIGHT, to: CENTER });
    await advance(1500);
    await advance(1000);
    expect(viewOf(backdrop!)).toEqual({ progress: 0.5, from: CENTER, to: LEFT });
    await advance(1000);
    expect(placed(backdrop!)).toEqual(LEFT);
  });

  test("travels written out of start order presented at once rest where the timed line ends", async () => {
    const h = await start("out_of_order");
    await play(h, true);
    await play(h, true);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    expect(travelsOf(backdrop!).filter((a) => a.playState === "running")).toEqual([]);
    expect(placed(backdrop!)).toEqual(LEFT);
  });

  test("a later line's to replaces an earlier line's travel still waiting to start", async () => {
    const h = await start("replaced_waiting");
    await play(h, true);
    await play(h, false);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    await advance(1000);
    await play(h, false);
    await advance(3000);
    expect(travelsOf(backdrop!).filter((a) => a.playState === "running")).toEqual([]);
    expect(placed(backdrop!)).toEqual(SOFA);
  });

  test("two travels whose starts fall in one frame take effect in start order", async () => {
    const h = await start("crossed");
    await play(h, true);
    await play(h, false);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    await advance(990);
    await advance(30);
    const running = travelsOf(backdrop!).filter((a) => a.playState === "running");
    expect(running).toHaveLength(1);
    expect(keyframesOf(running[0]!).at(-1)).toEqual(LEFT);
    await advance(4000);
    expect(placed(backdrop!)).toEqual(LEFT);
  });

  test("a to with no over jumps to its framing, and one that starts with it travels from there (I-2568)", async () => {
    const h = await start("jump_then_move");
    await play(h, true);
    await play(h, false);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    await advance(1000);
    expect(viewOf(backdrop!)).toEqual({ progress: 0.5, from: LEFT, to: SOFA });
    await advance(1000);
    await play(h, false);
    await advance(500);
    expect(placed(backdrop!)).toEqual(SOFA);
    await advance(500);
    await advance(1000);
    expect(viewOf(backdrop!)).toEqual({ progress: 0.5, from: RIGHT, to: LEFT });
    await advance(1000);
    expect(placed(backdrop!)).toEqual(LEFT);
  });

  test("to on a layer that shows no picture leaves the layer as it was", async () => {
    const h = await start("empty_layer");
    await play(h, true);
    const layer = h.overlay.querySelector(".portrait") as HTMLElement;
    expect(layer).toBeTruthy();
    const before = layer.getAttribute("style");
    expect(before).toContain("display: none");
    await play(h, false);
    await advance(1000);
    expect(layer.getAttribute("style")).toBe(before);
    expect(pictureEls(h.overlay, "portrait")).toEqual([]);
  });

  test("two travels on one line run only the last, from the view on screen", async () => {
    const h = await start("twice");
    await play(h, true);
    await play(h, false);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    const all = travelsOf(backdrop!);
    expect(all.filter((a) => a.playState === "running")).toHaveLength(1);
    const running = all.find((a) => a.playState === "running")!;
    expect(keyframesOf(running)).toEqual([RIGHT, SOFA]);
    await advance(2000);
    expect(placed(backdrop!)).toEqual(SOFA);
    expect(all.filter((a) => a.playState === "running")).toHaveLength(0);
  });

  test("pausing the game pauses a travel and resuming continues it", async () => {
    const h = await start();
    await play(h, true);
    await play(h, false);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    const [travel] = travelsOf(backdrop!);
    expect(travel).toBeDefined();
    await advance(1000);
    h.ui.onPause();
    await advance(2000);
    expect(travel!.playState).toBe("paused");
    expect(travel!.currentTime).toBe(1000);
    h.ui.onUnpause();
    await advance(1000);
    expect(travel!.playState).toBe("running");
    expect(travel!.currentTime).toBe(2000);
    await advance(2000);
    expect(travel!.playState).toBe("finished");
    expect(placed(backdrop!)).toEqual(LEFT);
  });

  test("a beat presented at once shows the picture arrived, with no travel", async () => {
    const h = await start();
    await play(h, true);
    await play(h, true);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    expect(travelsOf(backdrop!)).toEqual([]);
    expect(placed(backdrop!)).toEqual(LEFT);
    for (const el of pictureEls(h.overlay, "portrait")) {
      expect(placed(el)).toEqual(SOFA);
    }
  });

  test("a new picture ends the travel where it is", async () => {
    const h = await start();
    await play(h, true);
    await play(h, true);
    await play(h, false);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    const [travel] = travelsOf(backdrop!);
    expect(travel).toBeDefined();
    await advance(1000);
    await play(h, false);
    expect(travel!.playState).toBe("idle");
    expect(placed(backdrop!)).toEqual({
      translate: "calc(30cqw - 31%) calc(75cqh - 80%)",
      scale: "1.1",
    });
    const shown = pictureEls(h.overlay, "backdrop").at(-1)!;
    expect(shown).not.toBe(backdrop);
    expect(travelsOf(shown)).toEqual([]);
  });

  test("hiding the layer ends the travel where it is", async () => {
    const h = await start("hidden");
    await play(h, true);
    await play(h, false);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    const [travel] = travelsOf(backdrop!);
    expect(travel).toBeDefined();
    await advance(1000);
    await play(h, false);
    expect(travel!.playState).toBe("idle");
    expect(placed(backdrop!)).toEqual(QUARTER_TO_LEFT);
  });

  test("a new picture shown after a delay lets the old picture travel until it starts to go", async () => {
    const h = await start("replaced_later");
    await play(h, true);
    await play(h, false);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    const [travel] = travelsOf(backdrop!);
    expect(travel).toBeDefined();
    await advance(1000);
    await play(h, false);
    await advance(1000);
    expect(travel!.playState).toBe("running");
    expect(travel!.currentTime).toBe(2000);
    await advance(1000);
    expect(travel!.playState).toBe("idle");
    expect(placed(backdrop!)).toEqual(THREE_QUARTERS_TO_LEFT);
  });

  test("hiding the layer after a delay lets the picture travel until the hide starts", async () => {
    const h = await start("hidden_later");
    await play(h, true);
    await play(h, false);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    const [travel] = travelsOf(backdrop!);
    expect(travel).toBeDefined();
    await advance(1000);
    await play(h, false);
    await advance(1000);
    expect(travel!.playState).toBe("running");
    await advance(1000);
    expect(travel!.playState).toBe("idle");
    expect(placed(backdrop!)).toEqual(THREE_QUARTERS_TO_LEFT);
  });

  test("clearing the layer ends its travel, running or paused", async () => {
    for (const paused of [false, true]) {
      const h = await start();
      await play(h, true);
      await play(h, false);
      const [backdrop] = pictureEls(h.overlay, "backdrop");
      const [travel] = travelsOf(backdrop!);
      expect(travel).toBeDefined();
      await advance(1000);
      if (paused) {
        h.ui.onPause();
      }
      void h.game.module.ui.image.clear("backdrop");
      await flushMicrotasks(20);
      expect(backdrop!.isConnected).toBe(false);
      expect(travel!.playState).toBe("idle");
      if (paused) {
        h.ui.onUnpause();
      }
      restore?.();
    }
  });

  test("showing the layer while its picture travels lets the travel go on", async () => {
    const h = await start("reshown");
    await play(h, true);
    await play(h, false);
    const [backdrop] = pictureEls(h.overlay, "backdrop");
    const [travel] = travelsOf(backdrop!);
    expect(travel).toBeDefined();
    await advance(1000);
    await play(h, false);
    expect(travel!.playState).toBe("running");
    expect(travel!.currentTime).toBe(1000);
    await advance(3000);
    expect(placed(backdrop!)).toEqual(LEFT);
  });
});
