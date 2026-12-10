import { afterAll, type RunnerTestFile } from "vitest";
import { isCovered, repoPathOf } from "./coveredFolders";

const SETTLE_TIMEOUT_MS = 600_000;

afterAll(async (suite) => {
  const file = suite as RunnerTestFile;
  const { recordingRequested, sharedRecording } = await import("./recordedTests");
  const recording = sharedRecording();
  if (!isCovered(repoPathOf(file))) {
    if (recording && recordingRequested) {
      recording.announce((await recording.settle(true)).map(({ outcome }) => outcome));
    }
    return;
  }
  const settled = recording ? await recording.settle(recordingRequested) : [];
  if (recording && recordingRequested) {
    recording.announce(settled.map(({ outcome }) => outcome));
  }
  const { coverageProblems } = await import("./recordingCoverage");
  const { readUnrecorded } = await import("./caseFiles");
  const { CORPUS_ROOT } = await import("./corpusRoot");
  const problems = coverageProblems(CORPUS_ROOT, file, settled, readUnrecorded(CORPUS_ROOT));
  if (problems.length > 0) {
    throw new Error(`The corpus does not cover ${repoPathOf(file)}:\n${problems.join("\n")}`);
  }
}, SETTLE_TIMEOUT_MS);
