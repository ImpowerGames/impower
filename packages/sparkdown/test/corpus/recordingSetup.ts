import { afterAll, type RunnerTestFile } from "vitest";
import { isCovered, repoPathOf } from "./coveredFolders";

afterAll(async (suite) => {
  const file = suite as RunnerTestFile;
  if (!isCovered(repoPathOf(file))) {
    return;
  }
  const { coverageProblems } = await import("./recordingCoverage");
  const { announce, recordingRequested, sharedRecorder } = await import("./recordedStory");
  const { readUnrecorded } = await import("./caseFiles");
  const settled = sharedRecorder.settle(recordingRequested);
  if (recordingRequested) {
    announce(settled.map(({ outcome }) => outcome));
  }
  const problems = coverageProblems(sharedRecorder.corpusRoot, file, settled, readUnrecorded(sharedRecorder.corpusRoot));
  if (problems.length > 0) {
    throw new Error(`The corpus does not cover ${repoPathOf(file)}:\n${problems.join("\n")}`);
  }
});
