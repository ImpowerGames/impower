import { beforeAll, describe, expect, test } from "vitest";
import { CODE_BATCHES, CONTROL_BATCHES } from "./alternatorSweep/codePlaces";
import { EXIT_BATCHES, REPORTED_CASES, type ReportedCase } from "./alternatorSweep/exits";
import { HEAD_BATCHES, HEAD_CONTROLS, HEAD_REPORTED } from "./alternatorSweep/headValues";
import { idOf, ticketsOf, withoutGaps, withTitles } from "./alternatorSweep/knownGaps";
import { compareAnswers } from "./alternatorSweep/playedSweep";
import { reportedAs } from "./alternatorSweep/reports";
import type { AnsweredBatch } from "./alternatorSweep/sweep";
import { quiet } from "./flowBodies";
import { loadOfficialLuauVm, type LuauVm } from "./officialLuauVm";

const HANG_MS = 600_000;

let luau: LuauVm;
beforeAll(async () => {
  luau = await loadOfficialLuauVm();
}, 60_000);

const sweep = (batches: readonly [title: string, batch: AnsweredBatch][]) =>
  test.for(batches)("%s", { timeout: HANG_MS }, ([, { cases }], context) => {
    const { found, wanted } = compareAnswers(cases, luau, context);
    expect(found).toEqual(wanted);
  });

describe("code outside an alternator gives the answer the sweep expects (I-5046)", () => {
  sweep(withTitles(CONTROL_BATCHES));
});

describe("a statement or value of each kind gives that answer in an alternator's arm (I-4024, I-5046)", () => {
  sweep(withoutGaps(CODE_BATCHES));
});

describe("an exit leaves the arm of a statement alternator, or of a local's whole value, as it leaves an `if` (I-5046)", () => {
  sweep(withoutGaps(EXIT_BATCHES));
});

const reportedWithoutGaps = (reported: readonly ReportedCase[]) =>
  test.for(reported.filter((checked) => ticketsOf(checked).length === 0).map((checked) => [idOf(checked), checked] as const))("%s", { timeout: HANG_MS }, ([, { script, expects }]) => {
    const { found, wanted } = quiet(() => reportedAs(script, expects));
    expect(found).toEqual(wanted);
  });

describe("an exit that an arm cannot hold is reported as the same code is outside an alternator (I-5046)", () => {
  reportedWithoutGaps(REPORTED_CASES);
});

describe("the value after `match` or `plural` chooses the same arm with and without parentheses (I-5046)", () => {
  sweep([...withTitles(HEAD_CONTROLS.answered), ...withoutGaps(HEAD_BATCHES.answered)]);
  reportedWithoutGaps(HEAD_REPORTED);
});
