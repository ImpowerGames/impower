import { describe, expect, test } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { Game } from "../../src/game/core/classes/Game";
import {
  createHarness,
  flushMicrotasks,
  type UIHarness,
} from "./harness/uiTestHarness";
import { setGlobal } from "@impower/sparkdown/test/vmReads";
import { callInStory } from "../harness/gameUnderTest";

const PRESENCE = "data-presence";

const SOURCE = `override config.ui {
  layouts_initial = { }
}

store expanded = true

override style.main {
  (>> said) {
    opacity = 1
    (@initial) { opacity = 0 }
    (@show) { transition_duration = "280ms" }
    (@hide) { opacity = 0 }
  }
}

replace layout main {
  if expanded then
    content.first.said #kind=dialogue {
      text
    }
  else
    content.second.said #kind=dialogue {
      text
    }
  end
}
`;

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    m?.method === "ui/batch" &&
    Array.isArray(m.params?.messages)
      ? wire(m.params.messages)
      : [m],
  );

const marksOf = (h: UIHarness, id: string) =>
  wire(h.messages)
    .filter(
      (m: any) =>
        (m?.method === "ui/create" || m?.method === "ui/update") &&
        m.params?.element === id &&
        m.params.attributes &&
        PRESENCE in m.params.attributes,
    )
    .map((m: any) => m.params.attributes[PRESENCE]);

const motions = (h: UIHarness) =>
  wire(h.messages)
    .filter((m: any) => m?.method === "ui/presence")
    .flatMap((m: any) => m.params.effects);

const textWrites = (h: UIHarness) =>
  wire(h.messages).filter(
    (m: any) => m?.method === "ui/write-text" && m.params?.target === "dialogue",
  );

const playing = (game: Game) => {
  game.context.system.previewing = undefined;
  game.context.system.composeBeats = true;
};

async function play(h: UIHarness, beat: Record<string, unknown>) {
  const coordinator = new Coordinator(h.game, { end: 0, ...beat } as any);
  for (let i = 0; i < 10; i += 1) {
    await flushMicrotasks(10);
    (coordinator as any)._onTick?.(100);
  }
  await flushMicrotasks(20);
}

async function collapse(h: UIHarness) {
  setGlobal(h.game.vm, "expanded", false);
  h.game.module.ui.setMotion(true);
  h.game.module.ui.refreshLayouts();
  await flushMicrotasks(10);
}

describe("a line redelivered to a layout reopened during its beat (#2787)", () => {
  test("keeps typing from the beat's start time instead of finishing at once", async () => {
    const h = createHarness(
      `layout panel {
  content #kind=action {
    text
  }
}

scene start
  Hello.
end
`,
      0,
      { reactive: true, autoOpenAll: false, beforeConnect: playing },
    );
    await h.ready;
    await play(h, { layout: [{ control: "close", name: "textbox" }] });
    h.reset();
    await play(h, {
      text: { action: [{ text: "Shown, typed." }] },
      layout: [
        { control: "close", name: "textbox" },
        { control: "open", name: "textbox" },
      ],
    });
    const [id] = h.game.module.ui.findIds("action");
    const writes = wire(h.messages).filter(
      (m: any) =>
        m?.method === "ui/write-text" &&
        m.params?.instructions?.some((e: any) => e.text === "Shown, typed."),
    );
    const first = writes[0];
    const redelivered = writes.filter((m: any) => m.params.elements?.includes(id));
    expect(first?.params.instant).toBe(false);
    expect(redelivered.length).toBeGreaterThan(0);
    for (const m of redelivered) {
      expect(m.params.instant).toBe(false);
      expect(m.params.time).toBe(first.params.time);
    }
  });
});

describe("a box remounted with its line (#2787)", () => {
  test("arrives once, as a fresh mount does, and its line is written without a second arrival", async () => {
    const h = createHarness(SOURCE, 0, {
      reactive: true,
      autoOpenAll: false,
      holdPresence: true,
      beforeConnect: playing,
    });
    await h.ready;
    await play(h, { text: { dialogue: [{ text: "Hi." }] } });
    h.releasePresence();
    await flushMicrotasks(30);
    const [first] = h.game.module.ui.findIds("dialogue");
    h.reset();
    await collapse(h);
    const [second] = h.game.module.ui.findIds("dialogue");
    expect(second).not.toBe(first);
    expect(motions(h)).toEqual([
      { element: first, presence: "hide", lifts: true, removed: true },
      { element: second, presence: "show" },
    ]);
    expect(marksOf(h, second!)).toEqual(["initial"]);
    expect(textWrites(h).map((m: any) => m.params.instructions)).toEqual([
      [{ text: "Hi." }],
    ]);
  });
});

describe("a box remounted after its line waited for its box (#2787)", () => {
  test("is rewritten with the start time the beat wait chose", async () => {
    const h = createHarness(
      `store expanded = true

function toggle()
  expanded = not expanded
end

override style.main {
  (>> said) {
    opacity = 1
    transition = "layout 280ms"
  }
}

replace layout main {
  if expanded then
    content.first.said #kind=dialogue {
      text
    }
  else
    content.second.said #kind=dialogue {
      text
    }
  end
}
`,
      0,
      { reactive: true, autoOpenAll: false, holdWords: true, beforeConnect: playing },
    );
    await h.ready;
    let now = 0;
    h.game.context.system.now = () => now;
    await play(h, {
      text: { dialogue: [..."slow typing"].map((text, i) => ({ text, after: i * 0.05 })) },
    });
    expect(h.heldWords()).toHaveLength(1);
    now = 400;
    h.releaseWords({ resize: 400 });
    await flushMicrotasks(80);
    const typed = () =>
      wire(h.messages).filter(
        (m: any) =>
          m?.method === "ui/write-text" &&
          m.params.instructions.length > 0 &&
          !m.params.instant &&
          !m.params.held,
      );
    const [first] = h.startedTexts("dialogue");
    expect(first?.at).toBeGreaterThanOrEqual(400);
    h.reset();
    callInStory(h.game, "toggle");
    h.game.module.ui.refreshLayouts();
    await flushMicrotasks(40);
    const again = typed().at(-1);
    expect(again?.params.time).toBe(first!.at);
  });
});