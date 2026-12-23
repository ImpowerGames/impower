export interface GrowthPair {
  short: number;
  long: number;
}

export interface GrowthEvaluation {
  ok: boolean;
  median: GrowthPair;
  pairs: GrowthPair[];
  excess: number;
}

export interface MeasureGrowthOptions {
  pairs?: number;
  maxRatio: number;
  slackMs?: number;
  now?: () => number;
}

export function evaluateGrowthPairs(
  pairs: readonly GrowthPair[],
  maxRatio: number,
  slackMs = 0,
): GrowthEvaluation {
  if (pairs.length === 0) {
    throw new Error("evaluateGrowthPairs requires at least one pair");
  }
  const ranked = pairs
    .map((pair) => ({
      pair,
      excess: pair.long - (maxRatio * pair.short + slackMs),
    }))
    .sort((a, b) => a.excess - b.excess);
  const middle = ranked[Math.floor(ranked.length / 2)]!;
  return {
    ok: middle.excess < 0,
    median: middle.pair,
    pairs: [...pairs],
    excess: middle.excess,
  };
}

export async function measureGrowth(
  runShort: () => unknown,
  runLong: () => unknown,
  options: MeasureGrowthOptions,
): Promise<GrowthEvaluation> {
  const count = options.pairs ?? 5;
  const now = options.now ?? (() => performance.now());
  const timed = async (run: () => unknown) => {
    const start = now();
    await run();
    return now() - start;
  };
  const pairs: GrowthPair[] = [];
  for (let i = 0; i < count; i++) {
    if (i % 2 === 0) {
      const short = await timed(runShort);
      const long = await timed(runLong);
      pairs.push({ short, long });
    } else {
      const long = await timed(runLong);
      const short = await timed(runShort);
      pairs.push({ short, long });
    }
  }
  return evaluateGrowthPairs(pairs, options.maxRatio, options.slackMs ?? 0);
}
