import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { listCases } from "./caseFiles";
import { MAIN_FILE } from "./caseFormat";
import { CaseRecorder, FILE_UNRECORDABLE, recordedStory } from "./recordedStory";

const corpusRoot = mkdtempSync(join(tmpdir(), "corpus-file-rule-"));
const recording = new CaseRecorder(corpusRoot);

afterAll(() => {
  rmSync(corpusRoot, { recursive: true, force: true });
});

test.fails("a test that is expected to fail", () => {
  expect("Hello.\n").toBe("Goodbye.\n");
});

test("a passing test that plays a story beside it", () => {
  const { story } = recordedStory(new Map([[MAIN_FILE, "scene start\n  Hello.\nend\n"]]), "story", recording);
  expect(story.Continue()).toBe("Hello.\n");
});

test("writes no case from a file that holds a test expected to fail, and says why", () => {
  expect(recording.finish()).toEqual([
    {
      kind: "unrecordable",
      id: "corpus-recorder-file-rule/a-passing-test-that-plays-a-story-beside-it",
      reason: FILE_UNRECORDABLE,
    },
  ]);
  expect(listCases(corpusRoot)).toEqual([]);
});
