import { describe, expect, test } from "vitest";
import { HEAD_BATCHES, HEAD_CONTROLS } from "./alternatorSweep/headValues";
import { idOf, ticketsOf, withoutGaps } from "./alternatorSweep/knownGaps";
import { compareTranscripts } from "./alternatorSweep/playedSweep";
import { reportedAs } from "./alternatorSweep/reports";
import { MISPLACED_CASES, STORY_BATCHES, STORY_CONTROLS, type StoryBatch } from "./alternatorSweep/storySweep";
import { quiet } from "./flowBodies";

const HANG_MS = 600_000;

const sweep = (batches: readonly StoryBatch[]) =>
  test.for(withoutGaps(batches))("%s", { timeout: HANG_MS }, ([, { cases }], context) => {
    const { found, wanted } = compareTranscripts(cases, context);
    expect(found).toEqual(wanted);
  });

describe("story content outside a set plays as the sweep expects (I-5046)", () => {
  sweep(STORY_CONTROLS);
});

describe("story content plays the same in an option of a set over several lines, on one line and glued into a line (I-5046)", () => {
  sweep(STORY_BATCHES);

  test.for(MISPLACED_CASES.filter((misplaced) => ticketsOf(misplaced).length === 0).map((misplaced) => [idOf(misplaced), misplaced] as const))(
    "%s",
    { timeout: HANG_MS },
    ([, { script, expects }]) => {
      const { found, wanted } = quiet(() => reportedAs(script, expects));
      expect(found).toEqual(wanted);
    },
  );
});

describe("the value after a story `match` or `plural` chooses the same option with and without parentheses (I-5046)", () => {
  sweep([...HEAD_CONTROLS.storied, ...HEAD_BATCHES.storied]);
});
