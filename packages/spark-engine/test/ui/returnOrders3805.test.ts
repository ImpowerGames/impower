import { expect, test } from "vitest";
import { RETURN_EVENTS, ReturnOrder } from "./harness/returnOrders";

const SEEDS = 24;

test("in every order of characters, branches, items and layouts that go and come back, with clicks, skips, pauses and late reports, each is there once and the last page is whole (#3805)", async () => {
  const happened = new Map<string, number>(RETURN_EVENTS.map((event) => [event, 0]));
  const wrong: string[] = [];
  for (let seed = 1; seed <= SEEDS; seed += 1) {
    const problem = await new ReturnOrder(seed, (event) => happened.set(event, (happened.get(event) ?? 0) + 1)).play();
    if (problem) {
      wrong.push(`order ${seed}: ${problem}`);
    }
  }
  expect(wrong).toEqual([]);
  expect([...happened].filter(([, times]) => times === 0).map(([event]) => event)).toEqual([]);
}, 240_000);
