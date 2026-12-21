import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { listAreas, readAreaMarks, readUnrecorded } from "./caseFiles";
import { caseIdOf } from "./caseFormat";
import { areaOfTestFile } from "./caseNames";
import { CORPUS_ROOT, REPO_ROOT } from "./corpusRoot";
import { isCovered } from "./coveredFolders";

describe("the test files the corpus names", () => {
  test("every line of unrecorded.jsonl names a test file of a covered folder that exists", () => {
    const missing = readUnrecorded(CORPUS_ROOT)
      .map((entry) => entry.file)
      .filter((file, index, files) => files.indexOf(file) === index)
      .filter((file) => !isCovered(file) || !existsSync(join(REPO_ROOT, file)));
    expect(missing).toEqual([]);
  });

  test("every recorded case names a test file that exists, and sits in that file's area", () => {
    const marks = listAreas(CORPUS_ROOT).flatMap((area) =>
      [...readAreaMarks(CORPUS_ROOT, area)].map(([name, marks]) => ({ ref: { area, name }, marks })),
    );
    const wrong = marks.flatMap(({ ref, marks }) => {
      const recordedFrom = marks.recordedFrom;
      if (!recordedFrom) {
        return [];
      }
      if (!existsSync(join(REPO_ROOT, recordedFrom.file))) {
        return [`${caseIdOf(ref)} names ${recordedFrom.file}, which does not exist`];
      }
      return areaOfTestFile(recordedFrom.file) === ref.area ? [] : [`${caseIdOf(ref)} is outside the area of ${recordedFrom.file}`];
    });
    expect(wrong).toEqual([]);
  });
});
