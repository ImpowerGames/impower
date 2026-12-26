const LEAD = 3;

const MAX_SAMPLES = 15;

export interface GrowthSample {
  before: number;
  long: number;
  after: number;
}

export type GrowthVote = "within" | "crossed" | "undecided";

export interface GrowthEvaluation {
  ok: boolean;
  samples: GrowthSample[];
  votes: GrowthVote[];
  summary: string;
}

export interface MeasureGrowthOptions {
  shortRuns?: number;
  maxRatio: number;
  slackMs?: number;
  now?: () => number;
}

export function voteOnSample(
  { before, long, after }: GrowthSample,
  maxRatio: number,
  slackMs = 0,
): GrowthVote {
  if (long < maxRatio * Math.min(before, after) + slackMs) {
    return "within";
  }
  if (long >= maxRatio * Math.max(before, after) + slackMs) {
    return "crossed";
  }
  return "undecided";
}

const describeSample = ({ before, long, after }: GrowthSample, vote: GrowthVote) =>
  `${long.toFixed(1)}ms between ${before.toFixed(1)}ms and ${after.toFixed(1)}ms (${vote})`;

export async function measureGrowth(
  runShort: () => unknown,
  runLong: () => unknown,
  options: MeasureGrowthOptions,
): Promise<GrowthEvaluation> {
  const { shortRuns = 1, maxRatio, slackMs = 0, now = () => performance.now() } = options;
  const repeat = async (run: () => unknown, runs: number) => {
    for (let i = 0; i < runs; i++) {
      await run();
    }
  };
  const timed = async (run: () => unknown, runs: number) => {
    const start = now();
    await repeat(run, runs);
    return (now() - start) / runs;
  };
  const samples: GrowthSample[] = [];
  const votes: GrowthVote[] = [];
  let within = 0;
  let crossed = 0;
  let before = await timed(runShort, shortRuns);
  while (true) {
    const long = await timed(runLong, 1);
    const after = await timed(runShort, shortRuns);
    const sample = { before, long, after };
    const vote = voteOnSample(sample, maxRatio, slackMs);
    samples.push(sample);
    votes.push(vote);
    if (vote === "within") within++;
    if (vote === "crossed") crossed++;
    if (Math.abs(within - crossed) >= LEAD || samples.length >= MAX_SAMPLES) break;
    before = after;
    if (crossed > 0) {
      await repeat(runShort, crossed);
      before = await timed(runShort, shortRuns);
    }
  }
  return {
    ok: within > crossed,
    samples,
    votes,
    summary: `${crossed} of ${samples.length} long runs crossed ${maxRatio} times the short runs around them: ${samples.map((sample, i) => describeSample(sample, votes[i]!)).join(", ")}`,
  };
}
