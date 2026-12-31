import { describe, expect, test } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { Game } from "../../src/game/core/classes/Game";
import {
  createHarness,
  flushMicrotasks,
  type UIHarness,
} from "./harness/uiTestHarness";
import { setGlobal } from "@impower/sparkdown/test/vmReads";

const SOURCE = `override config.ui {
  layouts_initial = { main }
}

define image.SEAL {
  src = "https://example.com/seal.png"
}

store flag = true

replace layout main {
  if flag then
    ribbon {
      image
    }
    note {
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

const writes = (h: UIHarness, method: string, target: string) =>
  wire(h.messages).filter(
    (m: any) => m?.method === method && m.params?.target === target,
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

async function setFlag(h: UIHarness, value: boolean) {
  setGlobal(h.game.vm, "flag", value);
  h.game.module.ui.refreshLayouts();
  await flushMicrotasks(20);
}

describe("an element rebuilt by an if change in Play (#3567)", () => {
  test("gets its picture back as well as its text", async () => {
    const h = createHarness(SOURCE, 0, {
      reactive: true,
      autoOpenAll: false,
      beforeConnect: playing,
    });
    await h.ready;
    await play(h, {
      image: { ribbon: [{ control: "show", assets: ["SEAL"] }] },
      text: { note: [{ text: "Kept." }] },
    });
    expect(writes(h, "ui/write-image", "ribbon").length).toBeGreaterThan(0);
    await setFlag(h, false);
    h.reset();
    await setFlag(h, true);
    const [ribbon] = h.game.module.ui.findIds("ribbon");
    expect(writes(h, "ui/write-text", "note")).toHaveLength(1);
    const images = writes(h, "ui/write-image", "ribbon").filter(
      (m: any) => !m.params.elements || m.params.elements.includes(ribbon),
    );
    expect(images.at(-1)?.params.instructions).toHaveLength(1);
  });
});
