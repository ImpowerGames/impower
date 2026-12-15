import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunnerTestFile } from "vitest";
import { afterAll, describe, expect, test } from "vitest";
import { MAIN_FILE, type UnrecordedTest } from "./caseFormat";
import { REPO_ROOT } from "./corpusRoot";
import { recordCase } from "./recordCase";
import type { RecordedTest, SettledStory } from "./recordedStory";
import { recordedStory, testUnrecordableReason } from "./recordedStory";
import { outsidePlaysOf } from "./outsidePlays";
import { coverageProblems, type FileScope } from "./recordingCoverage";

const PATH = "packages/sparkdown/test/runtime/FakeRuntime.test.ts";
const AREA = "fake-runtime";

const corpusRoot = mkdtempSync(join(tmpdir(), "recording-coverage-"));

afterAll(() => {
  rmSync(corpusRoot, { recursive: true, force: true });
});

const fileOf = (
  states: Record<string, string>,
  path = PATH,
): { file: RunnerTestFile; tests: Map<string, RecordedTest> } => {
  const file = { type: "suite", name: path, filepath: join(REPO_ROOT, path), tasks: [] as unknown[] } as unknown as RunnerTestFile;
  const tests = new Map<string, RecordedTest>();
  for (const [name, state] of Object.entries(states)) {
    const task = { type: "test", name, suite: file, file, result: { state } } as unknown as RecordedTest;
    (file.tasks as unknown[]).push(task);
    tests.set(name, task);
  }
  return { file, tests };
};

const line = (testName: string): UnrecordedTest => ({
  file: PATH,
  test: testName,
  reason: "It reads the evaluation stack.",
  fate: "It stays a test of the TypeScript VM.",
});

const recordable = (test: RecordedTest, name: string): SettledStory => ({
  test,
  outcome: { kind: "recordable", id: `${AREA}/${name}` },
});

const writeCaseFrom = (name: string, testName: string, context: Parameters<typeof recordedStory>[2]): void => {
  const { story } = recordedStory(new Map([[MAIN_FILE, "scene start\n  Hello.\nend\n"]]), "story", context, null);
  story.ContinueMaximally();
  recordCase(corpusRoot, story, { area: AREA, name, layer: "story", recordedFrom: { file: PATH, test: testName } });
};

describe("the coverage of a test file by the corpus", () => {
  test("a recorded test whose case is in the corpus is covered", (context) => {
    writeCaseFrom("plays", "plays", context);
    const { file, tests } = fileOf({ plays: "pass" });
    expect(coverageProblems(corpusRoot, file, [recordable(tests.get("plays")!, "plays")], [])).toEqual([]);
  });

  test("a recordable story whose case is missing is named, with how to record it", () => {
    const { file, tests } = fileOf({ plays: "pass", "plays again": "pass" });
    const problems = coverageProblems(
      corpusRoot,
      file,
      [recordable(tests.get("plays")!, "plays"), recordable(tests.get("plays again")!, "plays-again")],
      [],
    );
    expect(problems).toEqual(["plays again records 1 case, and the corpus holds none recorded from it; record it with SPARKDOWN_CORPUS_RECORD=1."]);
  });

  test("a test with no story needs a line on the unrecorded list", () => {
    const { file, tests } = fileOf({ plays: "pass", compiles: "pass" });
    const settled = [recordable(tests.get("plays")!, "plays")];
    const [problem, ...rest] = coverageProblems(corpusRoot, file, settled, []);
    expect(rest).toEqual([]);
    expect(problem).toMatch(/^compiles has no case and no line in unrecorded\.jsonl: it plays no story through the recording harness\./);
    expect(problem).toContain(JSON.stringify({ file: PATH, test: "compiles" }));
    expect(coverageProblems(corpusRoot, file, settled, [line("compiles")])).toEqual([]);
  });

  test("a test whose story cannot be recorded needs a line, and the problem gives the reason", () => {
    const { file, tests } = fileOf({ plays: "pass", ticks: "pass" });
    const settled: SettledStory[] = [
      recordable(tests.get("plays")!, "plays"),
      { test: tests.get("ticks")!, outcome: { kind: "unrecordable", id: `${AREA}/ticks`, reason: "its external tick returns more than one value" } },
    ];
    expect(coverageProblems(corpusRoot, file, settled, [])).toEqual([
      expect.stringMatching(/^ticks has no case and no line in unrecorded\.jsonl: its external tick returns more than one value\./),
    ]);
    expect(coverageProblems(corpusRoot, file, settled, [line("ticks")])).toEqual([]);
  });

  test("a recorded test that is also listed is refused", () => {
    const { file, tests } = fileOf({ plays: "pass" });
    expect(coverageProblems(corpusRoot, file, [recordable(tests.get("plays")!, "plays")], [line("plays")])).toEqual([
      "plays is recorded, and unrecorded.jsonl also lists it.",
    ]);
  });

  test("a line naming a test the file does not hold is stale", () => {
    const { file, tests } = fileOf({ plays: "pass" });
    expect(
      coverageProblems(corpusRoot, file, [recordable(tests.get("plays")!, "plays")], [line("gone"), { ...line("gone"), file: "packages/sparkdown/test/runtime/Other.test.ts" }]),
    ).toEqual([`unrecorded.jsonl lists gone, and ${PATH} holds no test of that name.`]);
  });

  test("a case recorded from a test the file no longer holds, or that no longer records it, is stale", (context) => {
    writeCaseFrom("renamed", "renamed", context);
    writeCaseFrom("stopped", "stopped", context);
    const { file, tests } = fileOf({ plays: "pass", stopped: "pass" });
    expect(coverageProblems(corpusRoot, file, [recordable(tests.get("plays")!, "plays")], [line("stopped")])).toEqual([
      `${AREA}/stopped recorded from stopped, which records no case now; delete them.`,
      `${AREA}/renamed recorded from renamed, and ${PATH} holds no test of that name; delete them.`,
    ]);
  });

  test("a failed test is left to its own failure", () => {
    const { file, tests } = fileOf({ plays: "pass", renamed: "fail", stopped: "fail", broken: "fail" });
    expect(coverageProblems(corpusRoot, file, [recordable(tests.get("plays")!, "plays")], [])).toEqual([]);
  });

  test("counts a test's cases by the test they were recorded from, whatever names they took", () => {
    const { file, tests } = fileOf({ plays: "pass", renamed: "skip", stopped: "skip" });
    expect(coverageProblems(corpusRoot, file, [recordable(tests.get("plays")!, "plays-under-another-name")], [])).toEqual([]);
  });

  test("names a test that holds more cases than it records now", (context) => {
    writeCaseFrom("plays-2", "plays", context);
    const { file, tests } = fileOf({ plays: "pass", renamed: "skip", stopped: "skip" });
    expect(coverageProblems(corpusRoot, file, [recordable(tests.get("plays")!, "plays")], [])).toEqual([
      `plays records 1 case, and the corpus holds 2 recorded from it (${AREA}/plays, ${AREA}/plays-2); delete them and record it again.`,
    ]);
  });

  test("names a test that holds some of the cases it records now, with how to record them all", () => {
    const { file, tests } = fileOf({ plays: "pass", renamed: "skip", stopped: "skip" });
    const plays = tests.get("plays")!;
    expect(coverageProblems(corpusRoot, file, [recordable(plays, "plays"), recordable(plays, "plays-2"), recordable(plays, "plays-3")], [])).toEqual([
      `plays records 3 cases, and the corpus holds 2 recorded from it (${AREA}/plays, ${AREA}/plays-2); delete them and record it again.`,
    ]);
  });

  test("holds a test expected to fail, which records no case, to a line", () => {
    const { file, tests } = fileOf({ plays: "skip", renamed: "skip", stopped: "skip", "fails on purpose": "pass" });
    (tests.get("fails on purpose") as { fails?: boolean }).fails = true;
    expect(coverageProblems(corpusRoot, file, [], [])).toEqual([
      expect.stringMatching(/^fails on purpose has no case and no line in unrecorded\.jsonl: it plays no story/),
    ]);
    expect(coverageProblems(corpusRoot, file, [], [line("fails on purpose")])).toEqual([]);
  });

  test("a line for the whole of a file is refused where every test has a case or a line of its own", () => {
    const path = "packages/sparkdown/test/runtime/WholeRuntime.test.ts";
    const { file } = fileOf({ compiles: "pass" }, path);
    expect(coverageProblems(corpusRoot, file, [], [wholeLine(path)])).toEqual([
      `unrecorded.jsonl lists the whole of ${path}, and every test of its folder has a case or a line of its own.`,
    ]);
  });
});

const STORY_PATH = "packages/sparkdown/test/compiler/fakeCompiler.test.ts";

const storyFileOf = (states: Record<string, string>) => fileOf(states, STORY_PATH);

const wholeLine = (file: string): UnrecordedTest => ({
  file,
  reason: "It tests the chunk store.",
  fate: "It stays in TypeScript with the compiler.",
});

const storyTests = (...outsidePlays: string[]): FileScope => ({ coverage: "story-tests", outsidePlays });

const OUTSIDE = "ProgramStory from src/program/ProgramStory";

describe("the coverage of a program or compiler test file by the corpus", () => {
  test("a test that plays no story is a check of the compiler and needs no line", () => {
    const { file } = storyFileOf({ compiles: "pass" });
    expect(coverageProblems(corpusRoot, file, [], [], storyTests())).toEqual([]);
  });

  test("a test expected to fail that plays a story needs a line, and one that plays none needs nothing", () => {
    const { file, tests } = storyFileOf({ "fails on purpose": "pass", "fails to compile": "pass" });
    for (const name of ["fails on purpose", "fails to compile"]) {
      (tests.get(name) as { fails?: boolean }).fails = true;
    }
    const reason = testUnrecordableReason(tests.get("fails on purpose")!)!;
    const settled: SettledStory[] = [
      { test: tests.get("fails on purpose")!, outcome: { kind: "unrecordable", id: "fake-compiler/fails-on-purpose", reason } },
    ];
    expect(coverageProblems(corpusRoot, file, settled, [], storyTests())).toEqual([
      expect.stringMatching(/^fails on purpose has no case and no line in unrecorded\.jsonl: it is expected to fail/),
    ]);
    expect(coverageProblems(corpusRoot, file, settled, [{ ...line("fails on purpose"), file: STORY_PATH }], storyTests())).toEqual([]);
  });

  test("a story that cannot be recorded still needs a line", () => {
    const { file, tests } = storyFileOf({ ticks: "pass" });
    const settled: SettledStory[] = [
      { test: tests.get("ticks")!, outcome: { kind: "unrecordable", id: "fake-compiler/ticks", reason: "its script read the clock" } },
    ];
    expect(coverageProblems(corpusRoot, file, settled, [], storyTests())).toEqual([
      expect.stringMatching(/^ticks has no case and no line in unrecorded\.jsonl: its script read the clock\./),
    ]);
  });

  test("a file that plays stories outside the recording harness needs a line, and the problem names what it imports", () => {
    const { file } = storyFileOf({ plays: "pass" });
    expect(coverageProblems(corpusRoot, file, [], [], storyTests(OUTSIDE))).toEqual([
      `${STORY_PATH} plays stories outside the recording harness through ${OUTSIDE}; record them through the harness, list the tests that cannot be recorded, or list the whole file in unrecorded.jsonl.`,
    ]);
    expect(coverageProblems(corpusRoot, file, [], [{ ...line("plays"), file: STORY_PATH }], storyTests(OUTSIDE))).toEqual([]);
  });

  test("a line for the whole file covers every test of a file that plays outside the recording harness", () => {
    const { file } = storyFileOf({ plays: "pass", compiles: "pass" });
    expect(coverageProblems(corpusRoot, file, [], [wholeLine(STORY_PATH)], storyTests(OUTSIDE))).toEqual([]);
  });

  test("a line for the whole of a file that plays nothing outside the recording harness is stale", () => {
    const { file } = storyFileOf({ compiles: "pass" });
    expect(coverageProblems(corpusRoot, file, [], [wholeLine(STORY_PATH)], storyTests())).toEqual([
      `unrecorded.jsonl lists the whole of ${STORY_PATH}, which plays no story outside the recording harness; remove the line.`,
    ]);
  });

  test("a line for the whole of a file is refused beside lines for its tests, or when its tests record", () => {
    const { file, tests } = storyFileOf({ plays: "pass" });
    const settled = [recordable(tests.get("plays")!, "plays")];
    expect(
      coverageProblems(corpusRoot, file, settled, [wholeLine(STORY_PATH), { ...line("plays"), file: STORY_PATH }], storyTests(OUTSIDE)),
    ).toEqual([
      `unrecorded.jsonl lists the whole of ${STORY_PATH} and some of its tests as well.`,
      `unrecorded.jsonl lists the whole of ${STORY_PATH}, and its tests record stories; list only the tests that cannot be recorded.`,
    ]);
  });
});

describe("the stories a test file plays outside the recording harness", () => {
  const at = "packages/sparkdown/test/program/fake.test.ts";

  test("are the value imports of VM modules and of the harnesses that make stories of their own", () => {
    const source = [
      'import { describe } from "vitest";',
      'import { ProgramStory } from "../../src/program/ProgramStory";',
      'import type { ObjectValue } from "../../src/runtime/Value";',
      'import { type Value, IntValue } from "../../src/runtime/Value";',
      'import { testCompiler, testStory } from "../engineUnderTest";',
      'import {\n  compileScript,\n  recordedScript,\n} from "./programHarness";',
      'import * as scopes from "./programScopes";',
    ].join("\n");
    expect(outsidePlaysOf(source, at)).toEqual([
      "ProgramStory from src/program/ProgramStory",
      "IntValue from src/runtime/Value",
      "testStory from test/engineUnderTest",
      "* from test/program/programScopes",
    ]);
  });

  test("are none for a file that compiles and records only", () => {
    const source = [
      'import { compileScript, recordedScript, storyBeats } from "./programHarness";',
      'import { testCompiler } from "../engineUnderTest";',
      'import type { ProgramStory } from "../../src/program/ProgramStory";',
    ].join("\n");
    expect(outsidePlaysOf(source, at)).toEqual([]);
  });
});
