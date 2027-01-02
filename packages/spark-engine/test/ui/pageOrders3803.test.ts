import { expect, test } from "vitest";
import { PAGE_EVENTS, PageOrder, type PageEvent } from "./harness/pageOrders";
import { LINES } from "./harness/swapOrders";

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

const REPORTS_SOON_AND_ONCE = 0.16;

class LastLineOrder extends PageOrder {
  protected override readonly random = () => REPORTS_SOON_AND_ONCE;

  protected override script(): string[] {
    return Array.from({ length: LINES }, (_, n) => (n < LINES - 1 ? `MIA [receive]: W${n}w one` : `W${n}w the end.`));
  }

  async clickedAfter(ms: number, pauses = 0): Promise<{ typed: boolean; finished: boolean; whole: boolean; problem: string | undefined }> {
    const last = LINES - 1;
    await this.open();
    for (let turn = 0; turn < 1_000 && !(this.current() === last && this.lines[last]!.starts.length > 0); turn += 1) {
      if (this.current() === last - 1 && this.finished) {
        await this.leave(last - 1);
      }
      await this.step(16);
    }
    await this.step(ms);
    for (let i = 0; i < pauses; i += 1) {
      await this.pause();
    }
    const typed = this.lastTyped;
    const finished = this.finished;
    await this.clickLast();
    const whole = this.lines[last]!.wholes === 1;
    for (let i = 0; i < 40; i += 1) {
      await this.step(100);
    }
    return { typed, finished, whole, problem: this.wrong() };
  }
}

test("a click on the last line while it types shows it whole, and the story stays on it", async () => {
  expect(await new LastLineOrder(0, () => {}).clickedAfter(50)).toEqual({ typed: false, finished: false, whole: true, problem: undefined });
});

test("the last line is not clicked once it has typed, before the game has marked it finished", async () => {
  expect(await new LastLineOrder(0, () => {}).clickedAfter(1_000)).toEqual({ typed: true, finished: false, whole: false, problem: undefined });
});

test("the time the last line is paused does not count as typing, so a click after it shows the line whole", async () => {
  expect(await new LastLineOrder(0, () => {}).clickedAfter(50, 25)).toEqual({ typed: false, finished: false, whole: true, problem: undefined });
});
