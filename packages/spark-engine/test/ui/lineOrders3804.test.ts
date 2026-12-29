import { expect, test } from "vitest";
import { LINE_EVENTS, LineOrder } from "./harness/lineOrders";

const SEEDS = 24;

test("in every order of lines with and without words, opens, closes, clears, waits, clicks, skips, pauses and late reports each line starts once and the last page is whole (#3804)", async () => {
  const happened = new Map<string, number>(LINE_EVENTS.map((event) => [event, 0]));
  const wrong: string[] = [];
  for (let seed = 1; seed <= SEEDS; seed += 1) {
    const problem = await new LineOrder(seed, (event) => happened.set(event, (happened.get(event) ?? 0) + 1)).play();
    if (problem) {
      wrong.push(`order ${seed}: ${problem}`);
    }
  }
  expect(wrong).toEqual([]);
  expect([...happened].filter(([, times]) => times === 0).map(([event]) => event)).toEqual([]);
}, 240_000);
