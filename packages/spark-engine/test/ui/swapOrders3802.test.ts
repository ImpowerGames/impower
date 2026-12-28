import { expect, test } from "vitest";
import { SWAP_EVENTS, SwapOrder, type SwapEvent } from "./harness/swapOrders";

const SEEDS = 24;

test("in every order of lines, turns, clicks, skips, pauses and late reports every line starts once and nothing is left waiting or left behind (#3802)", async () => {
  const happened = new Map<SwapEvent, number>(SWAP_EVENTS.map((event) => [event, 0]));
  const wrong: string[] = [];
  for (let seed = 1; seed <= SEEDS; seed += 1) {
    const problem = await new SwapOrder(seed, (event) => happened.set(event, happened.get(event)! + 1)).play();
    if (problem) {
      wrong.push(`order ${seed}: ${problem}`);
    }
  }
  expect(wrong).toEqual([]);
  expect([...happened].filter(([, times]) => times === 0).map(([event]) => event)).toEqual([]);
}, 240_000);
