import { describe, expect, test } from "vitest";
import { VisualNovelPresenter } from "../../src/game/core/classes/presenters/VisualNovelPresenter";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const SOURCE = `define config.ui {
  layouts_initial = { }
}

define font.fancy {
  src = "https://example.com/fancy.woff2"
}

define style.action {
  font_family = "fancy"
}

replace layout textbox {
  textbox {
    slot { dialogue | action | title | heading | transitional | exchange }
    continuemark { text "▼" }
  }
}

replace layout dialogue {
  dialogue #clear { text }
}

replace layout action {
  action #clear { text }
}

scene start
  Hello.
end
`;

function continuemarkPresence(h: UIHarness): string | null | undefined {
  return (h.game.module.ui as any)._state.attributes?.continuemark?.["data-presence"];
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
    expect(continuemarkPresence(h)).toBe("initial");

    second.finish();
    await flushMicrotasks(10);

    expect(continuemarkPresence(h)).toBeUndefined();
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
    expect(continuemarkPresence(h)).toBeUndefined();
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
    expect(continuemarkPresence(h)).toBeUndefined();
  });
});
