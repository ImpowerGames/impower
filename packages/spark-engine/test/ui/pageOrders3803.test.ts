import { expect, test } from "vitest";
import { PAGE_EVENTS, PageOrder, type PageEvent } from "./harness/pageOrders";

const SEEDS = 24;

test("in every order of lines, turns, clears, joins, clicks, skips, pauses and late reports each line starts once and the page the run ends on is whole (#3803)", async () => {
  const happened = new Map<string, number>(PAGE_EVENTS.map((event: PageEvent) => [event, 0]));
  const wrong: string[] = [];
  for (let seed = 1; seed <= SEEDS; seed += 1) {
    const problem = await new PageOrder(seed, (event) => happened.set(event, (happened.get(event) ?? 0) + 1)).play();
    if (problem) {
      wrong.push(`order ${seed}: ${problem}`);
    }
  }
  expect(wrong).toEqual([]);
  expect([...happened].filter(([, times]) => times === 0).map(([event]) => event)).toEqual([]);
}, 240_000);
