import { describe, expect, test } from "vitest";
import { PageOrder } from "./harness/pageOrders";
import { LINES } from "./harness/swapOrders";
import { coordinator } from "./harness/reactiveDrivers";

const REPORTS_ONCE = 0.5;

const LEAVES_AFTER_MS = 300;

const BELL = `define audio.bell {
  src = "https://example.com/bell.wav"
}

`;

class WaitingLineOrder extends PageOrder {
  protected override readonly random = () => REPORTS_ONCE;

  constructor(
    protected readonly words: string,
    protected readonly typewriter: string,
  ) {
    super(0, () => {});
  }

  protected override pick<T>(from: readonly T[]): T {
    return from.includes(LEAVES_AFTER_MS as T) ? (LEAVES_AFTER_MS as T) : super.pick(from);
  }

  protected override script(): string[] {
    return [
      "MIA [receive]: W0w one >",
      "[[clear phone]]",
      "MIA [receive]: W1w after a clear >",
      "((play sound bell))",
      `MIA [receive]: ${this.words}`,
      "MIA [receive]: [[clear phone]] W3w on a new page >",
      ...Array.from({ length: LINES - 5 }, (_, n) => `MIA [receive]: W${n + 4}w one >`),
      `W${LINES - 1}w the end.`,
    ];
  }

  protected override source(script: readonly string[]): string {
    return BELL + this.typewriter + super.source(script);
  }

  async reachWaiting(): Promise<void> {
    await this.open();
    for (let i = 0; i < 400 && !(this.current() === 0 && this.finished); i += 1) {
      await this.step(16);
    }
    await this.leave(0);
    await this.step(250);
    await this.leave(1);
    for (let i = 0; i < 3; i += 1) {
      await this.step(16);
    }
    expect(this.current()).toBe(2);
    expect((this.h.game.module.ui as any).parts.swaps.waiting).toHaveLength(1);
  }

  get state() {
    const { starts, wholes, sounds } = this.lines[2]!;
    return { line: this.current(), finished: this.finished, starts: [...starts], wholes, sounds: [...sounds] };
  }

  async clickNow(): Promise<void> {
    await this.click(this.current()!, this.finished);
  }

  async runOn(times: number): Promise<void> {
    for (let i = 0; i < times; i += 1) {
      await this.step(16);
    }
  }

  get begun(): boolean {
    return coordinator(this.h)._beatStartedMS !== null;
  }
}

const STARTS_ALONE = `override typewriter.dialogue {
  start_after = "nothing"
}

`;

const AT_ONCE = [
  ["takes no time to type", "<speed=0>W2w at once", ""],
  ["types without waiting for its box", "W2w types", STARTS_ALONE],
] as const;

describe("a line whose words are kept back by the page before it has not started (#5151)", () => {
  test.each(AT_ONCE)("a click shows the words of a line that %s, and stays on it", async (_name, words, typewriter) => {
    const order = new WaitingLineOrder(words, typewriter);
    await order.reachWaiting();
    expect(order.state).toMatchObject({ line: 2, finished: false, starts: [], wholes: 0 });
    await order.clickNow();
    expect(order.state).toMatchObject({ line: 2, finished: true, starts: [], wholes: 1 });
    await order.runOn(40);
    expect(order.state).toMatchObject({ line: 2, starts: [], wholes: 1 });
  });

  test.each(AT_ONCE)("a line that %s starts once, when its words come in", async (_name, words, typewriter) => {
    const order = new WaitingLineOrder(words, typewriter);
    await order.reachWaiting();
    expect(order.begun).toBe(false);
    expect(order.state.sounds).toEqual([]);
    await order.runOn(120);
    const { starts, wholes, sounds, finished } = order.state;
    expect(starts).toHaveLength(1);
    expect(wholes).toBe(0);
    expect(finished).toBe(true);
    expect(sounds).toEqual(starts);
  });
});

test("a line that takes no time to type is never passed over in the order that showed it", async () => {
  expect(await new PageOrder(91, () => {}).play()).toBeUndefined();
}, 60_000);
