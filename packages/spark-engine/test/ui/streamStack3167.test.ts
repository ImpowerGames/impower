import { describe, expect, test } from "vitest";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import { streamSettings } from "../../src/game/core/classes/presenters/streamRuns";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { createHarness, flattenMessages, flushMicrotasks } from "./harness/uiTestHarness";

const DEFS = `define RAFFLES as character with
  name = "RAFFLES"
end

layout phone {
  thread {
    stream {
      dialogue.bubble { text }
    }
  }
}
`;

const block = (lines: string) => (lines ? `stream phone {\n${lines}\n}\n` : "");

const RUN = (settings: string) => `${DEFS}
${block(settings)}
scene start
  [[open phone]]
  RAFFLES: one
  RAFFLES: two
  RAFFLES: three
end
`;

const TWO_RUNS = (settings: string) => `${DEFS}
${block(settings)}
scene start
  [[open phone]]
  RAFFLES: one
  RAFFLES: two >
  RAFFLES: three
  RAFFLES: four
end
`;

const AUTO = "  advance = auto\n  pause = 0.2s";

type Harness = ReturnType<typeof createHarness>;

const coordinator = (h: Harness): any => (h.game as any)._coordinator;

const lineText = (beat: Instructions | undefined): string =>
  (beat?.text?.["dialogue"] ?? []).map((event) => event.text).join("");

const shown = (h: Harness): string => lineText(coordinator(h)?._instructions);

const mountOf = (h: Harness): any => (h.game.module.ui.streams as any)._mounted.get("phone/0")?.[0];

const rootsOf = (h: Harness, view: any): any[] => (h.game.module.ui as any).collectNodes(view.group);

const lastSent = (h: Harness, id: string, field: "style" | "attributes", key: string) => {
  let value: unknown;
  for (const m of flattenMessages(h.messages) as any[]) {
    if (
      (m?.method === "ui/create" || m?.method === "ui/update") &&
      m.params?.element === id &&
      m.params[field] &&
      key in m.params[field]
    ) {
      value = m.params[field][key];
    }
  }
  return value;
};

const sentAnywhere = (h: Harness, field: "style" | "attributes", key: string) =>
  (flattenMessages(h.messages) as any[]).some(
    (m) =>
      (m?.method === "ui/create" || m?.method === "ui/update") &&
      m.params?.[field] &&
      key in m.params[field],
  );

const said = (h: Harness, root: any): string => {
  const entries = h.game.module.ui.streams.entries("phone");
  const view = mountOf(h).entries.findIndex((v: any) => rootsOf(h, v).includes(root));
  return (entries[view]?.text["dialogue"] ?? []).map((event) => event.text).join("");
};

interface Placed {
  text: string;
  hidden: boolean;
  reserved: boolean;
}

const entryRoots = (h: Harness): any[] =>
  mountOf(h).entries.flatMap((view: any) => rootsOf(h, view));

const inDocument = (h: Harness): Placed[] =>
  (mountOf(h).element.children as any[])
    .filter((child) => entryRoots(h).includes(child))
    .map((root) => ({
      text: said(h, root),
      hidden: lastSent(h, root.id, "style", "visibility") === "hidden",
      reserved: lastSent(h, root.id, "attributes", "data-stream-reserved") != null,
    }));

const placed = (h: Harness): string[] =>
  inDocument(h)
    .map((entry, index) => ({ ...entry, index }))
    .sort((a, b) => Number(b.reserved) - Number(a.reserved) || a.index - b.index)
    .map((entry) => (entry.hidden ? `(${entry.text})` : entry.text));

async function tick(h: Harness, ms: number) {
  coordinator(h)?.onUpdate({ deltaMS: ms });
  await flushMicrotasks(5);
}

async function play(source: string) {
  const h = createHarness(source, 0, { autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  h.game.start();
  await flushMicrotasks(10);
  for (let i = 0; i < 10 && !shown(h); i += 1) {
    await tick(h, 0);
  }
  for (let i = 0; i < 5; i += 1) {
    await tick(h, 0);
  }
  return h;
}

async function tickUntil(h: Harness, line: string) {
  for (let elapsed = 0; elapsed < 20000 && shown(h) !== line; elapsed += 20) {
    await tick(h, 20);
  }
  expect(shown(h)).toBe(line);
  for (let i = 0; i < 5; i += 1) {
    await tick(h, 0);
  }
}

async function typed(h: Harness) {
  for (let i = 0; i < 100 && !coordinator(h)?._finishedExecution; i += 1) {
    await tick(h, 100);
  }
  expect(coordinator(h)?._finishedExecution).toBe(true);
}

async function press(h: Harness) {
  coordinator(h)?.onMessage(
    EventMessage.type.notification({ type: "pointerdown", button: 0 } as never),
  );
  await tick(h, 0);
}

describe("a gathered run in a stream with `stack = bottom` (I-3167)", () => {
  test("the game reads `stack`, with `top` where it is left out", async () => {
    const h = createHarness(RUN(`${AUTO}\n  stack = bottom`), 0, { autoOpenAll: false });
    await h.ready;
    expect(streamSettings(h.game, "phone").stack).toBe("bottom");
    expect(streamSettings(h.game, "simultaneous").stack).toBe("top");
    const plain = createHarness(RUN(AUTO), 0, { autoOpenAll: false });
    await plain.ready;
    expect(streamSettings(plain.game, "phone").stack).toBe("top");
  });

  test("at each line's start the unstarted entries are placed before the shown ones, in line order in the document", async () => {
    const h = await play(RUN(`${AUTO}\n  stack = bottom`));
    expect(lastSent(h, mountOf(h).element.id, "attributes", "data-stream-stack")).toBe("bottom");
    expect(shown(h)).toBe("one");
    expect(inDocument(h).map((entry) => entry.text)).toEqual(["one", "two", "three"]);
    expect(placed(h)).toEqual(["(two)", "(three)", "one"]);

    await tickUntil(h, "two");
    expect(inDocument(h).map((entry) => entry.text)).toEqual(["one", "two", "three"]);
    expect(placed(h)).toEqual(["(three)", "one", "two"]);

    await tickUntil(h, "three");
    expect(inDocument(h).map((entry) => entry.text)).toEqual(["one", "two", "three"]);
    expect(placed(h)).toEqual(["one", "two", "three"]);
    expect(inDocument(h).map((entry) => entry.reserved)).toEqual([false, false, false]);
  });

  test("a click during the run leaves every line shown, in line order, with nothing reserved", async () => {
    const h = await play(RUN(`${AUTO}\n  stack = bottom`));
    await tick(h, 10);
    expect(shown(h)).toBe("one");
    await press(h);
    expect(shown(h)).toBe("three");
    for (let i = 0; i < 5; i += 1) {
      await tick(h, 0);
    }
    expect(inDocument(h)).toEqual([
      { text: "one", hidden: false, reserved: false },
      { text: "two", hidden: false, reserved: false },
      { text: "three", hidden: false, reserved: false },
    ]);
    expect(mountOf(h).entries.map((view: any) => Boolean(view.reserved))).toEqual([
      false,
      false,
      false,
    ]);
  });

  test.each([
    ["`stack = top`", `${AUTO}\n  stack = top`],
    ["no `stack`", AUTO],
  ])("with %s the run keeps its entries in their own places and sends no placement", async (_, settings) => {
    const h = await play(RUN(settings));
    expect(placed(h)).toEqual(["one", "(two)", "(three)"]);
    await tickUntil(h, "two");
    expect(placed(h)).toEqual(["one", "two", "(three)"]);
    await tickUntil(h, "three");
    expect(placed(h)).toEqual(["one", "two", "three"]);
    expect(sentAnywhere(h, "attributes", "data-stream-reserved")).toBe(false);
    expect(sentAnywhere(h, "attributes", "data-stream-stack")).toBe(false);
  });
});

describe("a stream with `stack = bottom` that never clears (I-3167)", () => {
  test("the second run's reserved entries are placed above the first run's shown entries", async () => {
    const h = await play(TWO_RUNS(`${AUTO}\n  stack = bottom`));
    await tickUntil(h, "two");
    expect(placed(h)).toEqual(["one", "two"]);
    await typed(h);
    await press(h);
    await tickUntil(h, "three");
    expect(inDocument(h).map((entry) => entry.text)).toEqual(["one", "two", "three", "four"]);
    expect(placed(h)).toEqual(["(four)", "one", "two", "three"]);
    await tickUntil(h, "four");
    expect(placed(h)).toEqual(["one", "two", "three", "four"]);
  });
});
