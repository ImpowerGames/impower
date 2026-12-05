import { expect } from "vitest";
import { EventMessage } from "../../../src/game/core/classes/messages/EventMessage";
import { createHarness, flushMicrotasks } from "./uiTestHarness";
import { wire } from "./wireMessages";

export type Harness = ReturnType<typeof createHarness>;

export const current = (h: Harness) => (h.game as any)._coordinator;

export async function tick(h: Harness, deltaMS = 0) {
  h.game.update({ deltaMS } as never);
  await flushMicrotasks(20);
}

export async function click(h: Harness) {
  await h.game.onReceive(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
  await tick(h);
}

export async function release(h: Harness) {
  h.releasePresence();
  h.releaseLayout();
  await flushMicrotasks(20);
}

export async function startPlaying(source: string) {
  const h = createHarness(source, 0, {
    reactive: true,
    autoOpenAll: false,
    holdPresence: true,
    holdLayout: true,
    beforeConnect: (game) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.start();
  await flushMicrotasks(20);
  for (let count = 0; count < 80 && !current(h)?._finishedExecution; count++) {
    await release(h);
    await tick(h, 100);
  }
  expect(current(h)?._finishedExecution).toBe(true);
  return h;
}

export const wroteText = (h: Harness, text: string) =>
  wire(h.messages).some(
    (m: any) =>
      m?.method === "ui/write-text" &&
      !m.params?.held &&
      (m.params?.instructions ?? []).map((i: any) => i.text).join("") === text,
  );
