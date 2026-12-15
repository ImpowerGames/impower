import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, test } from "vitest";
import { listCases, readCase } from "./caseFiles";
import { MAIN_FILE, type Files } from "./caseFormat";
import { caseNameOfTest } from "./caseNames";
import type { CorpusStory } from "./CorpusStory";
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
let setAside: CorpusStory | null = null;

test("a passing test that makes a story and sets it aside unplayed", (context) => {
  setAside = recordedStory(scene("Made by the passing test."), "story", context, recording).story;
});

test.fails("a test that plays the story another test set aside, and fails", () => {
  setAside!.Continue();
  expect("played").toBe("never played");
});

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

describe("two concurrent tests", () => {
  let releaseMaker: () => void = () => {};
  let shareStory: (story: CorpusStory) => void = () => {};
  const played = new Promise<void>((resolve) => {
    releaseMaker = resolve;
  });
  const shared = new Promise<CorpusStory>((resolve) => {
    shareStory = resolve;
  });

  test.concurrent("a concurrent test that makes a story and waits", async (context) => {
    shareStory(recordedStory(scene("Made by the waiting test."), "story", context, recording).story);
    await played;
  });

  test.concurrent("a concurrent test that plays the other's story and skips itself", async (context) => {
    (await shared).Continue();
    releaseMaker();
    context.skip();
  });
});

let releaseSequentialMaker: () => void = () => {};
let shareSequentialStory: (story: CorpusStory) => void = () => {};
const sequentialPlayed = new Promise<void>((resolve) => {
  releaseSequentialMaker = resolve;
});
const sequentialShared = new Promise<CorpusStory>((resolve) => {
  shareSequentialStory = resolve;
});

describe.concurrent("a concurrent suite holding a sequential test", () => {
  test.sequential("a sequential test in a concurrent suite that makes a story and waits", async (context) => {
    shareSequentialStory(recordedStory(scene("Made by the sequential test."), "story", context, recording).story);
    await sequentialPlayed;
  });
});

describe.concurrent("a concurrent suite beside it", () => {
  test("a test that plays the sequential test's story and skips itself", async (context) => {
    (await sequentialShared).Continue();
    releaseSequentialMaker();
    context.skip();
  });
});

describe("a story its test's afterEach plays", () => {
  let pending: CorpusStory | null = null;

  afterEach(() => {
    pending?.Continue();
    pending = null;
  });

  test("a passing test whose afterEach plays its story", (context) => {
    pending = recordedStory(scene("Played by the hook."), "story", context, recording).story;
  });
});

test("credits each story to the test whose context made it, and writes only a story its own test played", () => {
  const own = caseNameOfTest("a passing test that plays its own story while the others' stories play", 1);
  const hook = caseNameOfTest("a passing test whose afterEach plays its story", 1);
  expect(recording.finish()).toEqual([
    {
      kind: "unrecordable",
      id: `${AREA}/${caseNameOfTest("a passing test that makes a story and sets it aside unplayed", 1)}`,
      reason: "a step of its story ran while the test that made the story was not running",
    },
    {
      kind: "unrecordable",
      id: `${AREA}/${caseNameOfTest("a test that leaves a story to be played later and fails", 1)}`,
      reason: "it is expected to fail, so its stories do not show the behaviour it checks",
    },
    { kind: "written", id: `${AREA}/${own}` },
    {
      kind: "unrecordable",
      id: `${AREA}/${caseNameOfTest("a concurrent test that makes a story and waits", 1)}`,
      reason: "it or a suite around it runs concurrently with other tests, so the steps of its story cannot be tied to the test that ran them",
    },
    {
      kind: "unrecordable",
      id: `${AREA}/${caseNameOfTest("a sequential test in a concurrent suite that makes a story and waits", 1)}`,
      reason: "it or a suite around it runs concurrently with other tests, so the steps of its story cannot be tied to the test that ran them",
    },
    { kind: "written", id: `${AREA}/${hook}` },
  ]);
  expect(listCases(corpusRoot)).toEqual([
    { area: AREA, name: own },
    { area: AREA, name: hook },
  ].sort((a, b) => (a.name < b.name ? -1 : 1)));
  const written = readCase(corpusRoot, { area: AREA, name: own });
  expect(written.project.get(MAIN_FILE)).toBe("scene start\n  From the passing test.\nend\n");
  expect(written.marks.recordedFrom?.test).toBe("a passing test that plays its own story while the others' stories play");
});
