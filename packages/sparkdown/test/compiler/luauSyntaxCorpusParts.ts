import { readdirSync } from "node:fs";
import { basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { compareWithPreSlice, corpusCompiles, type ParityMismatch } from "./luauSyntaxParity";

export const CORPUS_PART_COUNT = 2;

export const LEAST_CORPUS_CASES = 3000;

export const LEAST_CORPUS_SYNTAX_ERRORS = 100;

const PART_TIMEOUT_MS = 2_400_000;

const PART_FILE = /^fastTierLuauSyntaxCorpus3385Part(\d+)\.test\.ts$/;

const partFileIndex = (fileName: string): number | null => {
  const match = PART_FILE.exec(fileName);
  return match ? Number(match[1]) : null;
};

export const partFileIndices = (): number[] =>
  readdirSync(dirname(fileURLToPath(import.meta.url)))
    .map(partFileIndex)
    .filter((index): index is number => index !== null)
    .sort((a, b) => a - b);

export const corpusPart = <T>(cases: readonly T[], index: number): T[] => cases.filter((_, i) => i % CORPUS_PART_COUNT === index - 1);

export const corpusPartOf = (fileUrl: string): void => {
  const fileName = basename(fileURLToPath(fileUrl));
  const index = partFileIndex(fileName);
  if (index === null || index < 1 || index > CORPUS_PART_COUNT) {
    throw new Error(`${fileName} names no part of the corpus from 1 to ${CORPUS_PART_COUNT}.`);
  }
  const compiles = corpusPart(corpusCompiles(), index);

  test("the part holds its share of the corpus", () => {
    expect(compiles.length).toBeGreaterThan(LEAST_CORPUS_CASES / CORPUS_PART_COUNT);
  });

  test("every case reports the same syntax errors from the fast tier, none from validateTypes, and the same diagnostics", () => {
    const mismatches: ParityMismatch[] = [];
    let syntax = 0;
    for (const compile of compiles) {
      const result = compareWithPreSlice(compile);
      syntax += result.syntax;
      if (result.mismatch) mismatches.push(result.mismatch);
    }
    expect(mismatches, JSON.stringify(mismatches.slice(0, 12), null, 1)).toEqual([]);
    expect(syntax).toBeGreaterThan(LEAST_CORPUS_SYNTAX_ERRORS / CORPUS_PART_COUNT);
  }, PART_TIMEOUT_MS);
};
