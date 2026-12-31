import { afterEach, describe, expect, test } from "vitest";
import { ShowingMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/ShowingMessage";
import { SHOWING_ATTRIBUTE } from "../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { FakeTransition, playBeat as play } from "./transitionFakes.fixture";

const SPOTS = `override config.ui {
  layouts_initial = { }
}

override style.main {
  (>> actor) {
    left = "50%"
    transition_property = "left, filter"
    transition_duration = "0.18s"
  }
  (@showing(action)) { (>> actor) { left = "26%", filter = "brightness(55%)" } }
}

replace layout main {
  actor {
    content #kind=dialogue {
      text
    }
  }
  content #kind=action #clear {
    text
  }
}
`;

const cssAnimation = (target: Element, name: string, keyframes: Record<string, unknown>[], duration = 400) => {
  const animation = new FakeTransition(target, "", duration) as FakeTransition & { animationName?: string };
  (animation.effect as { getKeyframes?: () => Record<string, unknown>[] }).getKeyframes = () => keyframes;
  delete (animation as { transitionProperty?: string }).transitionProperty;
  animation.animationName = name;
  return animation;
};

let stubbed: any;

afterEach(() => {
  if (stubbed) {
    delete stubbed.matchMedia;
    stubbed = undefined;
  }
});

async function reducing() {
  const h = createDOMHarness(SPOTS, 0, { compose: true, autoOpenAll: false });
  await h.ready;
  h.game.module.ui.sweepReconcile();
  await flushMicrotasks(10);
  h.game.context.system.previewing = undefined;
  stubbed = h.overlay.ownerDocument.defaultView as any;
  stubbed.matchMedia = (query: string) => ({ matches: query.includes("prefers-reduced-motion") });
  await play(h, { text: { dialogue: [{ text: "Here." }] } });
  const actor = h.overlay.querySelector(".actor") as HTMLElement;
  return { h, actor };
}

describe("the player plays an author's motion as written under the reader's reduced-motion setting (I-3248)", () => {
  test("a move a line's style change starts is left running", async () => {
    const { h, actor } = await reducing();
    const doc = h.overlay.ownerDocument;
    const move = new FakeTransition(actor, "left", 180);
    const fade = new FakeTransition(actor, "filter", 180);
    (doc as any).getAnimations = () =>
      doc.querySelector(".content[data-kind=action]")?.textContent?.includes("Narration.") ? [move, fade] : [];
    await play(h, { text: { action: [{ text: "Narration." }] } });
    expect({ move: move.playState, fade: fade.playState }).toEqual({ move: "running", fade: "running" });
  });

  test("a move a showing notification starts is left running", async () => {
    const { h, actor } = await reducing();
    const doc = h.overlay.ownerDocument;
    const move = new FakeTransition(actor, "left", 180);
    (doc as any).getAnimations = () =>
      (h.overlay.getAttribute(SHOWING_ATTRIBUTE) ?? "").split(" ").includes("action") ? [move] : [];
    (h.ui as any).onReceiveNotification(ShowingMessage.type.notification({ changes: { action: 1 } }));
    await flushMicrotasks(5);
    expect(move.playState).toBe("running");
  });

  test("a move in an arrival's @initial is still running after its beat is applied, and an endless one keeps going", async () => {
    const { h, actor } = await reducing();
    const slide = cssAnimation(actor, "slide", [{ offset: 0, translate: "-40px 0" }, { offset: 1, translate: "0 0" }]);
    const bob = cssAnimation(actor, "bob", [{ offset: 0, translate: "0 0" }, { offset: 1, translate: "0 4px" }], Infinity);
    actor.setAttribute("data-presence", "initial");
    actor.getAnimations = (() =>
      (actor.getAttribute("data-presence") === "show" ? [slide, bob] : []).filter((t) => t.playState === "running")) as any;
    void (h.ui as any)._presence.play(actor, "show");
    await flushMicrotasks(5);
    expect({ slide: slide.playState, bob: bob.playState }).toEqual({ slide: "running", bob: "running" });
  });
});
