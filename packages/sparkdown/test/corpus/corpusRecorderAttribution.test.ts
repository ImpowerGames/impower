import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { listCases, readCase } from "./caseFiles";
import { MAIN_FILE, type Files } from "./caseFormat";
import { CaseRecorder, recordedStory } from "./recordedStory";

const AREA = "corpus-recorder-attribution";

const corpusRoot = mkdtempSync(join(tmpdir(), "corpus-attribution-"));
const recording = new CaseRecorder(corpusRoot);

afterAll(() => {
  rmSync(corpusRoot, { recursive: true, force: true });
});

const scene = (line: string): Files => new Map([[MAIN_FILE, `scene start\n  ${line}\nend\n`]]);

let releaseFailed: () => void = () => {};
let releaseSkipped: () => void = () => {};
let playedByFailed: Promise<void> = Promise.resolve();
let playedBySkipped: Promise<void> = Promise.resolve();

test.fails("a test that leaves a story to be played later and fails", (context) => {
  const gate = new Promise<void>((resolve) => {
    releaseFailed = resolve;
  });
  playedByFailed = gate.then(() => {
    recordedStory(scene("From the failed test."), "story", context, recording).story.Continue();
  });
  expect("played").toBe("never played");
});

test("a test that leaves a story to be played later and skips itself", (context) => {
  const gate = new Promise<void>((resolve) => {
    releaseSkipped = resolve;
  });
  playedBySkipped = gate.then(() => {
    recordedStory(scene("From the skipped test."), "story", context, recording).story.Continue();
  });
  context.skip();
});

test("a passing test that plays its own story while the others' stories play", async (context) => {
  releaseFailed();
  releaseSkipped();
  await Promise.all([playedByFailed, playedBySkipped]);
  expect(recordedStory(scene("From the passing test."), "story", context, recording).story.Continue()).toBe(
    "From the passing test.\n",
  );
});

test("credits each story to the test whose context made it, and writes only the passing test's own", () => {
  const name = "a-passing-test-that-plays-its-own-story-while-the-others-stories-play";
  expect(recording.finish()).toEqual([{ kind: "written", id: `${AREA}/${name}` }]);
  expect(listCases(corpusRoot)).toEqual([{ area: AREA, name }]);
  const written = readCase(corpusRoot, { area: AREA, name });
  expect(written.project.get(MAIN_FILE)).toBe("scene start\n  From the passing test.\nend\n");
  expect(written.marks.recordedFrom?.test).toBe("a passing test that plays its own story while the others' stories play");
});
