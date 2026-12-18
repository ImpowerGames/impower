import { describe, expect, test } from "vitest";
import { VisualNovelPresenter } from "../../src/game/core/classes/presenters/VisualNovelPresenter";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const SOURCE = `define config.ui {
  layouts_initial = { "textbox" }
}

define font.fancy {
  src = "https://example.com/fancy.woff2"
}

define style.action {
  font_family = "fancy"
}

screen textbox {
  textbox {
    slot
    continuemark { text "▼" }
  }
}

layout dialogue in textbox {
  dialogue #clear { text }
}

layout action in textbox {
  action #clear { text }
}

scene start
  Hello.
end
`;

function continuemarkStyle(h: UIHarness): Record<string, string | null> {
  return (h.game.module.ui as any)._state.style?.continuemark ?? {};
}

async function createPlayingHarness(): Promise<UIHarness> {
  const h = createHarness(SOURCE, 0, {
    reactive: true,
    autoOpenAll: false,
    beforeConnect: (game: any) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  return h;
}

describe("continuemark stays hidden during typing across layout switches (#3710)", () => {
  test("non-instant layout switch keeps continuemark hidden until finish() runs", async () => {
    const h = await createPlayingHarness();

    const first = new VisualNovelPresenter(
      h.game,
      {
        end: 0,
        text: { dialogue: [{ text: "A dialogue line first." }] },
        layout: { dialogue: [{ control: "open", name: "dialogue" }] },
      } as any,
      { beat: 1, instant: false, stage: true, choose: () => {} },
    );
    first.present(0);
    await flushMicrotasks(30);
    first.finish();
    await flushMicrotasks(10);

    const second = new VisualNovelPresenter(
      h.game,
      {
        end: 2,
        text: {
          action: [
            { text: "Then a long action line that takes more than a second to type out." },
          ],
        },
        layout: {
          action: [
            { control: "close", name: "dialogue" },
            { control: "open", name: "action" },
          ],
        },
      } as any,
      { beat: 1, instant: false, stage: true, choose: () => {} },
    );
    second.present(0);
    await flushMicrotasks(30);

    expect(h.game.module.ui.findIds("action").length).toBeGreaterThan(0);
    const midTyping = continuemarkStyle(h);
    expect(midTyping["opacity"]).toBe("0");
    expect(midTyping["animation-play-state"]).toBe("paused");

    second.finish();
    await flushMicrotasks(10);

    const finished = continuemarkStyle(h);
    expect(finished["opacity"]).toBe("1");
    expect(finished["animation-play-state"]).toBe("running");
  });

  test("instant layout switch reveals continuemark immediately after layouts settle", async () => {
    const h = await createPlayingHarness();

    const first = new VisualNovelPresenter(
      h.game,
      {
        end: 0,
        text: { dialogue: [{ text: "A dialogue line first." }] },
        layout: { dialogue: [{ control: "open", name: "dialogue" }] },
      } as any,
      { beat: 1, instant: true, stage: true, choose: () => {} },
    );
    first.present(0);
    await flushMicrotasks(30);

    const second = new VisualNovelPresenter(
      h.game,
      {
        end: 2,
        text: {
          action: [
            { text: "Then a long action line that takes more than a second to type out." },
          ],
        },
        layout: {
          action: [
            { control: "close", name: "dialogue" },
            { control: "open", name: "action" },
          ],
        },
      } as any,
      { beat: 1, instant: true, stage: true, choose: () => {} },
    );
    second.present(0);
    await flushMicrotasks(30);

    expect(h.game.module.ui.findIds("action").length).toBeGreaterThan(0);
    const style = continuemarkStyle(h);
    expect(style["opacity"]).toBe("1");
    expect(style["animation-play-state"]).toBe("running");
  });

  test("finish() called before layouts settle keeps continuemark visible after redelivery", async () => {
    const h = await createPlayingHarness();

    const first = new VisualNovelPresenter(
      h.game,
      {
        end: 0,
        text: { dialogue: [{ text: "A dialogue line first." }] },
        layout: { dialogue: [{ control: "open", name: "dialogue" }] },
      } as any,
      { beat: 1, instant: false, stage: true, choose: () => {} },
    );
    first.present(0);
    await flushMicrotasks(30);
    first.finish();

    const second = new VisualNovelPresenter(
      h.game,
      {
        end: 0,
        text: { action: [{ text: "Short." }] },
        layout: {
          action: [
            { control: "close", name: "dialogue" },
            { control: "open", name: "action" },
          ],
        },
      } as any,
      { beat: 1, instant: false, stage: true, choose: () => {} },
    );
    second.present(0);
    second.finish();
    await flushMicrotasks(30);

    expect(h.game.module.ui.findIds("action").length).toBeGreaterThan(0);
    const style = continuemarkStyle(h);
    expect(style["opacity"]).toBe("1");
    expect(style["animation-play-state"]).toBe("running");
  });
});
