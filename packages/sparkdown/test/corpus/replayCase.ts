import type { CreateVm } from "../../src/vm";
import { caseIdOf, type CorpusCase, type Exemption, type Plain, type StepRecord } from "./caseFormat";
import { CasePlayer, type CaseSource } from "./CasePlayer";
import { CaseProgram } from "./CaseProgram";
import { firstDifference, type Difference } from "./compareRecords";

const shown = (value: Plain | undefined): string =>
  value === undefined ? "nothing" : JSON.stringify(value);

export class CaseMismatch extends Error {
  constructor(
    readonly caseId: string,
    readonly step: number,
    readonly op: string,
    readonly difference: Difference,
  ) {
    super(
      `Corpus case ${caseId} differs at step ${step} (${op}), field ${difference.field}: the case expects ${shown(difference.expected)}, and the VM gave ${shown(difference.actual)}.`,
    );
    this.name = "CaseMismatch";
  }
}

const plainOf = (record: StepRecord): Plain => record as unknown as Plain;

export const replayCase = (
  corpusCase: CorpusCase,
  source: CaseSource = new CaseProgram(corpusCase.project, corpusCase.edits),
  createVm?: CreateVm,
): void => {
  const player = new CasePlayer(source, corpusCase.saves, createVm);
  corpusCase.steps.forEach((step, index) => {
    const difference = firstDifference(
      plainOf(corpusCase.expected[index]!),
      plainOf(player.play(step)),
      corpusCase.marks.tolerance,
    );
    if (difference) {
      throw new CaseMismatch(caseIdOf(corpusCase), index + 1, step.op, difference);
    }
  });
};

export const replayExemptedCase = (
  corpusCase: CorpusCase,
  exemption: Exemption,
  source?: CaseSource,
): void => {
  try {
    replayCase(corpusCase, source);
  } catch (error) {
    if (!(error instanceof CaseMismatch)) {
      throw error;
    }
    if (error.step === exemption.step && error.difference.field === exemption.field) {
      return;
    }
    throw new Error(
      `Corpus case ${caseIdOf(corpusCase)} is exempted under ${exemption.ticket} for step ${exemption.step}, field ${exemption.field}, and it now first differs elsewhere: ${error.message}`,
    );
  }
  throw new Error(
    `Corpus case ${caseIdOf(corpusCase)} is exempted under ${exemption.ticket} (${exemption.reason}), and the VM now matches every record, so the exemption is stale: take the case off exemptions/${corpusCase.area}.jsonl.`,
  );
};
