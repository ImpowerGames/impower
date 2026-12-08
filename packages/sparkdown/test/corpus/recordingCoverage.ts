import { existsSync } from "node:fs";
import type { RunnerTestFile } from "vitest";
import { caseFolder, listCases, readCaseMarks } from "./caseFiles";
import { caseIdOf, type UnrecordedTest } from "./caseFormat";
import { areaOfTestFile } from "./caseNames";
import { repoPathOf, type Coverage } from "./coveredFolders";
import { passedFinally, testsOf, titlesOf, type RecordedTest, type SettledStory } from "./recordedTests";

const nameOf = (test: RecordedTest): string => titlesOf(test).join(" > ");

export interface FileScope {
  readonly coverage: Coverage;
  readonly outsidePlays: readonly string[];
}

const EVERY_TEST: FileScope = { coverage: "every-test", outsidePlays: [] };

export const coverageProblems = (
  corpusRoot: string,
  file: RunnerTestFile,
  settled: readonly SettledStory[],
  unrecorded: readonly UnrecordedTest[],
  scope: FileScope = EVERY_TEST,
): string[] => {
  const path = repoPathOf(file);
  const tests = testsOf(file);
  const names = new Set(tests.map(nameOf));
  const lines = unrecorded.filter((entry) => entry.file === path);
  const wholeFile = lines.find((entry) => entry.test === undefined);
  const listed = new Map(lines.flatMap((entry) => (entry.test === undefined ? [] : [[entry.test, entry] as const])));
  const problems: string[] = [];
  const expectedCases = new Map<string, string>();

  if (wholeFile) {
    if (scope.coverage === "every-test") {
      problems.push(`unrecorded.jsonl lists the whole of ${path}, and every test of its folder has a case or a line of its own.`);
    } else if (scope.outsidePlays.length === 0) {
      problems.push(`unrecorded.jsonl lists the whole of ${path}, which plays no story outside the recording harness; remove the line.`);
    }
    if (listed.size > 0) {
      problems.push(`unrecorded.jsonl lists the whole of ${path} and some of its tests as well.`);
    }
    if (settled.some((story) => story.outcome.kind !== "unrecordable")) {
      problems.push(`unrecorded.jsonl lists the whole of ${path}, and its tests record stories; list only the tests that cannot be recorded.`);
    }
  } else if (scope.coverage === "story-tests" && scope.outsidePlays.length > 0 && listed.size === 0) {
    problems.push(
      `${path} plays stories outside the recording harness through ${scope.outsidePlays.join("; ")}; record them through the harness, list the tests that cannot be recorded, or list the whole file in unrecorded.jsonl.`,
    );
  }

  for (const test of wholeFile ? [] : tests) {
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
    if (!entry && !(stories.length === 0 && scope.coverage === "story-tests")) {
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
