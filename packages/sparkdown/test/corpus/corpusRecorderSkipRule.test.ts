import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { listCases } from "./caseFiles";
import { MAIN_FILE } from "./caseFormat";
import { CaseRecorder, FILE_UNRECORDABLE, recordedStory } from "./recordedStory";

const corpusRoot = mkdtempSync(join(tmpdir(), "corpus-skip-rule-"));
const recording = new CaseRecorder(corpusRoot);

afterAll(() => {
  rmSync(corpusRoot, { recursive: true, force: true });
});

let release: () => void = () => {};
let played: Promise<void> = Promise.resolve();

test("a test that leaves a story to be played later and skips itself", (context) => {
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  played = gate.then(() => {
    const { story } = recordedStory(new Map([[MAIN_FILE, "scene start\n  Later.\nend\n"]]), "story", recording);
    story.Continue();
  });
  context.skip();
});

test("a passing test that makes no story while the skipped test's story plays", async () => {
  release();
  await played;
});

test("writes no case from a file in which a test skipped itself, and says why", () => {
  expect(recording.finish()).toEqual([
    {
      kind: "unrecordable",
      id: "corpus-recorder-skip-rule/a-passing-test-that-makes-no-story-while-the-skipped-test-s-story-plays",
      reason: FILE_UNRECORDABLE,
    },
  ]);
  expect(listCases(corpusRoot)).toEqual([]);
});
