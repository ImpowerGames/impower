import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const DEFS = `define SEAL as image with
  src = "https://example.com/seal.svg"
end

define PLAIN as image with
  src = "https://example.com/plain.svg"
end

define ui as config with
  layouts_initial = { }
end
`;

const HOLDER = `layout holder {
  emblem { image }
  bare { image }
  note { text }
}

style emblem { image = PLAIN }
`;

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    (m?.method === "ui/batch" || m?.method === "ui/beat") && Array.isArray(m.params?.messages)
      ? wire(m.params.messages)
      : [m],
  );

async function start(source: string, options: Parameters<typeof createHarness>[2] = {}): Promise<UIHarness> {
  const h = createHarness(`${DEFS}\n${source}`, 0, {
    reactive: true,
    autoOpenAll: false,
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
  for (let beats = 0; beats < 20; beats += 1) {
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
    const words = Object.values(beat.text ?? {}).flatMap((events) => events.map((e) => e.text)).join("");
    if (words.includes(until)) {
      return;
    }
  }
  throw new Error(`the scene never said ${until}`);
}

const writes = (h: UIHarness, method: string, id: string | undefined, name: string) =>
  wire(h.messages).filter(
    (m: any) =>
      m?.method === method &&
      (m.params.elements ? m.params.elements.includes(id) : m.params.target === name) &&
      m.params.instructions.length > 0,
  );

const drawn = (h: UIHarness, name: string, index = 0) =>
  writes(h, "ui/write-image", h.game.module.ui.findIds(name)[index], name).map((m: any) =>
    m.params.instructions.flatMap((i: any) => i.content?.imageNames ?? i.control),
  );

const worded = (h: UIHarness, name: string, index = 0) =>
  writes(h, "ui/write-text", h.game.module.ui.findIds(name)[index], name).length;

const report = async (h: UIHarness, name: string, image: string) => {
  const element = h.game.module.ui.findIds(name)[0];
  h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element, image } } as any);
  await flushMicrotasks(20);
};

const saved = (h: UIHarness) => {
  const { image, text } = h.game.module.ui.state;
  return { image: Object.keys(image ?? {}), note: text?.["note"] !== undefined };
};

describe("a layout that closes and opens again in play (#3541)", () => {
  test("opens fresh, and its style draws its picture", async () => {
    const h = await start(`${HOLDER}
scene start
  [[open holder]]
  [[show emblem SEAL]]
  [[show bare SEAL]]
  @note: Kept note.
  First.
  [[close holder]] Second.
  [[open holder]] Third.
end
`);
    await play(h, "First.");
    expect(saved(h)).toEqual({ image: ["emblem", "bare"], note: true });
    await play(h, "Second.");
    expect(saved(h)).toEqual({ image: [], note: false });
    await play(h, "Third.");
    expect(drawn(h, "emblem")).toEqual([]);
    expect(drawn(h, "bare")).toEqual([]);
    expect(worded(h, "note")).toBe(0);
    await report(h, "emblem", "PLAIN");
    expect(drawn(h, "emblem")).toEqual([["PLAIN"]]);

    const loaded = await start(`${HOLDER}
scene start
  [[open holder]]
  [[show emblem SEAL]]
  [[show bare SEAL]]
  @note: Kept note.
  First.
  [[close holder]] Second.
  [[open holder]] Third.
end
`, { loadCheckpoint: h.game.save() });
    expect(drawn(loaded, "emblem")).toEqual([["PLAIN"]]);
    expect(drawn(loaded, "bare")).toEqual([]);
    expect(worded(loaded, "note")).toBe(0);
  });

  test("forgets a picture shown while it was closed", async () => {
    const h = await start(`${HOLDER}
scene start
  [[show emblem SEAL]] [[show bare SEAL]] First.
  [[open holder]] Second.
end
`);
    await play(h, "Second.");
    expect(saved(h).image).toEqual([]);
    expect(drawn(h, "bare")).toEqual([]);
    await report(h, "emblem", "PLAIN");
    expect(drawn(h, "emblem")).toEqual([["PLAIN"]]);
  });

  test("forgets what it showed when one line closes and opens it", async () => {
    const h = await start(`${HOLDER}
scene start
  [[open holder]]
  [[show bare SEAL]] First.
  [[close holder]] [[open holder]] Second.
end
`);
    await play(h, "First.");
    expect(drawn(h, "bare")).toEqual([["SEAL"]]);
    await play(h, "Second.");
    expect(saved(h).image).toEqual([]);
    expect(drawn(h, "bare")).toEqual([]);
  });

  test("draws a picture the line that opens it shows", async () => {
    const h = await start(`${HOLDER}
scene start
  [[open holder]] [[show emblem SEAL]] [[show bare SEAL]] First.
end
`);
    await play(h, "First.");
    expect(drawn(h, "emblem")).toEqual([["SEAL"]]);
    expect(drawn(h, "bare")).toEqual([["SEAL"]]);
    await report(h, "emblem", "PLAIN");
    expect(drawn(h, "emblem")).toEqual([["SEAL"]]);
  });

  test("leaves a picture and text of the same name in a layout that stays open", async () => {
    const source = `layout board {
  bare { image }
  note { text }
}
${HOLDER}
scene start
  [[open board]]
  [[open holder]]
  [[show bare SEAL]]
  @note: Kept note.
  First.
  [[close holder]] Second.
  [[open holder]] Third.
  [[show bare PLAIN]] Fourth.
end
`;
    const h = await start(source);
    await play(h, "First.");
    expect(h.game.module.ui.findIds("bare")).toHaveLength(2);
    await play(h, "Third.");
    expect(drawn(h, "bare", 0)).toEqual([]);
    expect(drawn(h, "bare", 1)).toEqual([]);

    const loaded = await start(source, { loadCheckpoint: h.game.save() });
    expect(drawn(loaded, "bare", 0)).toEqual([["SEAL"]]);
    expect(worded(loaded, "note", 0)).toBe(1);
    expect(drawn(loaded, "bare", 1)).toEqual([]);
    expect(worded(loaded, "note", 1)).toBe(0);

    await play(h, "Fourth.");
    const after = await start(source, { loadCheckpoint: h.game.save() });
    expect([drawn(after, "bare", 0), drawn(after, "bare", 1)]).toEqual([[["PLAIN"]], [["PLAIN"]]]);
  });

  test("keeps the picture of a screen that stays while its layouts take turns", async () => {
    const h = await start(`screen box {
  badge { image }
  slot
}
layout dialogue in box { dialogue #clear { text } }
layout action in box { action #clear { text } }

scene start
  HERO: First.
  [[show badge SEAL]]
  HERO: Second.
  Third.
end
`);
    await play(h, "Second.");
    const badge = h.game.module.ui.findIds("badge");
    expect(badge).toHaveLength(1);
    await play(h, "Third.");
    expect(h.game.module.ui.findIds("badge")).toEqual(badge);
    expect(saved(h).image).toEqual(["badge"]);
    expect(drawn(h, "badge")).toEqual([]);
  });
});
