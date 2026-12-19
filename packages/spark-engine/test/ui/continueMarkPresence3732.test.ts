import { describe, expect, test } from "vitest";
import { VisualNovelPresenter } from "../../src/game/core/classes/presenters/VisualNovelPresenter";
import { presenceLooks } from "../../src/game/core/utils/presenceStyleBlocks";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";
import { coordinator, press, tick } from "./harness/reactiveDrivers";
import { wire } from "./harness/wireMessages";

const BASE_SOURCE = `define config.ui {
  layouts_initial = { "textbox" }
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
  First line.
  Second line.
end
`;

const HIDE_MOTION_SOURCE = `define config.ui {
  layouts_initial = { "textbox" }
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

define style.continuemark {
  (@initial) {
    opacity = 0
  }
  (@show) {
    transition = "opacity 0.2s linear"
  }
  (@hide) {
    opacity = 0
    transition = "opacity 0.15s linear"
  }
}

scene start
  First line.
  Second line.
end
`;

const AUTO_AND_END_SOURCE = `define config.ui {
  layouts_initial = { "textbox" }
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

scene start
  First line. >>
  Final line.
end
`;

async function createPlayingHarness(source: string): Promise<UIHarness> {
  const h = createHarness(source, 0, {
    reactive: true,
    autoOpenAll: false,
    beforeConnect: (game: any) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.module.ui.setMotion(true);
  return h;
}

function continuemarkUpdates(h: UIHarness): any[] {
  const ids = new Set(h.game.module.ui.findIds("continuemark"));
  return wire(h.messages).filter(
    (m: any) =>
      m?.method === "ui/update" && ids.has(m.params?.element),
  );
}

function continuemarkPresenceMessages(h: UIHarness): Array<{ element: string; presence: string }> {
  const ids = new Set(h.game.module.ui.findIds("continuemark"));
  return wire(h.messages)
    .filter((m: any) => m?.method === "ui/presence")
    .flatMap((m: any) => (m.params?.effects ?? []).filter((e: any) => ids.has(e.element)));
}

function lastAttribute(updates: any[], name: string): string | null | undefined {
  let value: string | null | undefined = undefined;
  for (const m of updates) {
    if (m.params?.attributes && name in m.params.attributes) {
      value = m.params.attributes[name];
    }
  }
  return value;
}

function inlineStyleKeys(updates: any[]): Set<string> {
  const keys = new Set<string>();
  for (const m of updates) {
    if (m.params?.style) {
      for (const k of Object.keys(m.params.style)) {
        keys.add(k);
      }
    }
  }
  return keys;
}

describe("continuemark presence lifecycle (#3732)", () => {
  test("typing puts continuemark in data-presence=initial with no inline opacity, transition, or animation-play-state, and finish emits show", async () => {
    const h = await createPlayingHarness(BASE_SOURCE);
    h.reset();

    const presenter = new VisualNovelPresenter(
      h.game,
      {
        end: 0,
        text: { dialogue: [{ text: "First line." }] },
        layout: { dialogue: [{ control: "open", name: "dialogue" }] },
      } as any,
      { beat: 1, instant: false, stage: true, choose: () => {} },
    );
    presenter.present(0);
    await flushMicrotasks(30);

    const typingUpdates = continuemarkUpdates(h);
    const typingKeys = inlineStyleKeys(typingUpdates);
    expect(typingKeys.has("opacity")).toBe(false);
    expect(typingKeys.has("transition")).toBe(false);
    expect(typingKeys.has("animation-play-state")).toBe(false);
    expect(lastAttribute(typingUpdates, "data-presence")).toBe("initial");
    expect(continuemarkPresenceMessages(h)).toEqual([]);

    h.reset();
    presenter.finish();
    await flushMicrotasks(30);

    const finishUpdates = continuemarkUpdates(h);
    const finishKeys = inlineStyleKeys(finishUpdates);
    expect(finishKeys.has("opacity")).toBe(false);
    expect(finishKeys.has("transition")).toBe(false);
    expect(finishKeys.has("animation-play-state")).toBe(false);
    expect(continuemarkPresenceMessages(h).map((e) => e.presence)).toEqual(["show"]);
    expect((h.game.module.ui as any)._state.attributes?.continuemark?.["data-presence"]).toBeUndefined();
  });

  test("instant presentation settles continuemark directly without emitting show presence", async () => {
    const h = await createPlayingHarness(BASE_SOURCE);
    h.reset();

    const presenter = new VisualNovelPresenter(
      h.game,
      {
        end: 0,
        text: { dialogue: [{ text: "Settled line." }] },
        layout: { dialogue: [{ control: "open", name: "dialogue" }] },
      } as any,
      { beat: 1, instant: true, stage: true, choose: () => {} },
    );
    presenter.present(0);
    await flushMicrotasks(30);

    const updates = continuemarkUpdates(h);
    const keys = inlineStyleKeys(updates);
    expect(keys.has("opacity")).toBe(false);
    expect(keys.has("transition")).toBe(false);
    expect(keys.has("animation-play-state")).toBe(false);
    expect(lastAttribute(updates, "data-presence")).toBeNull();
    expect(continuemarkPresenceMessages(h)).toEqual([]);
  });

  test("auto-advance beats and story endings hide continuemark with display none and data-presence initial", async () => {
    const h = await createPlayingHarness(AUTO_AND_END_SOURCE);
    h.reset();

    const autoPresenter = new VisualNovelPresenter(
      h.game,
      {
        end: 0,
        auto: true,
        text: { dialogue: [{ text: "Auto line." }] },
        layout: { dialogue: [{ control: "open", name: "dialogue" }] },
      } as any,
      { beat: 1, instant: false, stage: true, choose: () => {} },
    );
    autoPresenter.present(0);
    await flushMicrotasks(30);

    expect((h.game.module.ui as any)._state.style?.continuemark?.display).toBe("none");
    expect((h.game.module.ui as any)._state.attributes?.continuemark?.["data-presence"]).toBe("initial");

    h.reset();
    (h.game as any).endStory("fin");
    await flushMicrotasks(20);

    expect((h.game.module.ui as any)._state.style?.continuemark?.display).toBe("none");
    expect((h.game.module.ui as any)._state.attributes?.continuemark?.["data-presence"]).toBe("initial");
  });

  test("finite @hide plays asynchronously on next beat typing and resets to initial, or cancels to initial on finish", async () => {
    const h = await createPlayingHarness(HIDE_MOTION_SOURCE);

    const first = new VisualNovelPresenter(
      h.game,
      {
        end: 0,
        text: { dialogue: [{ text: "First line." }] },
        layout: { dialogue: [{ control: "open", name: "dialogue" }] },
      } as any,
      { beat: 1, instant: false, stage: true, choose: () => {} },
    );
    first.present(0);
    await flushMicrotasks(20);
    first.finish();
    await flushMicrotasks(20);

    h.reset();
    const second = new VisualNovelPresenter(
      h.game,
      {
        end: 1,
        text: { dialogue: [{ text: "Second line." }] },
      } as any,
      { beat: 2, instant: false, stage: true, choose: () => {} },
    );
    second.present(0);
    await flushMicrotasks(30);

    expect(continuemarkPresenceMessages(h).map((e) => e.presence)).toEqual(["hide"]);
    expect(lastAttribute(continuemarkUpdates(h), "data-presence")).toBe("initial");
  });

  test("layout swap mid-typing keeps continuemark in data-presence=initial until finish()", async () => {
    const h = await createPlayingHarness(BASE_SOURCE);

    const first = new VisualNovelPresenter(
      h.game,
      {
        end: 0,
        text: { dialogue: [{ text: "Dialogue first." }] },
        layout: { dialogue: [{ control: "open", name: "dialogue" }] },
      } as any,
      { beat: 1, instant: false, stage: true, choose: () => {} },
    );
    first.present(0);
    await flushMicrotasks(20);
    first.finish();
    await flushMicrotasks(20);

    h.reset();
    const second = new VisualNovelPresenter(
      h.game,
      {
        end: 2,
        text: { action: [{ text: "Long action line." }] },
        layout: {
          action: [
            { control: "close", name: "dialogue" },
            { control: "open", name: "action" },
          ],
        },
      } as any,
      { beat: 2, instant: false, stage: true, choose: () => {} },
    );
    second.present(0);
    await flushMicrotasks(30);

    expect((h.game.module.ui as any)._state.attributes?.continuemark?.["data-presence"]).toBe("initial");
    expect(continuemarkPresenceMessages(h)).toEqual([]);

    h.reset();
    second.finish();
    await flushMicrotasks(20);
    expect(continuemarkPresenceMessages(h).map((e) => e.presence)).toEqual(["show"]);
  });

  test("click-to-skip calls finish() and emits show, and advancing during show is never blocked", async () => {
    const h = createHarness(
      `define typewriter.action {\n  letter_pause = 0.05\n}\n${BASE_SOURCE}`,
      0,
      {
        reactive: true,
        autoOpenAll: false,
        holdPresence: true,
        beforeConnect: (game: any) => {
          game.context.system.previewing = undefined;
          game.context.system.composeBeats = true;
        },
      },
    );
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.context.system.previewing = undefined;
    h.game.start();
    await flushMicrotasks(20);
    await tick(h, 16);

    expect(coordinator(h)).toBeDefined();
    expect(coordinator(h)._finishedExecution).toBe(false);
    expect(continuemarkPresenceMessages(h)).toEqual([]);

    h.reset();
    await press(h, 30);
    await flushMicrotasks(30);
    expect(continuemarkPresenceMessages(h).map((e) => e.presence)).toEqual(["show"]);

    h.reset();
    await press(h, 30);
    await tick(h, 16, 30);
    expect(lastAttribute(continuemarkUpdates(h), "data-presence")).toBe("initial");
  });

  test("builtins style.continuemark presence blocks do not make built-in layouts report layout-level presenceLooks", async () => {
    const h = await createPlayingHarness(BASE_SOURCE);
    const sparkle = h.game.program?.sparkle;
    const styles = h.game.context["style"] as Record<string, unknown>;
    for (const layout of ["dialogue", "action", "exchange", "choices", "main"]) {
      expect(presenceLooks(sparkle, styles, { layout }), layout).toMatchObject({ show: false, hide: false });
    }
  });
});
