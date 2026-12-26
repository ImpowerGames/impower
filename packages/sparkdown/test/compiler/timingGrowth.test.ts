import { describe, expect, test } from "vitest";
import { evaluateGrowthPairs, measureGrowth, type GrowthPair } from "./timingGrowth";

const LIMITS = { maxRatio: 8, slackMs: 40 };

const machine = (slowdownAt: (time: number) => number) => {
  let clock = 0;
  return {
    now: () => clock,
    work: (ms: number) => () => {
      for (let done = 0; done < ms; done++) {
        clock += slowdownAt(clock);
      }
    },
  };
};

const measureOn = (slowdownAt: (time: number) => number, short: number, long: number) => {
  const { now, work } = machine(slowdownAt);
  return measureGrowth(work(short), work(long), { ...LIMITS, shortRuns: 4, now });
};

const LOADS: [what: string, slowdownAt: (phase: number) => (time: number) => number][] = [
  ["a quiet machine", () => () => 1],
  ["a machine slowed throughout", () => () => 5],
  ["short bursts of load", (phase) => (time) => ((time + phase * 10) % 100 < 50 ? 1 : 4)],
  ["long bursts of load with quiet gaps", (phase) => (time) => ((time + phase * 250) % 2500 < 1100 ? 1 : 4)],
  ["heavy bursts of load that leave room for a short read", (phase) => (time) => ((time + phase * 160) % 1600 < 600 ? 1 : 6)],
];

const PHASES = Array.from({ length: 10 }, (_, phase) => phase);

describe("growth comparison", () => {
  test("passes linear growth when load slows four of five long samples", () => {
    const pairs: GrowthPair[] = [
      { short: 130, long: 1300 },
      { short: 131, long: 1288 },
      { short: 132, long: 520 },
      { short: 130, long: 1350 },
      { short: 133, long: 1290 },
    ];
    const result = evaluateGrowthPairs(pairs, 8, 40);
    expect(result.ok).toBe(true);
    expect(result.fastest).toEqual({ short: 130, long: 520 });
  });

  test("fails quadratic growth when load slows four of five short samples", () => {
    const pairs: GrowthPair[] = [
      { short: 400, long: 2080 },
      { short: 390, long: 2100 },
      { short: 130, long: 2090 },
      { short: 410, long: 2085 },
      { short: 395, long: 2095 },
    ];
    expect(evaluateGrowthPairs(pairs, 8, 40).ok).toBe(false);
  });

  test.each(LOADS)("passes linear growth on %s", async (_what, slowdownAt) => {
    for (const phase of PHASES) {
      const result = await measureOn(slowdownAt(phase), 130, 520);
      expect(result.ok, `phase ${phase}: ${JSON.stringify(result.pairs)}`).toBe(true);
    }
  });

  test.each(LOADS)("fails quadratic growth on %s", async (_what, slowdownAt) => {
    for (const phase of PHASES) {
      const result = await measureOn(slowdownAt(phase), 130, 2080);
      expect(result.ok, `phase ${phase}: ${JSON.stringify(result.pairs)}`).toBe(false);
    }
  });

  test("alternates which side runs first and times the short side over the runs it is given", async () => {
    const order: string[] = [];
    let clock = 0;
    const result = await measureGrowth(
      () => {
        order.push("short");
        clock += 2;
      },
      () => {
        order.push("long");
        clock += 8;
      },
      { ...LIMITS, shortRuns: 2, now: () => clock },
    );
    expect(order).toEqual(["short", "short", "long", "long", "short", "short", "short", "short", "long"]);
    expect(result.fastest).toEqual({ short: 2, long: 8 });
    expect(result.ok).toBe(true);
  });

  test("takes more pairs while the bound is crossed, up to the most allowed", async () => {
    const longTimes = [900, 900, 900, 900, 520];
    let clock = 0;
    let taken = 0;
    const short = () => {
      clock += 100;
    };
    const recovered = await measureGrowth(short, () => {
      clock += longTimes[taken++]!;
    }, { ...LIMITS, now: () => clock });
    expect(recovered.ok).toBe(true);
    expect(recovered.pairs).toHaveLength(5);

    const crossed = await measureGrowth(short, () => {
      clock += 1600;
    }, { ...LIMITS, now: () => clock });
    expect(crossed.ok).toBe(false);
    expect(crossed.pairs).toHaveLength(10);
  });
});
