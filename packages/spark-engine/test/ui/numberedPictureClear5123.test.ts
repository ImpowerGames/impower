import { describe, expect, test, vi } from "vitest";
import { next, scene, start, ui } from "./harness/showings";

vi.setConfig({ testTimeout: 60_000 });

const story = (lines: readonly string[]) => `define image.NIGHT {
  src = "https://example.com/night.png"
}
define image.DAY {
  src = "https://example.com/day.png"
}
layout hud {
  left { box #clear { image } }
  right { box #clear { image } }
}
override style.stage {
  (@showing(box)) { image = "NIGHT" }
}
${scene(...lines)}`;

const read = async (lines: readonly string[]) => {
  const h = await start(story(lines));
  const seen: { saved: string[]; play: boolean; search: boolean }[] = [];
  for (let beat = 0; beat < lines.length; beat += 1) {
    if (beat > 0) {
      await next(h);
    }
    const truth = (): boolean => ui(h).styleImages.styleConditionTruth()["showing:box"];
    const play = truth();
    h.game.context.system.simulating = "start";
    const search = truth();
    h.game.context.system.simulating = undefined;
    seen.push({ saved: Object.keys(ui(h).parts.stateStore.state.image ?? {}), play, search });
  }
  return seen;
};

const empty = { saved: [], play: false, search: false };

describe("a plain `#clear` empties a picture shown by number in the saved state too (I-5123)", () => {
  test.each(["box#0", "box#1"])("%s", async (target) => {
    expect(await read(["[[open hud]] One.", `[[show ${target} NIGHT]] Two.`, "Three.", "Four."])).toEqual([
      empty,
      { saved: [target], play: true, search: true },
      empty,
      empty,
    ]);
  });

  test("both numbers, once a line shows neither", async () => {
    expect(await read(["[[open hud]] One.", "[[show box#1 NIGHT]] Two.", "[[show box#0 DAY]] Three.", "Four."])).toEqual([
      empty,
      { saved: ["box#1"], play: true, search: true },
      { saved: ["box#1", "box#0"], play: true, search: true },
      empty,
    ]);
  });
});
