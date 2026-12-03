import { describe, expect, test } from "vitest";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const SOURCE = `define ada as character with
  name = "ADA"
end

define landscape as image with
  src = "https://example.com/landscape.png"
end

define ui as config with
  layouts_initial = { "textbox" }
end

screen textbox {
  frame {
    picture { image }
    slot
  }
}

layout dialogue in textbox {
  dialogue #clear { text }
}

scene start
  [[show picture landscape]]
  ADA: Ready.
  [[animate picture with shake]] ADA: This line still has words to reveal when the next click arrives.
  ADA: Done. >
end
`;

const settle = async (h: ReturnType<typeof createHarness>) => {
  for (let i = 0; i < 5; i += 1) {
    h.game.update({ deltaMS: 10000 } as any);
    await flushMicrotasks(30);
  }
};

const pictureRecords = (h: ReturnType<typeof createHarness>) =>
  structuredClone((h.game.module.ui as any).state.image?.picture ?? []);

const animates = (records: any[]) => records.filter((r) => r.control === "animate");

describe("resuming a save keeps the saved picture records (#3136)", () => {
  test("a resume records the shown beat's picture animation once", async () => {
    const original = createHarness(SOURCE);
    await original.ready;
    expect(original.errors).toEqual([]);
    original.game.context.system.previewing = undefined;
    original.game.start();
    await settle(original);
    original.game.clickedToContinue();
    await settle(original);
    const saved = pictureRecords(original);
    expect(animates(saved)).toHaveLength(1);
    const save = original.game.saveHere()!.data;
    expect(JSON.parse(save).shown).toBeDefined();

    const resumed = createHarness(SOURCE, 0, {
      beforeConnect: (game) => {
        expect(game.loadToResume(save)).toBe(true);
      },
    });
    await resumed.ready;
    resumed.game.context.system.previewing = undefined;
    resumed.game.start();
    await settle(resumed);
    expect(pictureRecords(resumed)).toEqual(saved);

    const again = resumed.game.saveHere()!.data;
    expect(JSON.parse(again).modules.ui.image).toEqual(JSON.parse(save).modules.ui.image);
  });

  test("switching the display mode redraws the shown beat without recording it again", async () => {
    const h = createHarness(SOURCE);
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.context.system.previewing = undefined;
    h.game.start();
    await settle(h);
    h.game.clickedToContinue();
    await settle(h);
    const before = pictureRecords(h);
    expect(animates(before)).toHaveLength(1);
    expect(h.game.setStartingDisplayMode("textstream")).toBe(true);
    await settle(h);
    expect(h.game.setStartingDisplayMode("textbox")).toBe(true);
    await settle(h);
    expect(pictureRecords(h)).toEqual(before);
  });

  test("playing on after a resume records the next animation once", async () => {
    const original = createHarness(SOURCE);
    await original.ready;
    original.game.context.system.previewing = undefined;
    original.game.start();
    await settle(original);
    const save = original.game.saveHere()!.data;
    expect(animates(pictureRecords(original))).toHaveLength(0);

    const resumed = createHarness(SOURCE, 0, {
      beforeConnect: (game) => {
        expect(game.loadToResume(save)).toBe(true);
      },
    });
    await resumed.ready;
    resumed.game.context.system.previewing = undefined;
    resumed.game.start();
    await settle(resumed);
    expect(animates(pictureRecords(resumed))).toHaveLength(0);
    resumed.game.clickedToContinue();
    await settle(resumed);
    expect(animates(pictureRecords(resumed))).toHaveLength(1);
  });
});
