import { describe, expect, test } from "vitest";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import type { AnsweredStarts, BeatWait } from "../../src/game/modules/ui/compose/Composition";
import { WaitHolds } from "../../src/game/modules/ui/compose/WaitHolds";
import { flushMicrotasks } from "./harness/uiTestHarness";

const page = { id: "page-1" } as Element;

const lineOf = () => ({ asks: [] }) as unknown as BeatWait;

const holdsWith = ({ waits = false }: { waits?: boolean } = {}) => {
  const clock = { now: 0, lag: 0, waits };
  const asked: string[][] = [];
  const answers: ((starts?: AnsweredStarts) => void)[] = [];
  const holds = new WaitHolds({
    waits: () => clock.waits,
    settledStoryLag: () => clock.lag,
    now: () => clock.now,
    ask: (until) => {
      asked.push([...until]);
      return { request: { method: "ui/start-words" } as never, answered: new Promise((resolve) => answers.push(resolve)) };
    },
  });
  const begin = (words = false) => {
    const beat = lineOf();
    holds.begin(beat, words);
    holds.add(beat, page);
    return beat;
  };
  const report = async (starts?: AnsweredStarts, index = answers.length - 1) => {
    answers[index]!(starts);
    await flushMicrotasks(5);
  };
  return { clock, asked, holds, begin, report };
};

describe("what a `wait` does with the page's report of when its motion ends (#3804)", () => {
  test("it holds until the reported end, however late the report comes", async () => {
    const { clock, asked, holds, begin, report } = holdsWith();
    holds.sent(begin());
    expect(asked).toEqual([["page-1"]]);
    clock.now = 5000;
    expect(holds.holding).toBe(true);
    await report({ line: 0, motion: 400 });
    expect(holds.holding).toBe(false);
  });

  test("a report that never comes holds the line until the reader clicks", async () => {
    const { clock, holds, begin } = holdsWith();
    holds.sent(begin());
    clock.now = 60_000;
    expect(holds.holding).toBe(true);
    holds.release();
    expect(holds.holding).toBe(false);
  });

  test.each([["refused", undefined], ["without an end", { line: 0 }]])("a report that is %s holds nothing", async (_, starts) => {
    const { holds, begin, report } = holdsWith();
    holds.sent(begin());
    await report(starts as AnsweredStarts | undefined);
    expect(holds.holding).toBe(false);
  });

  test("the report of a line that was left does not hold the line after it", async () => {
    const { holds, begin, report } = holdsWith();
    const left = begin();
    holds.sent(left);
    holds.release();
    const next = begin();
    holds.sent(next);
    await report({ line: 0, motion: 9000 }, 0);
    await report({ line: 0, motion: 100 }, 1);
    expect(holds.holding).toBe(true);
    holds.release(left);
    expect(holds.holding).toBe(true);
    holds.release(next);
    expect(holds.holding).toBe(false);
  });

  test("layouts of one line that are applied in two parts are waited for together (I-5072)", async () => {
    const { asked, holds, begin, report } = holdsWith();
    const beat = begin(true);
    holds.begin(beat, false);
    holds.add(beat, { id: "page-2" } as Element);
    expect(holds.holdsWords(beat)).toBe(true);
    holds.sent(beat);
    expect(asked).toEqual([["page-1", "page-2"]]);
    await report({ line: 0, motion: -1 });
    expect(holds.holding).toBe(false);
  });

  test("it asks once, when everything it waits for has really started", () => {
    const { clock, asked, holds, begin } = holdsWith({ waits: true });
    const beat = begin();
    holds.startsLater(page);
    expect(holds.sent(beat)).toEqual([]);
    clock.waits = false;
    expect(holds.entered()).toEqual([]);
    expect(holds.started(page)).toHaveLength(1);
    expect(holds.entered()).toEqual([]);
    expect(holds.started(page)).toEqual([]);
    expect(asked).toHaveLength(1);
  });

  test("a story clock that falls behind the page by 250 ms while it holds moves the end by as much", async () => {
    const { clock, holds, begin, report } = holdsWith();
    holds.sent(begin());
    await report({ line: 0, motion: 400, lag: 0 });
    clock.lag = 250;
    clock.now = 640;
    expect(holds.holding).toBe(true);
    clock.now = 650;
    expect(holds.holding).toBe(false);
  });

  test("a `wait` before the words hands them the answer, and lets them go when the line is left", async () => {
    const { clock, holds, begin, report } = holdsWith();
    const beat = begin(true);
    holds.sent(beat);
    expect(holds.holding).toBe(true);
    expect(holds.holdsWords(beat)).toBe(true);
    await report({ line: 0, motion: 400 });
    expect(holds.holding).toBe(true);
    clock.now = 400;
    expect(holds.holding).toBe(false);
    expect(await beat.asks[0]!.answer).toEqual({ line: 0, motion: 400 });
    const left = begin(true);
    holds.sent(left);
    holds.release(left);
    expect(await left.asks[0]!.answer).toBeUndefined();
  });
});
