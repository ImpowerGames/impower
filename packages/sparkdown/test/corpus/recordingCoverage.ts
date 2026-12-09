import type { RunnerTestFile } from "vitest";
import { casesRecordedFrom } from "./caseFiles";
import type { UnrecordedTest } from "./caseFormat";
import { areaOfTestFile } from "./caseNames";
import { repoPathOf, type Coverage } from "./coveredFolders";
import { testsOf, titlesOf, type RecordedTest, type SettledStory } from "./recordedTests";

const nameOf = (test: RecordedTest): string => titlesOf(test).join(" > ");

const ranToAPass = (test: RecordedTest): boolean => test.result?.state === "pass";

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
  const held = casesRecordedFrom(corpusRoot, areaOfTestFile(file.filepath), path);
  const problems: string[] = [];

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

  for (const test of tests) {
    if (!ranToAPass(test)) {
      continue;
    }
    const name = nameOf(test);
    const stories = settled.filter((story) => story.test === test).map((story) => story.outcome);
    const unrecordable = stories.flatMap((outcome) => (outcome.kind === "unrecordable" ? [outcome.reason] : []));
    const entry = listed.get(name);
    const cases = held.get(name) ?? [];
    if (!wholeFile && stories.length > 0 && unrecordable.length === 0) {
      if (entry) {
        problems.push(`${name} is recorded, and unrecorded.jsonl also lists it.`);
      }
      if (cases.length === 0) {
        problems.push(
          `${name} records ${stories.length} case${stories.length === 1 ? "" : "s"}, and the corpus holds none recorded from it; record it with SPARKDOWN_CORPUS_RECORD=1.`,
        );
      } else if (cases.length !== stories.length) {
        problems.push(
          `${name} records ${stories.length} case${stories.length === 1 ? "" : "s"}, and the corpus holds ${cases.length} recorded from it (${cases.join(", ")}); delete them and record it again.`,
        );
      }
      continue;
    }
    if (cases.length > 0) {
      problems.push(`${cases.join(", ")} recorded from ${name}, which records no case now; delete them.`);
    }
    if (!wholeFile && !entry && !(stories.length === 0 && scope.coverage === "story-tests" && !test.fails)) {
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
