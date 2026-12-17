import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import {
  createHarness,
  flushMicrotasks,
  MAIN_URI,
  type UIHarness,
} from "./harness/uiTestHarness";

const SOURCE = `scene start
  SAM: Hello there.
  The door opens.
  SAM: Back again.
end
`;

const LEAVING = `screen textbox {
  frame {
    slot
  }
}

layout dialogue in textbox {
  character_name #clear { text }
  dialogue #clear { text }
}

layout action in textbox {
  action #clear { text }
}

define style.frame {
  (@showing(action)) { width = "300px" }
}

define style.dialogue {
  opacity = 1
  transition = "opacity 0.2s"
  (@hide) { opacity = 0 }
}

define style.action {
  opacity = 1
  transition = "opacity 0.2s"
  (@hide) { opacity = 0 }
}

scene start
  SAM: Hello there.
  The door opens.
end
`;

const lineOf = (text: string) => SOURCE.split("\n").findIndex((line) => line.includes(text));

const tick = (deltaMS: number) => ({ deltaMS }) as Clock;

const sent = (h: UIHarness, method: string) => h.messages.filter((m) => m?.method === method);

const marks = (h: UIHarness) => ({
  beats: sent(h, "ui/beat").map((m) => m.params.settled === true),
  batches: sent(h, "ui/batch").map((m) => m.params.settled === true),
});

function composeBeats(h: UIHarness) {
  const ui = h.game.module.ui as unknown as { context: { system: { composeBeats?: boolean } } };
  ui.context.system.composeBeats = true;
  h.game.context.system.composeBeats = true;
}

async function harness(): Promise<UIHarness> {
  const h = createHarness(SOURCE);
  await h.ready;
  composeBeats(h);
  return h;
}

async function playToItsEnd(h: UIHarness, line: number) {
  await h.game.preview(MAIN_URI, line, undefined, undefined, { playId: 1 });
  await flushMicrotasks(10);
  for (let i = 0; i < 200 && h.game.playingBeat; i += 1) {
    h.game.update(tick(50));
    await flushMicrotasks(5);
  }
  expect(h.game.playingBeat).toBe(false);
}

describe("the settled mark on what a display without motion sends (I-3543)", () => {
  test("a click on a line in the stopped preview marks every beat and direct batch it sends", async () => {
    const h = await harness();
    await h.preview(lineOf("SAM: Hello there."));
    await flushMicrotasks(10);
    h.reset();
    await h.preview(lineOf("The door opens."));
    await flushMicrotasks(10);
    const { beats, batches } = marks(h);
    expect(beats.length).toBeGreaterThan(0);
    expect([...beats, ...batches].every(Boolean)).toBe(true);
  });

  test("a played beat that ends on its own sends no settled mark, through the still it rests on", async () => {
    const h = createHarness(LEAVING);
    await h.ready;
    composeBeats(h);
    const line = (text: string) => LEAVING.split("\n").findIndex((l) => l.includes(text));
    await h.preview(line("SAM: Hello there."));
    await flushMicrotasks(10);
    h.reset();
    await playToItsEnd(h, line("The door opens."));
    const played = sent(h, "ui/beat").filter((m) => typeof m.params.time === "number");
    expect(played.length).toBeGreaterThan(0);
    expect(sent(h, "ui/beat").every((m) => m.params.settled !== true)).toBe(true);
    expect(sent(h, "ui/batch").every((m) => m.params.settled !== true)).toBe(true);
  });

  test("after a played beat ends on its own, a reconnect and a click on another line mark everything they send", async () => {
    const h = await harness();
    await h.preview(lineOf("SAM: Hello there."));
    await flushMicrotasks(10);
    await playToItsEnd(h, lineOf("The door opens."));
    h.reset();
    await h.reconnect();
    composeBeats(h);
    await flushMicrotasks(10);
    await h.preview(lineOf("SAM: Back again."));
    h.game.module.ui.sweepReconcile();
    await flushMicrotasks(10);
    const { beats, batches } = marks(h);
    expect(beats.length + batches.length).toBeGreaterThan(0);
    expect(beats.every(Boolean)).toBe(true);
    expect(batches.every(Boolean)).toBe(true);
  });

  test("after a played beat ends on its own, a reconnect and a Replay beat of another line mark the starting picture it restores", async () => {
    const h = await harness();
    await h.preview(lineOf("SAM: Hello there."));
    await flushMicrotasks(10);
    await playToItsEnd(h, lineOf("The door opens."));
    h.reset();
    await h.reconnect();
    composeBeats(h);
    await flushMicrotasks(10);
    await h.game.preview(MAIN_URI, lineOf("SAM: Back again."), undefined, undefined, { playId: 2 });
    await flushMicrotasks(10);
    const restored = sent(h, "ui/beat").filter((m) => m.params.sweep === true);
    expect(restored.length).toBeGreaterThan(0);
    expect(restored.every((m) => m.params.settled === true)).toBe(true);
  });

  test("a step back while a layout is still leaving marks the batch that retires it", async () => {
    const h = await whileLeaving();
    await h.game.rollBack("beat");
    await flushMicrotasks(10);
    expectRetiredMarked(h);
  });

  test("a reconnect while a layout is still leaving marks the batch that retires it", async () => {
    const h = await whileLeaving();
    await h.reconnect();
    await flushMicrotasks(10);
    expectRetiredMarked(h);
  });

  test("a reset while a layout is still leaving marks the batch that retires it", async () => {
    const h = await whileLeaving();
    h.game.reset();
    await flushMicrotasks(10);
    expectRetiredMarked(h);
  });
});

async function whileLeaving(): Promise<UIHarness> {
  const h = createHarness(LEAVING, 0, { holdPresence: true });
  await h.ready;
  composeBeats(h);
  h.game.context.system.previewing = undefined;
  h.game.start();
  for (let i = 0; i < 100 && !(h.game as any)._coordinator?._finishedExecution; i += 1) {
    h.game.update(tick(50));
    await flushMicrotasks(5);
  }
  h.game.clickedToContinue();
  for (let i = 0; i < 20; i += 1) {
    h.game.update(tick(16));
    await flushMicrotasks(5);
  }
  expect(h.heldPresence().length).toBeGreaterThan(0);
  h.reset();
  return h;
}

function expectRetiredMarked(h: UIHarness) {
  const retiring = sent(h, "ui/batch").filter((m) =>
    (m.params.messages as any[]).some((inner) => inner?.params?.retired === true),
  );
  expect(retiring.length).toBeGreaterThan(0);
  expect(retiring.every((m) => m.params.settled === true)).toBe(true);
}
