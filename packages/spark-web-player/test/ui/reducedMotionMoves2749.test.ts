import { Coordinator } from "@impower/spark-engine/src/game/core/classes/Coordinator";
import { describe, expect, test } from "vitest";
import { SHOWING_ATTRIBUTE } from "../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { createDOMHarness, flushMicrotasks, untilShown } from "./domTestHarness";

class FakeTransition {
  transitionProperty: string;
  playState: AnimationPlayState = "running";
  replaceState: AnimationReplaceState = "active";
  playbackRate = 1;
  startTime: number | null = 0;
  currentTime: number | null = 0;
  timeline = { currentTime: 0 };
  finished: Promise<FakeTransition>;
  effect: { target: Element; getComputedTiming: () => { endTime: number } };
  protected done!: () => void;
  constructor(target: Element, property: string, duration: number) {
    this.transitionProperty = property;
    this.effect = { target, getComputedTiming: () => ({ endTime: duration }) };
    this.finished = new Promise((resolve) => {
      this.done = () => {
        this.playState = "finished";
        resolve(this);
      };
    });
  }
  finish() {
    this.done();
  }
  pause() {
    this.playState = "paused";
  }
  cancel() {
    this.playState = "idle";
  }
}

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

async function play(h: Awaited<ReturnType<typeof playing>>, beat: Record<string, unknown>) {
  const coordinator = new Coordinator(h.game, { end: 0, ...beat } as any);
  for (let i = 0; i < 10; i += 1) {
    await flushMicrotasks();
    coordinator.onUpdate({ deltaMS: 0 } as any);
  }
  await flushMicrotasks(10);
  await untilShown(h.overlay);
  await flushMicrotasks(20);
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
  await play(h, { text: { action: [{ text: "Narration." }] } });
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
  (doc as any).getAnimations = () => {
    const narrated = doc.querySelector(".action")?.textContent?.includes("Narration.");
    return (narrated ? [earlier, move, fade] : [earlier]).filter((t) => t.playState === "running");
  };
  await play(h, { text: { action: [{ text: "Narration." }] } });
  return { move, fade, earlier };
};

describe("the reader's reduced-motion setting and moves a line's style change starts (#2749)", () => {
  test("a move a line's style change starts ends at once, and a fade it starts still plays", async () => {
    const { move, fade, earlier } = await stageTransitions(true);
    expect(move.playState).toBe("finished");
    expect(fade.playState).toBe("running");
    expect(earlier.playState).toBe("running");
  });

  test("a move that a change in what is showing starts ends at once, and its fade still plays", async () => {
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
