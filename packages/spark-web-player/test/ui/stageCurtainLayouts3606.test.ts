import { partsOf } from "@impower/spark-engine/test/harness/markedParts";
import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { animations, TimedAnimation, TimedEffect, timeline } from "./timedAnimation";

const source = `define image.P {
  src = "https://example.com/p.png"
}
replace layout main {
  row.hud {
    text "Health"
  }
}
scene start
  [[show portrait P]]
  Ready.
end
`;

async function play(line: string, target: string) {
  const h = createDOMHarness(source, 0, { reactive: true });
  await h.ready;
  h.jumpTo("start");
  await h.display(h.nextBeat()!, true);
  await flushMicrotasks(30);
  h.game.context.system.previewing = undefined;
  timeline.currentTime = 100;
  animations.length = 0;
  (globalThis as any).Animation = TimedAnimation;
  (globalThis as any).KeyframeEffect = TimedEffect;
  Object.defineProperty(document, "timeline", { configurable: true, value: timeline });
  h.ui.morphs?.configure({ requestFrame: () => 0, cancelFrame: () => {} });
  const beat = h.game.module.interpreter.parse(partsOf(line), "main", {} as any);
  void h.game.module.ui.image.write(target, beat.image![target]!, false);
  for (let i = 0; i < 10; i += 1) {
    await flushMicrotasks(10);
    (h.ui as any).flushPendingBatch();
  }
  return (selector: string) =>
    animations
      .filter((a) => a.effect.target === h.overlay.querySelector(selector) && Number(a.effect.timing.duration) > 0)
      .map((a) => a.effect.timing.duration);
}

describe("motions with a story's own `main` (I-3606)", () => {
  test("a transition's `screen` part plays in `curtain`", async () => {
    const moving = await play("[[animate portrait P using screenflash over 1s]]", "portrait");
    expect(moving(".layouts > .curtain > .screen")).toEqual([1000]);
  });

  test("`[[animate stage …]]` moves the layout that holds the pictures", async () => {
    const moving = await play("[[animate stage with shake over 2s once]]", "stage");
    expect(moving(".layouts > .stage")).toEqual([2000]);
  });
});
