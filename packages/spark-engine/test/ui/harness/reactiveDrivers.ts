import { expect } from "vitest";
import { EventMessage } from "../../../src/game/core/classes/messages/EventMessage";
import { createHarness, flushMicrotasks, settle } from "./uiTestHarness";
import { wire } from "./wireMessages";

type Harness = ReturnType<typeof createHarness>;

const pointerdown = () => EventMessage.type.notification({ type: "pointerdown", button: 0 } as never);

export const coordinator = (h: Harness): any => (h.game as any)._coordinator;

export async function tick(h: Harness, ms: number, flush = 5) {
  coordinator(h)?.onUpdate({ deltaMS: ms });
  await flushMicrotasks(flush);
}

export async function press(h: Harness, flush = 5) {
  coordinator(h)?.onMessage(pointerdown());
  await tick(h, 0, flush);
}

export async function typed(h: Harness) {
  for (let i = 0; i < 100 && !coordinator(h)?._finishedExecution; i += 1) {
    await tick(h, 100);
  }
  expect(coordinator(h)?._finishedExecution).toBe(true);
}

export async function finishThenPress(h: Harness) {
  await typed(h);
  await press(h);
}

export async function updateGame(h: Harness, deltaMS = 0) {
  h.game.update({ deltaMS } as never);
  await flushMicrotasks(20);
}

export async function click(h: Harness) {
  await h.game.onReceive(pointerdown());
  await updateGame(h);
}

export async function clickToContinue(h: Harness) {
  h.game.clickedToContinue();
  await settle(h);
}

export async function release(h: Harness) {
  h.releasePresence();
  h.releaseLayout();
  await flushMicrotasks(20);
}

export async function startHeld(source: string) {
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
  for (let count = 0; count < 80 && !coordinator(h)?._finishedExecution; count++) {
    await release(h);
    await updateGame(h, 100);
  }
  expect(coordinator(h)?._finishedExecution).toBe(true);
  return h;
}

export const firstBubble = (h: Harness) =>
  wire(h.messages)
    .filter((m: any) => m?.method === "ui/write-text" && /dialogue_bubble-0$/.test(m.params?.target ?? "") && !m.params.held)
    .at(-1)?.params;

export const wroteText = (h: Harness, text: string) =>
  wire(h.messages).some(
    (m: any) =>
      m?.method === "ui/write-text" &&
      !m.params?.held &&
      (m.params?.instructions ?? []).map((i: any) => i.text).join("") === text,
  );
