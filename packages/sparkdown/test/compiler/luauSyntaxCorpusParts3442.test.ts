import { describe, expect, test } from "vitest";
import { listCases } from "../corpus/caseFiles";
import { caseIdOf } from "../corpus/caseFormat";
import { CORPUS_ROOT } from "../corpus/corpusRoot";
import { CORPUS_PART_COUNT, LEAST_CORPUS_CASES, corpusPart, partFileIndices } from "./luauSyntaxCorpusParts";
import { corpusCompiles } from "./luauSyntaxParity";

const indices = Array.from({ length: CORPUS_PART_COUNT }, (_, i) => i + 1);

describe("the VM corpus syntax parity check runs in parts (I-3442)", () => {
  test("one test file runs each part", () => {
    expect(partFileIndices()).toEqual(indices);
  });

  test("the parts together hold every case of the corpus once", () => {
    const names = indices.flatMap((index) => corpusPart(corpusCompiles(), index).map(({ name }) => name));
    expect(names.toSorted()).toEqual(listCases(CORPUS_ROOT).map(caseIdOf).toSorted());
    expect(new Set(names).size).toBe(names.length);
    expect(names.length).toBeGreaterThan(LEAST_CORPUS_CASES);
  });
});
