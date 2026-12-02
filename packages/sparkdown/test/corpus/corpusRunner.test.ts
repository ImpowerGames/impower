import { describe, expect, test } from "vitest";
import { listCases, readCase, readExemptions } from "./caseFiles";
import { caseIdOf, type CorpusCase, type StepRecord } from "./caseFormat";
import { CORPUS_ROOT } from "./corpusRoot";
import { replayCase } from "./replayCase";

const cases = listCases(CORPUS_ROOT);
const exemptions = readExemptions(CORPUS_ROOT);

describe("the VM corpus replays through pack, load and the surface", () => {
  test("the corpus holds cases", () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  test("every exemption names a case whose files follow the format", () => {
    const known = new Set(cases.map(caseIdOf));
    expect([...exemptions.keys()].filter((id) => !known.has(id))).toEqual([]);
    for (const ref of cases.filter((ref) => exemptions.has(caseIdOf(ref)))) {
      readCase(CORPUS_ROOT, ref);
    }
  });

  for (const ref of cases) {
    const id = caseIdOf(ref);
    test.skipIf(exemptions.has(id))(id, () => {
      replayCase(readCase(CORPUS_ROOT, ref));
    });
  }
});

describe("a case that the VM does not match", () => {
  const TAGS_IN_CHOICE = {
    area: "choices",
    name: "tags-in-choice-attach-to-label-and-chosen-output-separately",
  };

  const withRecord = (
    corpusCase: CorpusCase,
    step: number,
    change: (record: any) => void,
  ): CorpusCase => {
    const expected = JSON.parse(JSON.stringify(corpusCase.expected)) as StepRecord[];
    change(expected[step - 1]);
    return { ...corpusCase, expected };
  };

  test("fails the replay, naming the case, the step and the field of the record that differs", () => {
    const recorded = readCase(CORPUS_ROOT, TAGS_IN_CHOICE);
    const changed = withRecord(recorded, 3, (record) => {
      record.stop.choices[0].tags[1] = "three";
    });
    expect(() => replayCase(changed)).toThrow(
      'Corpus case choices/tags-in-choice-attach-to-label-and-chosen-output-separately differs at step 3 (run), field stop.choices[0].tags[1]: the case expects "three", and the VM gave "two".',
    );
  });

  test("names a field the VM gave and the case does not expect", () => {
    const recorded = readCase(CORPUS_ROOT, TAGS_IN_CHOICE);
    const changed = withRecord(recorded, 5, (record) => {
      delete record.stop.last.tags;
    });
    expect(() => replayCase(changed)).toThrow(
      'differs at step 5 (run), field stop.last.tags: the case expects nothing, and the VM gave ["one","three"].',
    );
  });
});
