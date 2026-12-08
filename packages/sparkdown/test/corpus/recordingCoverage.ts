import { existsSync } from "node:fs";
import type { RunnerTestFile } from "vitest";
import { caseFolder, listCases, readCaseMarks } from "./caseFiles";
import { caseIdOf, type UnrecordedTest } from "./caseFormat";
import { areaOfTestFile } from "./caseNames";
import { repoPathOf } from "./coveredFolders";
import { passedFinally, testsOf, titlesOf, type RecordedTest, type SettledStory } from "./recordedTests";

const nameOf = (test: RecordedTest): string => titlesOf(test).join(" > ");

export const coverageProblems = (
  corpusRoot: string,
  file: RunnerTestFile,
  settled: readonly SettledStory[],
  unrecorded: readonly UnrecordedTest[],
): string[] => {
  const path = repoPathOf(file);
  const tests = testsOf(file);
  const names = new Set(tests.map(nameOf));
  const listed = new Map(unrecorded.filter((entry) => entry.file === path).map((entry) => [entry.test, entry]));
  const problems: string[] = [];
  const expectedCases = new Map<string, string>();

  for (const test of tests) {
    if (!passedFinally(test)) {
      continue;
    }
    const name = nameOf(test);
    const stories = settled.filter((story) => story.test === test).map((story) => story.outcome);
    const unrecordable = stories.flatMap((outcome) => (outcome.kind === "unrecordable" ? [outcome.reason] : []));
    const entry = listed.get(name);
    if (stories.length > 0 && unrecordable.length === 0) {
      for (const outcome of stories) {
        expectedCases.set(outcome.id, name);
      }
      if (entry) {
        problems.push(`${name} is recorded, and unrecorded.jsonl also lists it.`);
      }
      continue;
    }
    if (!entry) {
      const why =
        stories.length === 0
          ? "it plays no story through the recording harness"
          : unrecordable.join("; ");
      problems.push(`${name} has no case and no line in unrecorded.jsonl: ${why}. ${JSON.stringify({ file: path, test: name })}`);
    }
  }

  for (const [test] of listed) {
    if (!names.has(test)) {
      problems.push(`unrecorded.jsonl lists ${test}, and ${path} holds no test of that name.`);
    }
  }

  const area = areaOfTestFile(file.filepath);
  for (const ref of listCases(corpusRoot).filter((ref) => ref.area === area)) {
    const id = caseIdOf(ref);
    const recordedFrom = readCaseMarks(corpusRoot, ref).recordedFrom;
    if (recordedFrom?.file !== path) {
      continue;
    }
    const test = tests.find((candidate) => nameOf(candidate) === recordedFrom.test);
    if (!test) {
      problems.push(`${id} was recorded from ${recordedFrom.test}, and ${path} holds no test of that name; delete the case.`);
    } else if (passedFinally(test) && expectedCases.get(id) !== recordedFrom.test) {
      problems.push(`${id} was recorded from ${recordedFrom.test}, which no longer records it; delete the case.`);
    }
  }

  for (const [id, test] of expectedCases) {
    const [caseArea, caseName] = id.split("/") as [string, string];
    const ref = { area: caseArea, name: caseName };
    if (!existsSync(caseFolder(corpusRoot, ref))) {
      problems.push(`${test} records ${id}, and the corpus holds no such case; record it with SPARKDOWN_CORPUS_RECORD=1.`);
      continue;
    }
    const recordedFrom = readCaseMarks(corpusRoot, ref).recordedFrom;
    if (recordedFrom?.file !== path || recordedFrom.test !== test) {
      problems.push(`${test} records ${id}, and the case there was recorded from another test.`);
    }
  }

  return problems;
};
