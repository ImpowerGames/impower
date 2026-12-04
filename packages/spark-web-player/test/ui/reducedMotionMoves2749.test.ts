import { describe, expect, test } from "vitest";
import { ShowingMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/ShowingMessage";
import { moves } from "../../../spark-dom/src/classes/PresencePlayer";
import { SHOWING_ATTRIBUTE } from "../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { FakeTransition, playBeat as play } from "./transitionFakes.fixture";

const MOVING = [
  "row-gap",
  "column-gap",
  "border-top-width",
  "border-inline-start-width",
  "font-size",
  "line-height",
  "zoom",
  "padding-top",
  "margin-inline-start",
  "inset-block-start",
  "offset-distance",
  "transform-origin",
  "perspective",
  "object-position",
  "border-top-left-radius",
  "--tilt",
];

const LOOKING = ["opacity", "color", "background-color", "border-top-color", "box-shadow", "visibility", "pointer-events", "cursor", "z-index"];

const keyframed = (keyframes: Record<string, unknown>[]) =>
  ({ effect: { getKeyframes: () => keyframes, getComputedTiming: () => ({ endTime: 200 }) } }) as unknown as Animation;

const withKeyframes = (transition: FakeTransition, keyframes: Record<string, unknown>[]) => {
  (transition.effect as { getKeyframes?: () => Record<string, unknown>[] }).getKeyframes = () => keyframes;
  return transition;
};

const cssAnimation = (target: Element, name: string, keyframes: Record<string, unknown>[], duration = 400) => {
  const animation = withKeyframes(new FakeTransition(target, "", duration), keyframes) as FakeTransition & { animationName?: string };
  delete (animation as { transitionProperty?: string }).transitionProperty;
  animation.animationName = name;
  return animation;
};

const SPOTS = `define ui as config with
  layouts_initial = { }
end

style actor {
  left = 50%
  transition-property = left, filter
  transition-duration = 0.18s
  @showing(action) { left = 26%; filter = brightness(55%) }
}

layout main {
  actor {
    dialogue {
      text
    }
  }
  action #clear {
    text
  }
}
`;

async function playing(src: string) {
  const h = createDOMHarness(src, 0, { compose: true, autoOpenAll: false });
  await h.ready;
  h.game.module.ui.sweepReconcile();
  await flushMicrotasks(10);
  h.game.context.system.previewing = undefined;
  return h;
}

const stageShowingTransitions = async (reduced: boolean) => {
  const h = await playing(SPOTS);
  const doc = h.overlay.ownerDocument;
  const win = doc.defaultView as any;
  win.matchMedia = (query: string) => ({ matches: reduced && query.includes("prefers-reduced-motion") });
  await play(h, { text: { dialogue: [{ text: "Here." }] } });
  const actor = h.overlay.querySelector(".actor") as HTMLElement;
  const move = new FakeTransition(actor, "left", 180);
  const fade = new FakeTransition(actor, "filter", 180);
  const slide = cssAnimation(actor, "slide", [{ offset: 0, translate: "0 0" }, { offset: 1, translate: "40px 0" }]);
  const drift = cssAnimation(actor, "drift", [{ offset: 0, translate: "0 0" }, { offset: 1, translate: "60px 0" }], 10000);
  drift.playState = "paused";
  (doc as any).getAnimations = () => {
    const showing = (h.overlay.getAttribute(SHOWING_ATTRIBUTE) ?? "").split(" ").includes("action");
    if (showing && drift.playState === "paused") {
      drift.playState = "running";
    }
    return (showing ? [move, fade, slide, drift] : [drift]).filter((t) => t.playState === "running" || t.playState === "paused");
  };
  (h.ui as any).onReceiveNotification(ShowingMessage.type.notification({ changes: { action: 1 } }));
  await flushMicrotasks(5);
  return { move, fade, slide, drift, showing: h.overlay.getAttribute(SHOWING_ATTRIBUTE) ?? "" };
};

const stageTransitions = async (reduced: boolean) => {
  const h = await playing(SPOTS);
  const doc = h.overlay.ownerDocument;
  const win = doc.defaultView as any;
  win.matchMedia = (query: string) => ({ matches: reduced && query.includes("prefers-reduced-motion") });
  await play(h, { text: { dialogue: [{ text: "Here." }] } });
  const actor = h.overlay.querySelector(".actor") as HTMLElement;
  const move = new FakeTransition(actor, "left", 180);
  const fade = new FakeTransition(actor, "filter", 180);
  const earlier = new FakeTransition(actor, "left", 180);
  const gaps = MOVING.map((property) => new FakeTransition(actor, property, 180));
  const looks = LOOKING.map((property) => new FakeTransition(actor, property, 180));
  const collapse = withKeyframes(new FakeTransition(actor, "visibility", 500), [{ visibility: "visible" }, { visibility: "collapse" }]);
  const hiding = withKeyframes(new FakeTransition(actor, "visibility", 500), [{ visibility: "visible" }, { visibility: "hidden" }]);
  const slide = cssAnimation(actor, "slide", [{ offset: 0, translate: "0 0" }, { offset: 1, translate: "40px 0" }]);
  const glow = cssAnimation(actor, "glow", [{ offset: 0, opacity: "0", pointerEvents: "none" }, { offset: 1, opacity: "1", pointerEvents: "auto" }]);
  const bob = cssAnimation(actor, "bob", [{ offset: 0, translate: "0 0" }, { offset: 1, translate: "0 4px" }], Infinity);
  bob.currentTime = 120;
  const steady = cssAnimation(actor, "steady", [{ offset: 0, computedOffset: 0, translate: "40px 0", opacity: "0" }, { offset: 1, computedOffset: 1, translate: "40px 0", opacity: "1" }]);
  const drift = cssAnimation(actor, "drift", [{ offset: 0, translate: "0 0" }, { offset: 1, translate: "60px 0" }], 10000);
  drift.playState = "paused";
  const extra = { collapse, hiding, slide, glow, bob, steady, drift };
  (doc as any).getAnimations = () => {
    const narrated = doc.querySelector(".action")?.textContent?.includes("Narration.");
    if (narrated && drift.playState === "paused") {
      drift.playState = "running";
    }
    return (narrated ? [earlier, move, fade, ...gaps, ...looks, ...Object.values(extra)] : [earlier, drift]).filter(
      (t) => t.playState === "running" || t.playState === "paused",
    );
  };
  await play(h, { text: { action: [{ text: "Narration." }] } });
  return { move, fade, earlier, gaps, looks, extra };
};

describe("the reader's reduced-motion setting and moves a line's style change starts (#2749)", () => {
  test("a move a line's style change starts ends at once, and a fade it starts still plays", async () => {
    const { move, fade, earlier, gaps, looks } = await stageTransitions(true);
    expect(Object.fromEntries(looks.map((t) => [t.transitionProperty, t.playState]))).toEqual(
      Object.fromEntries(LOOKING.map((property) => [property, "running"])),
    );
    expect(move.playState).toBe("finished");
    expect(Object.fromEntries(gaps.map((t) => [t.transitionProperty, t.playState]))).toEqual(
      Object.fromEntries(MOVING.map((property) => [property, "finished"])),
    );
    expect(fade.playState).toBe("running");
    expect(earlier.playState).toBe("running");
  });

  test("an author animation a style change starts or resumes keeps playing, and a collapse transition is a move while a plain hide is not", async () => {
    const { extra } = await stageTransitions(true);
    expect(Object.fromEntries(Object.entries(extra).map(([name, animation]) => [name, animation.playState]))).toEqual({
      collapse: "finished",
      hiding: "running",
      slide: "running",
      glow: "running",
      bob: "running",
      steady: "running",
      drift: "running",
    });
    expect(extra.bob.playbackRate).toBe(1);
  });

  test("a transition move that a showing notification starts outside any beat ends at once, its fade still plays, and an author animation it starts keeps playing", async () => {
    const { move, fade, slide, drift, showing } = await stageShowingTransitions(true);
    expect(showing.split(" ")).toContain("action");
    expect(move.playState).toBe("finished");
    expect(fade.playState).toBe("running");
    expect(slide.playState).toBe("running");
    expect(drift.playState).toBe("running");
  });

  test("an arrival's own animations still end at once when they move, an endless one is stopped, and a fade still plays", async () => {
    const h = await playing(SPOTS);
    const win = h.overlay.ownerDocument.defaultView as any;
    win.matchMedia = (query: string) => ({ matches: query.includes("prefers-reduced-motion") });
    await play(h, { text: { dialogue: [{ text: "Here." }] } });
    const actor = h.overlay.querySelector(".actor") as HTMLElement;
    const slide = cssAnimation(actor, "slide", [{ offset: 0, translate: "-40px 0" }, { offset: 1, translate: "0 0" }]);
    const glow = cssAnimation(actor, "glow", [{ offset: 0, opacity: "0" }, { offset: 1, opacity: "1" }]);
    const bob = cssAnimation(actor, "bob", [{ offset: 0, translate: "0 0" }, { offset: 1, translate: "0 4px" }], Infinity);
    actor.setAttribute("data-presence", "initial");
    actor.getAnimations = (() =>
      (actor.getAttribute("data-presence") === "show" ? [slide, glow, bob] : []).filter((t) => t.playState === "running")) as any;
    void (h.ui as any)._presence.play(actor, "show");
    await flushMicrotasks(5);
    expect({ slide: slide.playState, glow: glow.playState, bob: bob.playState }).toEqual({ slide: "finished", glow: "running", bob: "idle" });
  });

  test("a keyframe animation counts as a move unless every property it animates is a look", () => {
    const timing = { offset: 0, computedOffset: 0, easing: "linear", composite: "auto" };
    expect(moves(keyframed([{ ...timing, opacity: "0" }, { ...timing, offset: 1, computedOffset: 1, opacity: "1" }]))).toBe(false);
    expect(moves(keyframed([{ ...timing, backgroundColor: "red", boxShadow: "none" }]))).toBe(false);
    expect(moves(keyframed([{ ...timing, opacity: "0", transform: "translateX(10px)" }]))).toBe(true);
    expect(moves(keyframed([{ ...timing, cssOffset: "path('M0 0 L10 0')" }]))).toBe(true);
    expect(moves(keyframed([{ ...timing, "--tilt": "4deg" }]))).toBe(true);
    expect(moves(keyframed([{ ...timing, zoom: "1.2" }]))).toBe(true);
    expect(moves(keyframed([{ ...timing, opacity: "0", pointerEvents: "none" }, { ...timing, opacity: "1", pointerEvents: "auto" }]))).toBe(false);
    expect(moves(keyframed([{ ...timing, visibility: "visible" }, { ...timing, visibility: "hidden" }]))).toBe(false);
    expect(moves(keyframed([{ ...timing, visibility: "visible" }, { ...timing, visibility: "collapse" }]))).toBe(true);
    const end = { offset: 1, computedOffset: 1 };
    expect(moves(keyframed([{ ...timing, translate: "40px 0", opacity: "0" }, { ...timing, ...end, translate: "40px 0", opacity: "1" }]))).toBe(false);
    expect(moves(keyframed([{ ...timing, translate: "40px 0", opacity: "0" }, { ...timing, ...end, opacity: "1" }]))).toBe(true);
    expect(
      moves(
        keyframed([
          { ...timing, translate: "40px 0", opacity: "0" },
          { ...timing, offset: 0.5, computedOffset: 0.5, opacity: "0.5" },
          { ...timing, ...end, translate: "40px 0", opacity: "1" },
        ]),
      ),
    ).toBe(false);
    expect(moves(keyframed([{ ...timing, translate: "40px 0" }, { ...timing, ...end, translate: "40px 0", composite: "add" }]))).toBe(true);
    expect(moves(keyframed([{ ...timing }, { ...timing, ...end }]))).toBe(true);
  });

  test("a departure that sets an existing paused CSS move running ends it at once", async () => {
    const h = await playing(SPOTS);
    const win = h.overlay.ownerDocument.defaultView as any;
    win.matchMedia = (query: string) => ({ matches: query.includes("prefers-reduced-motion") });
    await play(h, { text: { dialogue: [{ text: "Here." }] } });
    const actor = h.overlay.querySelector(".actor") as HTMLElement;
    const drift = cssAnimation(actor, "drift", [{ offset: 0, translate: "0 0" }, { offset: 1, translate: "60px 0" }], 10000);
    drift.playState = "paused";
    actor.getAnimations = (() => {
      if (actor.getAttribute("data-presence") === "hide" && drift.playState === "paused") {
        drift.playState = "running";
      }
      return [drift].filter((t) => t.playState === "running" || t.playState === "paused");
    }) as any;
    void (h.ui as any)._presence.play(actor, "hide");
    await flushMicrotasks(5);
    expect(drift.playState).toBe("finished");
  });

  test("a constant transform counts as still however it is spelled, and an additive effect counts as motion", () => {
    const timing = { easing: "linear", composite: "auto" };
    const spelled = [
      { ...timing, offset: 0, computedOffset: 0, transform: "translateX(40px)", opacity: "0" },
      { ...timing, offset: 1, computedOffset: 1, transform: "translate(40px, 0px)", opacity: "1" },
    ];
    const global = globalThis as { DOMMatrixReadOnly?: unknown };
    const saved = global.DOMMatrixReadOnly;
    global.DOMMatrixReadOnly = class {
      constructor(protected value: string) {}
      toString() {
        return this.value.replace(/translateX\(([^)]*)\)/, "translate($1, 0px)");
      }
    };
    try {
      expect(moves(keyframed(spelled))).toBe(false);
    } finally {
      global.DOMMatrixReadOnly = saved;
    }
    const additive = keyframed([
      { ...timing, offset: 0, computedOffset: 0, translate: "40px 0" },
      { ...timing, offset: 1, computedOffset: 1, translate: "40px 0" },
    ]);
    (additive.effect as unknown as { composite: string }).composite = "add";
    expect(moves(additive)).toBe(true);
  });

  test("without the setting the move plays on", async () => {
    const { move, fade } = await stageTransitions(false);
    expect(move.playState).toBe("running");
    expect(fade.playState).toBe("running");
  });
});
