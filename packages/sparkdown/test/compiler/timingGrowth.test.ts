import { describe, expect, test } from "vitest";
import { evaluateGrowthPairs, measureGrowth, type GrowthPair } from "./timingGrowth";

describe("interleaved growth comparison", () => {
  test("passes linear growth and ignores load spikes in one or two samples", () => {
    const clean: GrowthPair[] = [
      { short: 2, long: 8 },
      { short: 2.1, long: 8.2 },
      { short: 1.9, long: 7.8 },
      { short: 2, long: 8.1 },
      { short: 2, long: 7.9 },
    ];
    expect(evaluateGrowthPairs(clean, 8, 40).ok).toBe(true);

    const oneSpike: GrowthPair[] = [
      { short: 2, long: 8 },
      { short: 2, long: 800 },
      { short: 2, long: 8 },
      { short: 2, long: 8 },
      { short: 2, long: 8 },
    ];
    expect(evaluateGrowthPairs(oneSpike, 8, 40).ok).toBe(true);

    const twoSpikes: GrowthPair[] = [
      { short: 2, long: 800 },
      { short: 2, long: 8 },
      { short: 2, long: 900 },
      { short: 2, long: 8 },
      { short: 2, long: 8 },
    ];
    expect(evaluateGrowthPairs(twoSpikes, 8, 40).ok).toBe(true);
  });

  test("passes under a uniform machine slowdown", () => {
    const slowed: GrowthPair[] = [
      { short: 15, long: 60 },
      { short: 14, long: 56 },
      { short: 16, long: 64 },
      { short: 15, long: 59 },
      { short: 15, long: 61 },
    ];
    expect(evaluateGrowthPairs(slowed, 8, 40).ok).toBe(true);
  });

  test("fails when growth is quadratic across samples", () => {
    const quadratic: GrowthPair[] = [
      { short: 10, long: 160 },
      { short: 10, long: 165 },
      { short: 10, long: 158 },
      { short: 10, long: 162 },
      { short: 10, long: 159 },
    ];
    expect(evaluateGrowthPairs(quadratic, 8, 40).ok).toBe(false);
  });

  test("alternates short and long across interleaved pairs with injected timings", async () => {
    const order: string[] = [];
    const durations = [2, 8, 800, 2, 2, 8, 8, 2, 2, 8];
    let clock = 0;
    let index = 0;
    const step = () => {
      clock += durations[index++]!;
    };
    const result = await measureGrowth(
      () => {
        order.push("short");
        step();
      },
      () => {
        order.push("long");
        step();
      },
      { pairs: 5, maxRatio: 8, slackMs: 40, now: () => clock },
    );
    expect(order).toEqual([
      "short",
      "long",
      "long",
      "short",
      "short",
      "long",
      "long",
      "short",
      "short",
      "long",
    ]);
    expect(result.ok).toBe(true);
    expect(result.median).toEqual({ short: 2, long: 8 });
  });
});
