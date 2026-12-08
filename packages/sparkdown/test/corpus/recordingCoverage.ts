import type { RunnerTestFile } from "vitest";
import { casesRecordedFrom } from "./caseFiles";
import type { UnrecordedTest } from "./caseFormat";
import { areaOfTestFile } from "./caseNames";
import { repoPathOf } from "./coveredFolders";
import { testsOf, titlesOf, type RecordedTest, type SettledStory } from "./recordedTests";

const nameOf = (test: RecordedTest): string => titlesOf(test).join(" > ");

const ranToAPass = (test: RecordedTest): boolean => test.result?.state === "pass";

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
  const held = casesRecordedFrom(corpusRoot, areaOfTestFile(file.filepath), path);
  const problems: string[] = [];

  for (const test of tests) {
    if (!ranToAPass(test)) {
      continue;
    }
    const name = nameOf(test);
    const stories = settled.filter((story) => story.test === test).map((story) => story.outcome);
    const unrecordable = stories.flatMap((outcome) => (outcome.kind === "unrecordable" ? [outcome.reason] : []));
    const entry = listed.get(name);
    const cases = held.get(name) ?? [];
    if (stories.length > 0 && unrecordable.length === 0) {
      if (entry) {
        problems.push(`${name} is recorded, and unrecorded.jsonl also lists it.`);
      }
      if (cases.length < stories.length) {
        problems.push(
          `${name} records ${stories.length} case${stories.length === 1 ? "" : "s"}, and the corpus holds ${cases.length} recorded from it; record it with SPARKDOWN_CORPUS_RECORD=1.`,
        );
      } else if (cases.length > stories.length) {
        problems.push(
          `${name} records ${stories.length} case${stories.length === 1 ? "" : "s"}, and the corpus holds ${cases.length} recorded from it (${cases.join(", ")}); delete them and record it again.`,
        );
      }
      continue;
    }
    if (cases.length > 0) {
      problems.push(`${cases.join(", ")} recorded from ${name}, which records no case now; delete them.`);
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

  for (const [test, cases] of held) {
    if (!names.has(test)) {
      problems.push(`${cases.join(", ")} recorded from ${test}, and ${path} holds no test of that name; delete them.`);
    }
  }

  return problems;
};
