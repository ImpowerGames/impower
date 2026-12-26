import { describe, expect, test } from "vitest";
import { measureGrowth, voteOnSample } from "./timingGrowth";

const LIMITS = { maxRatio: 8, slackMs: 40 };

type Slowdown = (time: number) => number;

const machine = (slowdownAt: Slowdown) => {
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

const measureOn = (slowdownAt: Slowdown, short: number, long: number) => {
  const { now, work } = machine(slowdownAt);
  return measureGrowth(work(short), work(long), { ...LIMITS, shortRuns: 4, now });
};

const bursts =
  (quiet: number, busy: number, slowdown: number) =>
  (phase: number): Slowdown =>
  (time) =>
    (time + (phase * (quiet + busy)) / 20) % (quiet + busy) < quiet ? 1 : slowdown;

const LOADS: [what: string, slowdownAt: (phase: number) => Slowdown][] = [
  ["a quiet machine", () => () => 1],
  ["a machine slowed throughout", () => () => 5],
  ["load that starts partway", (phase) => (time) => (time < 100 + phase * 450 ? 1 : 2.5)],
  ["heavy load that starts partway", (phase) => (time) => (time < 100 + phase * 450 ? 1 : 6)],
  ["load that stops partway", (phase) => (time) => (time < 100 + phase * 1100 ? 2.5 : 1)],
  ["heavy load that stops partway", (phase) => (time) => (time < 100 + phase * 2600 ? 6 : 1)],
  ["short bursts of load", bursts(50, 50, 4)],
  ["long bursts of load with quiet gaps", bursts(1100, 1400, 4)],
  ["heavy bursts of load that leave room for a short read", bursts(600, 1000, 6)],
  ["bursts of load that keep step with the reads", bursts(600, 300, 6)],
];

const PHASES = Array.from({ length: 20 }, (_, phase) => phase);

describe("growth comparison", () => {
  test("judges a long run by the short runs on both sides of it", () => {
    expect(voteOnSample({ before: 130, long: 520, after: 130 }, 8, 40)).toBe("within");
    expect(voteOnSample({ before: 130, long: 2080, after: 130 }, 8, 40)).toBe("crossed");
    expect(voteOnSample({ before: 130, long: 1300, after: 325 }, 8, 40)).toBe("undecided");
    expect(voteOnSample({ before: 325, long: 2080, after: 130 }, 8, 40)).toBe("undecided");
  });

  test.each(LOADS)("passes linear growth on %s", async (_what, slowdownAt) => {
    for (const phase of PHASES) {
      const result = await measureOn(slowdownAt(phase), 130, 520);
      expect(result.ok, `phase ${phase}: ${result.summary}`).toBe(true);
    }
  });

  test.each(LOADS)("fails quadratic growth on %s", async (_what, slowdownAt) => {
    for (const phase of PHASES) {
      const result = await measureOn(slowdownAt(phase), 130, 2080);
      expect(result.ok, `phase ${phase}: ${result.summary}`).toBe(false);
    }
  });

  test("fails when every long run is undecided", async () => {
    let clock = 0;
    let shorts = 0;
    const result = await measureGrowth(
      () => {
        clock += shorts++ % 2 === 0 ? 100 : 300;
      },
      () => {
        clock += 1600;
      },
      { ...LIMITS, now: () => clock },
    );
    expect(new Set(result.votes)).toEqual(new Set(["undecided"]));
    expect(result.votes).toHaveLength(15);
    expect(result.ok).toBe(false);
  });

  test("runs the short side between the long runs and times it over the runs it is given", async () => {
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
    expect(order).toEqual(["short", "short", "long", "short", "short", "long", "short", "short", "long", "short", "short"]);
    expect(result.samples).toEqual(Array(3).fill({ before: 2, long: 8, after: 2 }));
    expect(result.ok).toBe(true);
  });

  test("samples until one verdict leads by three, or goes with the one ahead after 15 long runs", async () => {
    const measureLong = async (longTimes: number[]) => {
      let clock = 0;
      let taken = 0;
      return measureGrowth(
        () => {
          clock += 100;
        },
        () => {
          clock += longTimes[taken++ % longTimes.length]!;
        },
        { ...LIMITS, now: () => clock },
      );
    };
    const recovered = await measureLong([1600, 400, 400, 400, 400]);
    expect(recovered.votes).toEqual(["crossed", "within", "within", "within", "within"]);
    expect(recovered.ok).toBe(true);

    const slow = await measureLong([1600]);
    expect(slow.votes).toEqual(["crossed", "crossed", "crossed"]);
    expect(slow.ok).toBe(false);

    const mostlyCrossed = await measureLong([1600, 400]);
    expect(mostlyCrossed.votes).toHaveLength(15);
    expect(mostlyCrossed.ok).toBe(false);

    const mostlyWithin = await measureLong([400, 1600]);
    expect(mostlyWithin.votes).toHaveLength(15);
    expect(mostlyWithin.ok).toBe(true);
  });
});
