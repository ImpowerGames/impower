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

const LEAVING = `replace layout textbox {
  frame {
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  speakername #clear { text }
  content #clear { text }
}

replace layout action {
  content #clear { text }
}

override style.textbox {
  (@showing(action)) { (>> frame) { width = "300px" } }
}

override style.dialogue {
  (> content) {
    opacity = 1
    transition = "opacity 0.2s"
    (@hide) { opacity = 0 }
  }
}

override style.action {
  (> content) {
    opacity = 1
    transition = "opacity 0.2s"
    (@hide) { opacity = 0 }
  }
}

scene start
  SAM: Hello there.
  The door opens.
end
`;

const lineOf = (text: string) => SOURCE.split("\n").findIndex((line) => line.includes(text));

const tick = (deltaMS: number) => ({ deltaMS }) as Clock;

const batches = (h: UIHarness) => h.messages.filter((m) => m?.method === "ui/batch");

const numbered = (h: UIHarness) => batches(h).filter((m) => m.params.beat !== undefined);

const plain = (h: UIHarness) => batches(h).filter((m) => m.params.beat === undefined);

const marks = (h: UIHarness) => ({
  numberedMarks: numbered(h).map((m) => m.params.settled === true),
  plainMarks: plain(h).map((m) => m.params.settled === true),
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
  await flushMicrotasks(100);
  for (let i = 0; i < 200 && h.game.playingBeat; i += 1) {
    h.game.update(tick(50));
    await flushMicrotasks(5);
  }
  expect(h.game.playingBeat).toBe(false);
}

describe("the settled mark on what a display without motion sends (I-3543)", () => {
  test("a click on a line in the stopped preview marks every beat's batch and plain batch it sends", async () => {
    const h = await harness();
    await h.preview(lineOf("SAM: Hello there."));
    await flushMicrotasks(100);
    h.reset();
    await h.preview(lineOf("The door opens."));
    await flushMicrotasks(100);
    const { numberedMarks, plainMarks } = marks(h);
    expect(numberedMarks.length).toBeGreaterThan(0);
    expect([...numberedMarks, ...plainMarks].every(Boolean)).toBe(true);
  });

  test("a played beat that ends on its own sends no settled mark, through the still it rests on", async () => {
    const h = createHarness(LEAVING);
    await h.ready;
    composeBeats(h);
    const line = (text: string) => LEAVING.split("\n").findIndex((l) => l.includes(text));
    await h.preview(line("SAM: Hello there."));
    await flushMicrotasks(100);
    h.reset();
    await playToItsEnd(h, line("The door opens."));
    const played = numbered(h).filter((m) => typeof m.params.time === "number");
    expect(played.length).toBeGreaterThan(0);
    expect(numbered(h).every((m) => m.params.settled !== true)).toBe(true);
    expect(plain(h).every((m) => m.params.settled !== true)).toBe(true);
  });

  test("after a played beat ends on its own, a reconnect and a click on another line mark everything they send", async () => {
    const h = await harness();
    await h.preview(lineOf("SAM: Hello there."));
    await flushMicrotasks(100);
    await playToItsEnd(h, lineOf("The door opens."));
    h.reset();
    await h.reconnect();
    composeBeats(h);
    await flushMicrotasks(100);
    await h.preview(lineOf("SAM: Back again."));
    h.game.module.ui.sweepReconcile();
    await flushMicrotasks(100);
    const { numberedMarks, plainMarks } = marks(h);
    expect(numberedMarks.length + plainMarks.length).toBeGreaterThan(0);
    expect(numberedMarks.every(Boolean)).toBe(true);
    expect(plainMarks.every(Boolean)).toBe(true);
  });

  test("after a played beat ends on its own, a reconnect and a Replay beat of another line mark the starting picture it restores", async () => {
    const h = await harness();
    await h.preview(lineOf("SAM: Hello there."));
    await flushMicrotasks(100);
    await playToItsEnd(h, lineOf("The door opens."));
    h.reset();
    await h.reconnect();
    composeBeats(h);
    await flushMicrotasks(100);
    await h.game.preview(MAIN_URI, lineOf("SAM: Back again."), undefined, undefined, { playId: 2 });
    await flushMicrotasks(100);
    const restored = numbered(h).filter((m) => m.params.sweep === true);
    expect(restored.length).toBeGreaterThan(0);
    const closing = restored.map((m) => m.params.messages.find((op: any) => op.method === "ui/reconcile-sweep")?.params);
    expect(closing).toEqual(restored.map(() => ({ beforeBeat: true, settled: true })));
  });

  test("a step back while a layout is still leaving marks the batch that retires it", async () => {
    const left = await whileLeaving();
    await left.h.game.rollBack("beat");
    await flushMicrotasks(100);
    expectRetiredMarked(left);
  });

  test("a reconnect while a layout is still leaving marks the batch that retires it", async () => {
    const left = await whileLeaving();
    await left.h.reconnect();
    await flushMicrotasks(100);
    expectRetiredMarked(left);
  });

  test("a reset while a layout is still leaving marks the batch that retires it", async () => {
    const left = await whileLeaving();
    left.h.game.reset();
    await flushMicrotasks(100);
    expectRetiredMarked(left);
  });
});

async function whileLeaving(): Promise<{ h: UIHarness; id: string }> {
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
  const [retiring] = [...(h.game.module.ui as any).timeline.retiring];
  expect(retiring).toBeDefined();
  h.reset();
  return { h, id: retiring.element.id };
}

const destroys = (message: any, id: string): boolean =>
  (message.method === "ui/destroy" && message.params.element === id) ||
  (message.params?.messages ?? []).some((inner: any) => destroys(inner, id));

function expectRetiredMarked({ h, id }: { h: UIHarness; id: string }) {
  const retiring = batches(h).filter((m) => destroys(m, id));
  expect(retiring.length).toBeGreaterThan(0);
  expect(retiring.every((m) => m.params.settled === true)).toBe(true);
}
