import { afterAll, type RunnerTestFile } from "vitest";
import { coverageOf, repoPathOf } from "./coveredFolders";

afterAll(async (suite) => {
  const file = suite as RunnerTestFile;
  const path = repoPathOf(file);
  const coverage = coverageOf(path);
  if (coverage === null) {
    return;
  }
  const { coverageProblems } = await import("./recordingCoverage");
  const { announce, recordingRequested, sharedRecorder } = await import("./recordedStory");
  const { readUnrecorded } = await import("./caseFiles");
  const { outsidePlaysOfFile } = await import("./outsidePlays");
  const settled = sharedRecorder.settle(recordingRequested);
  if (recordingRequested) {
    announce(settled.map(({ outcome }) => outcome));
  }
  const problems = coverageProblems(sharedRecorder.corpusRoot, file, settled, readUnrecorded(sharedRecorder.corpusRoot), {
    coverage,
    outsidePlays: coverage === "story-tests" ? outsidePlaysOfFile(path) : [],
  });
  if (problems.length > 0) {
    throw new Error(`The corpus does not cover ${path}:\n${problems.join("\n")}`);
  }
});
