const MIN_PAIRS = 3;

const MAX_PAIRS = 10;

export interface GrowthPair {
  short: number;
  long: number;
}

export interface GrowthEvaluation {
  ok: boolean;
  fastest: GrowthPair;
  pairs: GrowthPair[];
  excess: number;
}

export interface MeasureGrowthOptions {
  shortRuns?: number;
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
  const fastest = {
    short: Math.min(...pairs.map((pair) => pair.short)),
    long: Math.min(...pairs.map((pair) => pair.long)),
  };
  const excess = fastest.long - (maxRatio * fastest.short + slackMs);
  return { ok: excess < 0, fastest, pairs: [...pairs], excess };
}

export async function measureGrowth(
  runShort: () => unknown,
  runLong: () => unknown,
  options: MeasureGrowthOptions,
): Promise<GrowthEvaluation> {
  const shortRuns = options.shortRuns ?? 1;
  const now = options.now ?? (() => performance.now());
  const timed = async (run: () => unknown, runs: number) => {
    const start = now();
    for (let i = 0; i < runs; i++) {
      await run();
    }
    return (now() - start) / runs;
  };
  const pairs: GrowthPair[] = [];
  while (true) {
    if (pairs.length % 2 === 0) {
      const short = await timed(runShort, shortRuns);
      const long = await timed(runLong, 1);
      pairs.push({ short, long });
    } else {
      const long = await timed(runLong, 1);
      const short = await timed(runShort, shortRuns);
      pairs.push({ short, long });
    }
    const evaluation = evaluateGrowthPairs(pairs, options.maxRatio, options.slackMs ?? 0);
    if (pairs.length >= MAX_PAIRS || (evaluation.ok && pairs.length >= MIN_PAIRS)) {
      return evaluation;
    }
  }
}
