import { describe, expect, test } from "vitest";
import { ShowingMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/ShowingMessage";
import { SHOWING_ATTRIBUTE } from "../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { FakeTransition, playBeat as play } from "./transitionFakes.fixture";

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
  (doc as any).getAnimations = () => {
    const showing = h.overlay.getAttribute(SHOWING_ATTRIBUTE) ?? "";
    return (showing.split(" ").includes("action") ? [move, fade] : []).filter((t) => t.playState === "running");
  };
  (h.ui as any).onReceiveNotification(ShowingMessage.type.notification({ changes: { action: 1 } }));
  await flushMicrotasks(5);
  return { move, fade, showing: h.overlay.getAttribute(SHOWING_ATTRIBUTE) ?? "" };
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
  const gaps = ["row-gap", "column-gap", "border-top-width", "border-inline-start-width", "font-size", "line-height"].map(
    (property) => new FakeTransition(actor, property, 180),
  );
  const looks = ["border-top-color", "opacity"].map((property) => new FakeTransition(actor, property, 180));
  (doc as any).getAnimations = () => {
    const narrated = doc.querySelector(".action")?.textContent?.includes("Narration.");
    return (narrated ? [earlier, move, fade, ...gaps, ...looks] : [earlier]).filter((t) => t.playState === "running");
  };
  await play(h, { text: { action: [{ text: "Narration." }] } });
  return { move, fade, earlier, gaps, looks };
};

describe("the reader's reduced-motion setting and moves a line's style change starts (#2749)", () => {
  test("a move a line's style change starts ends at once, and a fade it starts still plays", async () => {
    const { move, fade, earlier, gaps, looks } = await stageTransitions(true);
    expect(looks.map((t) => t.playState)).toEqual(["running", "running"]);
    expect(move.playState).toBe("finished");
    expect(Object.fromEntries(gaps.map((t) => [t.transitionProperty, t.playState]))).toEqual({
      "row-gap": "finished",
      "column-gap": "finished",
      "border-top-width": "finished",
      "border-inline-start-width": "finished",
      "font-size": "finished",
      "line-height": "finished",
    });
    expect(fade.playState).toBe("running");
    expect(earlier.playState).toBe("running");
  });

  test("a move that a showing notification starts outside any beat ends at once, and its fade still plays", async () => {
    const { move, fade, showing } = await stageShowingTransitions(true);
    expect(showing.split(" ")).toContain("action");
    expect(move.playState).toBe("finished");
    expect(fade.playState).toBe("running");
  });

  test("without the setting the move plays on", async () => {
    const { move, fade } = await stageTransitions(false);
    expect(move.playState).toBe("running");
    expect(fade.playState).toBe("running");
  });
});
