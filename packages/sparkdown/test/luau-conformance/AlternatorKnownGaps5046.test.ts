import { isDeepStrictEqual } from "node:util";
import { beforeAll, describe, expect, test } from "vitest";
import { makeUnrecordedStoryFromSource, type RecordingContext } from "../runtime/runtimeRecordingHarness";
import { KEYWORDS } from "./alternatorSweep/alternators";
import { CODE_BATCHES } from "./alternatorSweep/codePlaces";
import { EXIT_BATCHES, REPORTED_CASES } from "./alternatorSweep/exits";
import { HEAD_BATCHES, HEAD_RAISING } from "./alternatorSweep/headValues";
import { idOf, KNOWN_GAPS, sweptCases, ticketsOf, type SweptCase } from "./alternatorSweep/knownGaps";
import { compareAnswers, comparePlays, compareTranscripts } from "./alternatorSweep/playedSweep";
import { reportedAs } from "./alternatorSweep/reports";
import { MISPLACED_CASES, STORY_BATCHES } from "./alternatorSweep/storySweep";
import { quiet } from "./flowBodies";
import { loadOfficialLuauVm, type LuauVm } from "./officialLuauVm";

const HANG_MS = 7_200_000;

interface CheckedCase extends SweptCase {
  compare(context: RecordingContext): { readonly found: unknown; readonly wanted: unknown };
}

let luau: LuauVm;
beforeAll(async () => {
  luau = await loadOfficialLuauVm();
}, 60_000);

const CASES: readonly CheckedCase[] = [
  ...[...CODE_BATCHES, ...EXIT_BATCHES, ...HEAD_BATCHES.answered]
    .flatMap((batch) => sweptCases(batch))
    .map(({ swept, ...id }) => ({ ...id, compare: (context: RecordingContext) => compareAnswers([swept], luau, context, makeUnrecordedStoryFromSource) })),
  ...[...STORY_BATCHES, ...HEAD_BATCHES.storied]
    .flatMap((batch) => sweptCases(batch))
    .map(({ swept, ...id }) => ({ ...id, compare: (context: RecordingContext) => compareTranscripts([swept], context, makeUnrecordedStoryFromSource) })),
  ...[...REPORTED_CASES, ...MISPLACED_CASES].map(({ keyword, place, name, script, expects }) => ({
    keyword,
    place,
    name,
    compare: () => quiet(() => reportedAs(script, expects)),
  })),
  ...HEAD_RAISING.map(({ keyword, place, name, script, inBrackets }) => ({
    keyword,
    place,
    name,
    compare: (context: RecordingContext) => comparePlays(script, inBrackets, context),
  })),
];

const repeated = (names: readonly string[]): string[] => {
  const seen = new Set<string>();
  return names.filter((name) => seen.size === seen.add(name).size);
};

const passes = (checked: CheckedCase, context: RecordingContext): boolean => {
  try {
    const { found, wanted } = checked.compare(context);
    return isDeepStrictEqual(found, wanted);
  } catch {
    return false;
  }
};

describe("the cases of the alternator sweep that fail, each listed under the ticket that tracks it (I-5046)", () => {
  test("no two cases share a name, and each listed gap names a case once", () => {
    const names = CASES.map(idOf);
    expect(repeated(names)).toEqual([]);
    expect(repeated(KNOWN_GAPS.map((gap) => `${gap.ticket} ${idOf(gap)}`))).toEqual([]);
    const known = new Set(names);
    expect(KNOWN_GAPS.filter((gap) => !known.has(idOf(gap))).map((gap) => `${gap.ticket} ${idOf(gap)}`)).toEqual([]);
  });

  test.for(KEYWORDS)("each known gap under `%s` still fails", { timeout: HANG_MS }, (keyword, context) => {
    const fixed = CASES.filter((checked) => checked.keyword === keyword && ticketsOf(checked).length > 0)
      .filter((checked) => passes(checked, context))
      .map((checked) => `${ticketsOf(checked).join(", ")} ${idOf(checked)}`);
    expect(fixed).toEqual([]);
  });
});
