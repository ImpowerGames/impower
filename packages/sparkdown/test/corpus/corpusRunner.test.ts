import { describe, expect, test } from "vitest";
import { listCases, readCase, readExemptions } from "./caseFiles";
import { caseIdOf, type CorpusCase, type StepRecord } from "./caseFormat";
import { CORPUS_ROOT } from "./corpusRoot";
import { CaseMismatch, replayCase, replayExemptedCase } from "./replayCase";
import { CASE_TIMEOUT_MS, REPLAY_SHARD_COUNT, exemptionsFor, replayFileIndices, shardAreas } from "./replayShards";
import { TYPESCRIPT_VM, VM_UNDER_TEST } from "../vmUnderTest";

const cases = listCases(CORPUS_ROOT);
const exemptions = readExemptions(CORPUS_ROOT);

describe("the VM corpus replays through pack, load and the surface", () => {
  test("the corpus holds cases", () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  test("every exemption names a case of the corpus", () => {
    const known = new Set(cases.map(caseIdOf));
    expect([...exemptions.keys()].filter((id) => !known.has(id))).toEqual([]);
  });

  test("only the TypeScript VM's replay exempts the cases on the lists", () => {
    expect(exemptionsFor(TYPESCRIPT_VM)).toEqual(exemptions);
    expect(exemptionsFor("another").size).toBe(0);
  });

  test("one replay file exists for each shard", () => {
    expect(replayFileIndices()).toEqual(Array.from({ length: REPLAY_SHARD_COUNT }, (_, i) => i + 1));
  });

  test("every area of the corpus is replayed by exactly one shard", () => {
    const assigned = shardAreas(cases, REPLAY_SHARD_COUNT).flat();
    expect(assigned.length).toBe(new Set(assigned).size);
    expect(new Set(assigned)).toEqual(new Set(cases.map(({ area }) => area)));
  });

  test("an area the corpus gains is replayed by exactly one shard", () => {
    const added = [...cases, { area: "zz-new-area", name: "a" }, { area: "zz-new-area", name: "b" }];
    const owners = shardAreas(added, REPLAY_SHARD_COUNT).filter((areas) => areas.includes("zz-new-area"));
    expect(owners).toHaveLength(1);
  });
});

describe.runIf(VM_UNDER_TEST === TYPESCRIPT_VM)("an upstream Luau file the TypeScript VM fails", () => {
  const [id, exemption] = [...exemptions].find(([key]) => key.startsWith("luau-upstream/")) ?? [];

  test("is exempted, and fails the runner at its exemption's step and field once its line is taken off the list", () => {
    expect(exemption).toBeDefined();
    const [area, name] = id!.split("/") as [string, string];
    const failure = (() => {
      try {
        replayCase(readCase(CORPUS_ROOT, { area, name }));
      } catch (error) {
        return error;
      }
      return null;
    })();
    expect(failure).toBeInstanceOf(CaseMismatch);
    expect(failure).toMatchObject({ caseId: id, step: exemption!.step, difference: { field: exemption!.field } });
  }, CASE_TIMEOUT_MS);
});

describe("a case that the VM does not match", () => {
  const EXEMPTION = {
    case: "tags-in-choice-attach-to-label-and-chosen-output-separately",
    step: 3,
    field: "stop.choices[0].tags[1]",
    reason: "Tags differ.",
    ticket: "I-1",
  };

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

  test("passes an exempted case that still differs from its records", () => {
    const changed = withRecord(readCase(CORPUS_ROOT, TAGS_IN_CHOICE), 3, (record) => {
      record.stop.choices[0].tags[1] = "three";
    });
    replayExemptedCase(changed, EXEMPTION);
  });

  test("fails an exempted case that the VM now matches, as a stale exemption", () => {
    expect(() => replayExemptedCase(readCase(CORPUS_ROOT, TAGS_IN_CHOICE), EXEMPTION)).toThrow(
      "Corpus case choices/tags-in-choice-attach-to-label-and-chosen-output-separately is exempted under I-1 (Tags differ.), and the VM now matches every record, so the exemption is stale: take the case off exemptions/choices.jsonl.",
    );
  });

  test("fails an exempted case that differs at its step but in another field, or in its field at another step", () => {
    const changed = withRecord(readCase(CORPUS_ROOT, TAGS_IN_CHOICE), 3, (record) => {
      record.stop.choices[0].tags[1] = "three";
    });
    expect(() => replayExemptedCase(changed, { ...EXEMPTION, field: "stop.choices[0].text" })).toThrow(
      /for step 3, field stop\.choices\[0\]\.text, and it now first differs elsewhere/,
    );
    expect(() => replayExemptedCase(changed, { ...EXEMPTION, step: 4 })).toThrow(
      /for step 4, field stop\.choices\[0\]\.tags\[1\], and it now first differs elsewhere/,
    );
  });

  test("fails an exempted case that differs somewhere its exemption does not name", () => {
    const changed = withRecord(readCase(CORPUS_ROOT, TAGS_IN_CHOICE), 1, (record) => {
      record.diagnostics = [{ severity: "warning", message: "Elsewhere.", address: null, declaration: "main.sd:1:1", global: 0 }];
    });
    expect(() => replayExemptedCase(changed, EXEMPTION)).toThrow(
      "Corpus case choices/tags-in-choice-attach-to-label-and-chosen-output-separately is exempted under I-1 for step 3, field stop.choices[0].tags[1], and it now first differs elsewhere: Corpus case choices/tags-in-choice-attach-to-label-and-chosen-output-separately differs at step 1 (createVm), field diagnostics[0]",
    );
  });
});
