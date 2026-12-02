import { caseIdOf, type CorpusCase, type Plain, type StepRecord } from "./caseFormat";
import { CasePlayer } from "./CasePlayer";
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

export const replayCase = (corpusCase: CorpusCase): void => {
  const player = new CasePlayer(new CaseProgram(corpusCase.project), corpusCase.edits);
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
