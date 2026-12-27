import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const SOURCE = `define config.ui {
  layouts_initial = { }
}

define image.ui_arrow {
  src = "https://example.com/arrow.svg"
}

define image.hero {
  src = "https://example.com/hero.svg"
}

replace layout textbox {
  frame {
    slot { dialogue | action | title | heading | transitional | exchange }
    continuemark { image }
  }
}

replace layout dialogue {
  dialogue #clear { text }
}

layout stage {
  portrait { image }
}

define style.continuemark {
  image = "ui_arrow"
}

scene start
  [[open stage]]
  [[hide portrait]]
  [[show portrait hero]]
  Hello there.
end
`;

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    m?.method === "ui/batch" && Array.isArray(m.params?.messages)
      ? wire(m.params.messages)
      : [m],
  );

async function start(options: Parameters<typeof createHarness>[2] = {}): Promise<UIHarness> {
  const h = createHarness(SOURCE, 0, {
    reactive: true,
    autoOpenAll: false,
    holdAnimations: true,
    beforeConnect: (game: any) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
    ...options,
  });
  expect(h.errors).toEqual([]);
  await h.ready;
  await flushMicrotasks(10);
  if (!options.loadCheckpoint) {
    h.jumpToFlow("start");
  }
  return h;
}

async function play(h: UIHarness, until: string): Promise<void> {
  for (let beats = 0; beats < 10; beats += 1) {
    h.reset();
    const beat = h.nextBeat();
    if (!beat) {
      break;
    }
    const coordinator = new Coordinator(h.game, beat);
    for (let i = 0; i < 10; i += 1) {
      await flushMicrotasks(20);
      coordinator.onUpdate({ deltaMS: 100 } as Clock);
    }
    await flushMicrotasks(30);
    const words = Object.values(beat.text ?? {})
      .flatMap((events) => events.map((e) => e.text))
      .join("");
    if (words.includes(until)) {
      return;
    }
  }
  throw new Error(`the scene never said ${until}`);
}

const imageWritesFor = (h: UIHarness, name: string) => {
  const ids = h.game.module.ui.findIds(name);
  return wire(h.messages).filter(
    (m: any) =>
      m?.method === "ui/write-image" &&
      (m.params.elements
        ? m.params.elements.some((id: string) => ids.includes(id))
        : m.params.target === name) &&
      m.params.instructions.length > 0,
  );
};

describe("style-driven pictures leave the opacity their host element holds alone (#3693)", () => {
  test("a style picture on continuemark draws its image without a filling show animation on the host element", async () => {
    const h = await start();
    await play(h, "Hello there.");
    h.reset();

    const [indicatorId] = h.game.module.ui.findIds("continuemark");
    expect(indicatorId).toBeTruthy();

    h.game.connection.receive({
      jsonrpc: "2.0",
      method: "ui/style-image",
      params: { element: indicatorId, image: "ui_arrow" },
    } as any);
    await flushMicrotasks(20);

    const writes = imageWritesFor(h, "continuemark");
    expect(writes.length).toBeGreaterThan(0);
    const instruction = writes.at(-1)!.params.instructions[0];
    expect(instruction.content?.imageNames).toBe("ui_arrow");
    expect(instruction.targetAnimations ?? []).toEqual([]);
  });

  test("restoring a style picture from a checkpoint lets go of nothing on the host element", async () => {
    const h = await start();
    await play(h, "Hello there.");
    const [indicatorId] = h.game.module.ui.findIds("continuemark");
    expect(indicatorId).toBeTruthy();
    h.game.connection.receive({
      jsonrpc: "2.0",
      method: "ui/style-image",
      params: { element: indicatorId, image: "ui_arrow" },
    } as any);
    await flushMicrotasks(20);

    const checkpoint = h.game.save();
    const restored = await start({ loadCheckpoint: checkpoint });
    await flushMicrotasks(20);

    const writes = imageWritesFor(restored, "continuemark");
    expect(writes.length).toBeGreaterThan(0);
    const instruction = writes.at(-1)!.params.instructions[0];
    expect(instruction.content?.imageNames).toBe("ui_arrow");
    expect(instruction.targetAnimations ?? []).toEqual([]);
  });

  test("an explicit script show on a hidden layer lets go of the opacity its host element holds", async () => {
    const h = await start();
    await play(h, "Hello there.");

    const writes = imageWritesFor(h, "portrait");
    expect(writes.length).toBeGreaterThan(0);
    const showInstruction = writes
      .flatMap((m: any) => m.params.instructions)
      .find((i: any) => i.control === "show" && i.content?.imageNames === "hero");
    expect(showInstruction).toBeTruthy();
    expect(showInstruction.targetAnimations).toEqual([expect.objectContaining({ releases: "opacity", keyframes: [] })]);
  });
});
