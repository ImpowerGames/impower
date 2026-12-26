import { expect, test } from "vitest";
import { ORDER_EVENTS, playOrder, type OrderEvent } from "./harness/styleBendOrders";

const SEEDS = 1200;

test("in every order of a line's changes the page, the record, the save and the preview end on the picture the style names or the script holds", async () => {
  const happened = new Map<OrderEvent, number>(ORDER_EVENTS.map((event) => [event, 0]));
  const wrong: string[] = [];
  for (let seed = 1; seed <= SEEDS; seed += 1) {
    const { problem } = await playOrder(seed, (event) => happened.set(event, happened.get(event)! + 1));
    if (problem) {
      wrong.push(`order ${seed}: ${problem}`);
    }
  }
  expect(wrong).toEqual([]);
  expect([...happened].filter(([, times]) => times === 0).map(([event]) => event)).toEqual([]);
}, 60000);
