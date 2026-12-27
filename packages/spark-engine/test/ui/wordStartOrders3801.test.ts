import { expect, test } from "vitest";
import { ORDER_EVENTS, playOrder, type OrderEvent } from "./harness/wordStartOrders";

const SEEDS = 16;

test("in every order of lines, clicks, skips and late answers each line starts once, its letters, sounds and end keep one clock, and nothing is left waiting (I-3801)", async () => {
  const happened = new Map<OrderEvent, number>(ORDER_EVENTS.map((event) => [event, 0]));
  const wrong: string[] = [];
  for (let seed = 1; seed <= SEEDS; seed += 1) {
    const problem = await playOrder(seed, (event) => happened.set(event, happened.get(event)! + 1));
    if (problem) {
      wrong.push(`order ${seed}: ${problem}`);
    }
  }
  expect(wrong).toEqual([]);
  expect([...happened].filter(([, times]) => times === 0).map(([event]) => event)).toEqual([]);
}, 120_000);
