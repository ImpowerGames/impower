import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { clickToContinue } from "./harness/reactiveDrivers";
import { createHarness, flushMicrotasks, settle, type UIHarness } from "./harness/uiTestHarness";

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

const writes = (h: UIHarness, method: string, name: string, index: number) =>
  wire(h.messages).filter(
    (m: any) =>
      m?.method === method &&
      (m.params.elements
        ? m.params.elements.includes(h.game.module.ui.findIds(name)[index])
        : [name, `${name}#${index}`].includes(m.params.target)) &&
      m.params.instructions.length > 0,
  );

const drawn = (h: UIHarness, name: string, index = 0) =>
  writes(h, "ui/write-image", name, index).map((m: any) =>
    m.params.instructions.flatMap((i: any) => i.content?.imageNames ?? i.control),
  );

const worded = (h: UIHarness, name: string, index = 0) =>
  writes(h, "ui/write-text", name, index).length;

const report = async (h: UIHarness, name: string, image: string, index = 0) => {
  const element = h.game.module.ui.findIds(name)[index];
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

  for (const [exit, close] of [
    ["no exit", "[[close holder]]"],
    ["an exit transition", "[[close holder with fadeout over 1s]]"],
  ]) {
    test(`draws its style's picture when one line closes it with ${exit} and opens it`, async () => {
      const source = `${HOLDER}
scene start
  [[open holder]]
  [[show emblem SEAL]] First.
  ${close} [[open holder]] Second.
  Third.
end
`;
      const h = await start(source);
      await play(h, "First.");
      await report(h, "emblem", "PLAIN");
      const [old] = h.game.module.ui.findIds("emblem");
      await play(h, "Second.");
      expect(h.game.module.ui.findIds("emblem")).not.toEqual([old]);
      expect(drawn(h, "emblem")).toEqual([]);
      await report(h, "emblem", "PLAIN");
      expect(drawn(h, "emblem")).toEqual([["PLAIN"]]);
      await play(h, "Third.");
      const loaded = await start(source, { loadCheckpoint: h.game.save() });
      expect(drawn(loaded, "emblem")).toEqual([["PLAIN"]]);
    });
  }

  const BOARD = `layout board {
  bare { image }
  note { text }
}
`;

  test("stays empty when a later line shows a picture in one other element of the same name", async () => {
    const source = `${BOARD}
${HOLDER}
scene start
  [[open board]] [[open holder]] [[show bare SEAL]] First.
  [[close holder]] Second.
  [[open holder]] Third.
  [[show bare#0 PLAIN]] Fourth.
  [[show bare#1 PLAIN]] Fifth.
end
`;
    const h = await start(source);
    await play(h, "Fourth.");
    const fourth = await start(source, { loadCheckpoint: h.game.save() });
    expect(drawn(fourth, "bare", 0).at(-1)).toEqual(["PLAIN"]);
    expect(drawn(fourth, "bare", 1)).toEqual([]);
    await play(h, "Fifth.");
    const fifth = await start(source, { loadCheckpoint: h.game.save() });
    expect(drawn(fifth, "bare", 1).at(-1)).toEqual(["PLAIN"]);
  });

  test("forgets what was shown in its one element by number, and keeps the other layout's", async () => {
    const source = `${BOARD}
${HOLDER}
scene start
  [[open board]] [[open holder]] [[show bare#0 PLAIN]] [[show bare#1 SEAL]] First.
  [[close holder]] Second.
  [[open holder]] Third.
end
`;
    const h = await start(source);
    await play(h, "First.");
    expect(saved(h).image).toEqual(["bare#0", "bare#1"]);
    await play(h, "Second.");
    expect(saved(h).image).toEqual(["bare#0"]);
    await play(h, "Third.");
    expect(drawn(h, "bare", 1)).toEqual([]);
    const loaded = await start(source, { loadCheckpoint: h.game.save() });
    expect(drawn(loaded, "bare", 0)).toEqual([["PLAIN"]]);
    expect(drawn(loaded, "bare", 1)).toEqual([]);
  });

  test("draws a picture the line that opens it again shows in its element by number", async () => {
    const source = `${BOARD}
${HOLDER}
scene start
  [[open board]] [[open holder]] [[show bare SEAL]] First.
  [[close holder]] Second.
  [[open holder]] [[show bare#1 PLAIN]] Third.
end
`;
    const h = await start(source);
    await play(h, "Third.");
    expect(drawn(h, "bare", 1).at(-1)).toEqual(["PLAIN"]);
    const loaded = await start(source, { loadCheckpoint: h.game.save() });
    expect(drawn(loaded, "bare", 1).at(-1)).toEqual(["PLAIN"]);
  });

  for (const [how, before, after] of [
    ["by number in both layouts", "[[open board]] [[open holder]] [[show emblem#0 SEAL]] [[show emblem#1 SEAL]]", "[[close holder]]"],
    ["by number while closed", "[[open board]] [[show emblem#0 SEAL]]", "[[show emblem#1 SEAL]]"],
    ["by name in both layouts", "[[open board]] [[open holder]] [[show emblem SEAL]]", "[[close holder]]"],
    ["by a hide", "[[open board]] [[open holder]] [[hide emblem#1]]", "[[close holder]]"],
  ]) {
    test(`draws its style's picture where a line wrote ${how}`, async () => {
      const source = `layout board {
  emblem { image }
}
${HOLDER}
scene start
  ${before} First.
  ${after} Second.
  [[open holder]] Third.
end
`;
      const h = await start(source);
      await play(h, "Third.");
      await report(h, "emblem", "PLAIN", 1);
      expect(drawn(h, "emblem", 1)).toEqual([["PLAIN"]]);
      const loaded = await start(source, { loadCheckpoint: h.game.save() });
      await report(loaded, "emblem", "PLAIN", 1);
      expect(drawn(loaded, "emblem", 1).flat()).not.toContain("SEAL");
      expect(drawn(loaded, "emblem", 1).at(-1)).toEqual(["PLAIN"]);
    });
  }

  test("draws its style's picture after a hide and a close", async () => {
    const source = `${HOLDER}
scene start
  [[open holder]] [[hide emblem]] First.
  [[close holder]] Second.
  [[open holder]] Third.
end
`;
    const h = await start(source);
    await play(h, "Third.");
    await report(h, "emblem", "PLAIN");
    expect(drawn(h, "emblem")).toEqual([["PLAIN"]]);
  });

  test("keeps a picture shown by number beside an element an `if` holds", async () => {
    const source = `layout board {
  if true then
    bare { image }
  end
}
${HOLDER}
scene start
  [[open board]] [[open holder]] [[show bare SEAL]] First.
  [[close holder]] Second.
  [[open holder]] Third.
  [[show bare#1 PLAIN]] Fourth.
end
`;
    const h = await start(source);
    await play(h, "Fourth.");
    const loaded = await start(source, { loadCheckpoint: h.game.save() });
    expect(drawn(loaded, "bare", 1).at(-1)).toEqual(["PLAIN"]);
  });

  for (const swap of [
    "[[navigate to other]] [[open a]]",
    "[[navigate to other]] [[navigate to a]]",
    "[[close a]] [[open b]]",
  ]) {
    test(`forgets a screen's picture when ${swap} takes the screen down and brings it back`, async () => {
      const h = await start(`screen box {
  badge { image }
  slot
}
layout a in box { note { text } }
layout b in box { word { text } }
layout other { word { text } }

scene start
  [[open a]] [[show badge SEAL]] First.
  ${swap} Second.
end
`);
      await play(h, "First.");
      expect(drawn(h, "badge")).toEqual([["SEAL"]]);
      const [badge] = h.game.module.ui.textElements("badge");
      await play(h, "Second.");
      expect(h.game.module.ui.findIds("badge")).toHaveLength(1);
      expect(h.game.module.ui.textElements("badge")[0] === badge).toBe(false);
      expect(saved(h).image).toEqual([]);
      expect(drawn(h, "badge")).toEqual([]);
    });
  }

  test("keeps a screen's picture when one line closes its layout and opens it again", async () => {
    const h = await start(`screen box {
  badge { image }
  slot
}
layout a in box { note { text } }

scene start
  [[open a]] [[show badge SEAL]] First.
  [[close a]] [[open a]] Second.
end
`);
    await play(h, "First.");
    const [badge] = h.game.module.ui.textElements("badge");
    await play(h, "Second.");
    expect(h.game.module.ui.textElements("badge")[0] === badge).toBe(true);
    expect(saved(h).image).toEqual(["badge"]);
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

  test("draws nothing for a number past the elements the line leaves open", async () => {
    const source = `layout board {
  bare { image }
}
${HOLDER}
scene start
  [[open board]] First.
  [[open holder]] [[close board]] [[show bare#1 SEAL]] Second.
end
`;
    const h = await start(source);
    await play(h, "Second.");
    const id = h.game.module.ui.findIds("bare").find((el) => el.includes("holder"))!;
    expect(
      wire(h.messages).filter(
        (m: any) =>
          m?.method === "ui/write-image" && m.params.elements?.includes(id) && m.params.instructions.length > 0,
      ),
    ).toEqual([]);
    const loaded = await start(source, { loadCheckpoint: h.game.save() });
    expect(drawn(loaded, "bare")).toEqual([]);
  });

  test("stays empty in a fresh preview when a line after its reopening hides it by number", async () => {
    const source = `layout board {
  emblem { image }
}
${HOLDER}
scene start
  [[open board]] [[open holder]] [[show emblem SEAL]] First.
  [[close holder]] Second.
  [[open holder]] Third.
  [[hide emblem#1]] Fourth.
end
`;
    const h = createHarness(`${DEFS}\n${source}`, 0, {
      reactive: true,
      autoOpenAll: false,
      beforeConnect: (game: any) => {
        game.context.system.previewing = true;
        game.context.system.simulating = true;
        game.context.system.composeBeats = true;
        game._replaying = true;
      },
    });
    expect(h.errors).toEqual([]);
    await h.ready;
    await flushMicrotasks(10);
    h.jumpToFlow("start");
    await play(h, "Fourth.");
    expect((h.game.module.ui.state as any).pictureCleared).toBeUndefined();
    const preview = await start(source, { loadCheckpoint: h.game.save() });
    preview.reset();
    await report(preview, "emblem", "PLAIN", 1);
    expect(drawn(preview, "emblem", 1)).toEqual([]);
  });

  test("draws nothing by number into an opening layout whose elements an `if` holds", async () => {
    const source = `layout board {
  bare { image }
}
layout holder {
  if true then
    bare { image }
  end
}
scene start
  [[open board]] First.
  [[open holder]] [[close board]] [[show bare#1 SEAL]] Second.
end
`;
    const h = await start(source);
    await play(h, "Second.");
    expect(drawn(h, "bare", 0)).toEqual([]);
    const loaded = await start(source, { loadCheckpoint: h.game.save() });
    expect(drawn(loaded, "bare", 0)).toEqual([]);
  });

  test("ends a stepped-back beat's layouts when the line closes its text layout and opens it again by itself", async () => {
    const h = createHarness(
      `${DEFS}
define ADA as character with
  name = "ADA"
end
layout dialogue {
  bare { image }
  dialogue #clear { text }
}
layout board { bare { image } }
layout holder { bare { image } }
scene start
  [[open board]] [[show bare SEAL]] ADA: First.
  [[close dialogue]] [[open holder]] ADA: Second.
  ADA: Third.
end
`,
      0,
      {
        reactive: true,
        autoOpenAll: false,
        beforeConnect: (game: any) => {
          game.context.system.previewing = undefined;
          game.context.system.composeBeats = true;
        },
      },
    );
    await h.ready;
    h.game.start();
    const at = () => h.game.story.currentText?.trim();
    for (let i = 0; i < 12 && at() !== "Third."; i += 1) {
      await settle(h);
      await clickToContinue(h);
    }
    await settle(h);
    expect(at()).toBe("Third.");
    expect((await h.game.rollBack("beat")).moved).toBe(true);
    await settle(h);
    expect(at()).toBe("Second.");
    expect((h.game.module.ui as any)._layoutsAfterBeat).toBeUndefined();
  });

  test("is empty again when the reader steps back from a line that filled it", async () => {
    const h = createHarness(
      `${DEFS}
layout board { bare { image } }
${HOLDER}
scene start
  [[open board]] [[open holder]] [[show bare SEAL]] First.
  [[close board]] Second.
  [[open board]] Third.
  Fourth.
  Fifth.
  [[show bare PLAIN]] Sixth.
end
`,
      0,
      {
        reactive: true,
        autoOpenAll: false,
        beforeConnect: (game: any) => {
          game.context.system.previewing = undefined;
          game.context.system.composeBeats = true;
        },
      },
    );
    await h.ready;
    h.game.start();
    for (let i = 0; i < 12 && h.game.story.currentText?.trim() !== "Sixth."; i += 1) {
      await settle(h);
      await clickToContinue(h);
    }
    await settle(h);
    expect(h.game.story.currentText?.trim()).toBe("Sixth.");
    const ui = h.game.module.ui;
    const inLayout = (layout: string) => ui.findIds("bare").find((id) => id.includes(layout))!;
    const last = (id: string) =>
      wire(h.messages)
        .filter(
          (m: any) =>
            m?.method === "ui/write-image" && (m.params.elements?.includes(id) ?? m.params.target === "bare"),
        )
        .at(-1)
        ?.params.instructions.flatMap((i: any) => i.content?.imageNames ?? i.control);
    expect(last(inLayout("board"))).toEqual(["PLAIN"]);

    h.reset();
    expect((await h.game.rollBack("beat")).moved).toBe(true);
    await settle(h);
    expect(h.game.story.currentText?.trim()).toBe("Fifth.");
    expect(last(inLayout("holder"))).toEqual(["SEAL"]);
    expect(last(inLayout("board"))).toEqual([]);

    h.reset();
    expect((await h.game.rollBack("beat")).moved).toBe(true);
    await settle(h);
    expect(h.game.story.currentText?.trim()).toBe("Fourth.");
    expect(last(inLayout("holder"))).toEqual(["SEAL"]);
    expect(last(inLayout("board"))).toBeUndefined();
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
