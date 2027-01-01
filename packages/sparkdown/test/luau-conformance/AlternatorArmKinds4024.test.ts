import { beforeAll, describe, expect, test } from "vitest";
import { CODE_BATCHES, CONTROL_BATCHES } from "./alternatorSweep/codePlaces";
import { EXIT_BATCHES, REPORTED_CASES } from "./alternatorSweep/exits";
import { HEAD_BATCHES, HEAD_CONTROLS } from "./alternatorSweep/headValues";
import { idOf, ticketsOf, withoutGaps } from "./alternatorSweep/knownGaps";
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

const sweep = (batches: readonly AnsweredBatch[]) =>
  test.for(withoutGaps(batches))("%s", { timeout: HANG_MS }, ([, { cases }], context) => {
    const { found, wanted } = compareAnswers(cases, luau, context);
    expect(found).toEqual(wanted);
  });

describe("code outside an alternator gives the answer the sweep expects (I-5046)", () => {
  sweep(CONTROL_BATCHES);
});

describe("a statement or value of each kind gives that answer in an alternator's arm (I-4024, I-5046)", () => {
  sweep(CODE_BATCHES);
});

describe("an exit leaves the arm of a statement alternator, or of a local's whole value, as it leaves an `if` (I-5046)", () => {
  sweep(EXIT_BATCHES);
});

describe("an exit that an arm cannot hold is reported as the same code is outside an alternator (I-5046)", () => {
  test.for(REPORTED_CASES.filter((reported) => ticketsOf(reported).length === 0).map((reported) => [idOf(reported), reported] as const))(
    "%s",
    { timeout: HANG_MS },
    ([, { script, expects }]) => {
      const { found, wanted } = quiet(() => reportedAs(script, expects));
      expect(found).toEqual(wanted);
    },
  );
});

describe("the value after `match` or `plural` chooses the same arm with and without parentheses (I-5046)", () => {
  sweep([...HEAD_CONTROLS.answered, ...HEAD_BATCHES.answered]);
});
