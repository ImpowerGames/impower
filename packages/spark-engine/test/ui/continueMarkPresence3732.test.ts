import { describe, expect, test } from "vitest";
import { VisualNovelPresenter } from "../../src/game/core/classes/presenters/VisualNovelPresenter";
import { presenceLooks } from "../../src/game/core/utils/presenceStyleBlocks";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";
import { coordinator, press, tick } from "./harness/reactiveDrivers";
import { wire } from "./harness/wireMessages";

const BASE_SOURCE = `define config.ui {
  layouts_initial = { }
}

replace layout textbox {
  talkbox {
    slot { dialogue | action | title | heading | transitional | exchange }
    continuemark { text "▼" }
  }
}

replace layout dialogue {
  content #clear { text }
}

replace layout action {
  content #clear { text }
}

scene start
  First line.
  Second line.
end
`;

const HIDE_MOTION = `  (@initial) {
    opacity = 0
  }
  (@show) {
    transition = "opacity 0.2s linear"
  }
  (@hide) {
    opacity = 0
    transition = "opacity 0.15s linear"
  }`;

const hideMotionSource = (style: string) => `define config.ui {
  layouts_initial = { }
}

replace layout textbox {
  talkbox {
    slot { dialogue | action | title | heading | transitional | exchange }
    continuemark { text "▼" }
  }
}

replace layout dialogue {
  content #clear { text }
}

${style}

scene start
  First line.
  Second line.
end
`;

const HIDE_MOTION_SOURCES = [
  ["in a style of its own", hideMotionSource(`override style.textbox {
  (>> continuemark) {
  ${HIDE_MOTION}
  }
}`)],
  ["inside the text box's style", hideMotionSource(`override style.textbox {
  (>> continuemark) {
${HIDE_MOTION}
  }
}`)],
] as const;

const AUTO_AND_END_SOURCE = `define config.ui {
  layouts_initial = { }
}

replace layout textbox {
  talkbox {
    slot { dialogue | action | title | heading | transitional | exchange }
    continuemark { text "▼" }
  }
}

replace layout dialogue {
  content #clear { text }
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
        layout: [{ control: "open", name: "dialogue" }],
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
        layout: [{ control: "open", name: "dialogue" }],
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
        layout: [{ control: "open", name: "dialogue" }],
      } as any,
      { beat: 1, instant: false, stage: true, choose: () => {} },
    );
    autoPresenter.present(0);
    await flushMicrotasks(30);

    expect((h.game.module.ui as any)._state.style?.continuemark?.display).toBe("none");
    expect((h.game.module.ui as any)._state.attributes?.continuemark?.["data-presence"]).toBe("initial");

    h.reset();
    (h.game as any)._beats.endStory("fin");
    await flushMicrotasks(20);

    expect((h.game.module.ui as any)._state.style?.continuemark?.display).toBe("none");
    expect((h.game.module.ui as any)._state.attributes?.continuemark?.["data-presence"]).toBe("initial");
  });

  test.each(HIDE_MOTION_SOURCES)("finite @hide plays asynchronously on next beat typing and resets to initial, or cancels to initial on finish, written %s", async (_where, source) => {
    const h1 = createHarness(source, 0, {
      reactive: true,
      autoOpenAll: false,
      holdPresence: true,
      beforeConnect: (game: any) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
      },
    });
    await h1.ready;
    expect(h1.errors).toEqual([]);
    h1.game.module.ui.setMotion(true);

    const first = new VisualNovelPresenter(
      h1.game,
      {
        end: 0,
        text: { dialogue: [{ text: "First line." }] },
        layout: [{ control: "open", name: "dialogue" }],
      } as any,
      { beat: 1, instant: false, stage: true, choose: () => {} },
    );
    first.present(0);
    await flushMicrotasks(20);
    first.finish();
    await flushMicrotasks(20);
    h1.releasePresence();
    await flushMicrotasks(20);

    h1.reset();
    const second = new VisualNovelPresenter(
      h1.game,
      {
        end: 1,
        text: { dialogue: [{ text: "Second line." }] },
      } as any,
      { beat: 2, instant: false, stage: true, choose: () => {} },
    );
    second.present(0);
    await flushMicrotasks(30);

    expect(continuemarkPresenceMessages(h1).map((e) => e.presence)).toEqual(["hide"]);
    expect(lastAttribute(continuemarkUpdates(h1), "data-presence")).toBeUndefined();

    h1.releasePresence();
    await flushMicrotasks(30);
    expect(lastAttribute(continuemarkUpdates(h1), "data-presence")).toBe("initial");

    const h2 = createHarness(source, 0, {
      reactive: true,
      autoOpenAll: false,
      holdPresence: true,
      beforeConnect: (game: any) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
      },
    });
    await h2.ready;
    h2.game.module.ui.setMotion(true);

    const b1 = new VisualNovelPresenter(
      h2.game,
      {
        end: 0,
        text: { dialogue: [{ text: "First line." }] },
        layout: [{ control: "open", name: "dialogue" }],
      } as any,
      { beat: 1, instant: false, stage: true, choose: () => {} },
    );
    b1.present(0);
    await flushMicrotasks(20);
    b1.finish();
    await flushMicrotasks(20);
    h2.releasePresence();
    await flushMicrotasks(20);

    h2.reset();
    const b2 = new VisualNovelPresenter(
      h2.game,
      {
        end: 1,
        text: { dialogue: [{ text: "Second line." }] },
      } as any,
      { beat: 2, instant: false, stage: true, choose: () => {} },
    );
    b2.present(0);
    await flushMicrotasks(30);
    expect(continuemarkPresenceMessages(h2).map((e) => e.presence)).toEqual(["hide"]);

    const updatesBeforeCancel = continuemarkUpdates(h2).length;
    b2.finish();
    await flushMicrotasks(30);
    expect(continuemarkPresenceMessages(h2).map((e) => e.presence)).toEqual(["hide", "show"]);
    expect(lastAttribute(continuemarkUpdates(h2).slice(updatesBeforeCancel), "data-presence")).toBe("initial");

    const updatesAfterFinish = continuemarkUpdates(h2).length;
    h2.releasePresence();
    await flushMicrotasks(30);
    expect(lastAttribute(continuemarkUpdates(h2).slice(updatesAfterFinish), "data-presence")).toBeUndefined();
  });

  test("hide motion detection handles multi-value zero durations, transition_property none, scoped transitions, and class styles", async () => {
    const runHideCheck = async (styleDecl: string, boxMark = 'continuemark { text "▼" }') => {
      const source = `${BASE_SOURCE.replace('continuemark { text "▼" }', boxMark)}

${styleDecl}
`;
      const h = await createPlayingHarness(source);
      const first = new VisualNovelPresenter(
        h.game,
        {
          end: 0,
          text: { dialogue: [{ text: "First." }] },
          layout: [{ control: "open", name: "dialogue" }],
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
          text: { dialogue: [{ text: "Second." }] },
          layout: [{ control: "open", name: "dialogue" }],
        } as any,
        { beat: 2, instant: false, stage: true, choose: () => {} },
      );
      second.present(0);
      await flushMicrotasks(20);
      return continuemarkPresenceMessages(h).map((e) => e.presence);
    };

    expect(
      await runHideCheck(`override style.textbox {
  (>> continuemark) {
    (@hide) {
      opacity = 0
      transition_duration = "0s, 0s"
    }
  }
}`),
    ).toEqual([]);

    expect(
      await runHideCheck(`override style.textbox {
  (>> continuemark) {
    transition = "opacity 0.2s"
    (@hide) {
      opacity = 0
      transition_property = "none"
    }
  }
}`),
    ).toEqual([]);

    expect(
      await runHideCheck(`override style.textbox {
  (>> continuemark) {
    (@showing(dialogue)) {
      transition = "opacity 0.2s"
      (@hide) {
        opacity = 0
      }
    }
  }
}`),
    ).toEqual(["hide"]);

    expect(
      await runHideCheck(
        `override style.textbox {
  (>> dog_ear) {
    (@hide) {
      scale = "0"
      transition = "scale 0.2s"
    }
  }
}`,
        'continuemark.dog_ear { text "▼" }',
      ),
    ).toEqual(["hide"]);

    expect(
      await runHideCheck(`override style.textbox {
  (>> continuemark) {
    (@hide) {
      scale = "0"
      transition = "scale 0s cubic-bezier(0.25, 0.46, 0.45, 0.94)"
    }
  }
}`),
    ).toEqual([]);

    expect(
      await runHideCheck(`override style.textbox {
  (>> continuemark) {
    (@hide) {
      opacity = 0
      transition = "opacity"
    }
  }
}`),
    ).toEqual([]);

    expect(
      await runHideCheck(`override style.textbox {
  (>> continuemark) {
    (@hide) {
      opacity = 0
      animation = "0.5s bounce, 1s infinite glow"
    }
  }
}`),
    ).toEqual(["hide"]);

    expect(
      await runHideCheck(`override style.textbox {
  (>> continuemark) {
    (@hide) {
      opacity = 0
      animation = "0.5s bounce"
      animation_iteration_count = "infinite"
    }
  }
}`),
    ).toEqual([]);

    expect(
      await runHideCheck(`override style.textbox {
  (>> continuemark) {
    (@hide) {
      opacity = 0
      animation = "0.5s bounce"
      animation_duration = "0s"
    }
  }
}`),
    ).toEqual([]);

    expect(
      await runHideCheck(`override style.textbox {
  (>> continuemark) {
    (@hide) {
      opacity = 0
      animation_name = "bounce, glow"
      animation_duration = "0.5s, 0s"
      animation_iteration_count = "infinite, 1"
    }
  }
}`),
    ).toEqual([]);

    expect(
      await runHideCheck(`override style.textbox {
  (>> continuemark) {
    (@hide) {
      opacity = 0
      animation_name = "bounce"
      animation_duration = "0s, 0.5s"
    }
  }
}`),
    ).toEqual([]);

    expect(
      await runHideCheck(`override style.textbox {
  (>> continuemark) {
    transition_property = "none"
    (@hide) {
      opacity = 0
      transition_duration = "0.2s"
    }
  }
}`),
    ).toEqual([]);

    expect(
      await runHideCheck(`override style.textbox {
  (>> continuemark) {
    (@hide) {
      opacity = 0
      animation = "0.5s bounce"
      animation_iterations = "infinite"
    }
  }
}`),
    ).toEqual([]);

    expect(
      await runHideCheck(`override style.textbox {
  (>> continuemark) {
    (@hide) {
      opacity = 0
      animation = "0.5s bounce"
      iterations = "infinite"
    }
  }
}`),
    ).toEqual([]);

    expect(
      await runHideCheck(`override style.textbox {
  (>> continuemark) {
    transition = "0s"
    (@hide) {
      opacity = 0
      transition_duration = "0.2s"
    }
  }
}`),
    ).toEqual(["hide"]);

    expect(
      await runHideCheck(`override style.textbox {
  (>> continuemark) {
    (@hide) {
      opacity = 0
      animation_iteration_count = "infinite"
      animation = "0.5s bounce"
    }
  }
}`),
    ).toEqual(["hide"]);

    expect(
      await runHideCheck(`override style.textbox {
  (>> continuemark) {
    (@hide) {
      opacity = 0
      transition_property = "none"
      transition = "opacity 0.2s"
    }
  }
}`),
    ).toEqual(["hide"]);

    expect(
      await runHideCheck(`override style.textbox {
  (>> continuemark) {
    (@hide) {
      opacity = 0
      transition_property = "none, opacity"
      transition_duration = "0.5s, 0s"
    }
  }
}`),
    ).toEqual([]);

    expect(
      await runHideCheck(`override style.textbox {
  (>> continuemark) {
    (@hide) {
      opacity = 0
      transition_property = "opacity"
      transition_duration = "0s, 0.5s"
    }
  }
}`),
    ).toEqual([]);

    expect(
      await runHideCheck(`override style.textbox {
  (>> continuemark) {
    (@hide) {
      opacity = 0
      animation = "0.5s bounce"
      animation_iteration_count = "0"
    }
  }
}`),
    ).toEqual([]);
  });

  test("layout swap mid-typing keeps continuemark in data-presence=initial until finish()", async () => {
    const h = await createPlayingHarness(BASE_SOURCE);

    const first = new VisualNovelPresenter(
      h.game,
      {
        end: 0,
        text: { dialogue: [{ text: "Dialogue first." }] },
        layout: [{ control: "open", name: "dialogue" }],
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
        layout: [
          { control: "close", name: "dialogue" },
          { control: "open", name: "action" },
        ],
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
    const sent = wire(h.messages);
    const writeTextIdx = sent.findIndex((m: any) => m?.method === "ui/write-text");
    const showPresenceIdx = sent.findIndex(
      (m: any) =>
        m?.method === "ui/presence" &&
        m.params?.effects?.some((e: any) => e.presence === "show"),
    );
    expect(writeTextIdx).toBeGreaterThanOrEqual(0);
    expect(showPresenceIdx).toBeGreaterThan(writeTextIdx);

    h.reset();
    await press(h, 30);
    await tick(h, 16, 30);
    expect(lastAttribute(continuemarkUpdates(h), "data-presence")).toBe("initial");

    h.reset();
    (coordinator(h) as any)._still = true;
    h.game.module.ui.setMotion(false, true);
    await press(h, 30);
    await flushMicrotasks(30);
    expect(continuemarkPresenceMessages(h)).toEqual([]);
    expect(lastAttribute(continuemarkUpdates(h), "data-presence")).toBeNull();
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
