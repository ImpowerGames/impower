import type { RunnerTask, RunnerTestCase, TaskContext } from "vitest";
import { getCurrentTest } from "vitest/suite";
import { withTestExternals } from "../engineUnderTest";
import { CaseExistsError } from "./caseFiles";
import { caseIdOf, type Files, type Layer } from "./caseFormat";
import { areaOfTestFile, caseNameOfTest, titlesShareCaseName } from "./caseNames";
import { CaseProgram } from "./CaseProgram";
import { CORPUS_ROOT } from "./corpusRoot";
import { isCovered, repoPathOf } from "./coveredFolders";
import { CorpusStory } from "./CorpusStory";
import { recordCase, storyUnrecordableReason, type CaseIdentity, type RecordOutcome } from "./recordCase";

export interface RecordedStory {
  readonly story: CorpusStory;
  readonly program: CaseProgram;
}

export type RecordingContext = TaskContext<RunnerTestCase>;

export type RecordedTest = RecordingContext["task"];

interface MadeStory {
  readonly test: RecordedTest;
  readonly story: CorpusStory;
  readonly layer: Layer;
}

export interface SettledStory {
  readonly test: RecordedTest;
  readonly outcome: RecordOutcome;
}

export const testsOf = (task: RunnerTask): RecordedTest[] =>
  task.type === "test" ? [task as RecordedTest] : "tasks" in task ? task.tasks.flatMap(testsOf) : [];

export const titlesOf = (test: RecordedTest): string[] => {
  const titles = [test.name];
  for (let suite = test.suite; suite && suite !== test.file; suite = suite.suite) {
    titles.unshift(suite.name);
  }
  return titles;
};

interface ScheduledTask {
  readonly concurrent?: boolean;
  readonly suite?: ScheduledTask;
}

const runsConcurrently = (task: ScheduledTask | undefined): boolean =>
  task !== undefined && (task.concurrent === true || runsConcurrently(task.suite));

export interface RecordedTask extends ScheduledTask {
  readonly result?: { readonly state?: string; readonly retryCount?: number };
  readonly fails?: boolean;
  readonly retry?: number;
  readonly repeats?: number;
}

export const passedFinally = (test: RecordedTask): boolean => test.result?.state === "pass" && !test.fails;

export const testUnrecordableReason = (test: RecordedTask): string | null => {
  if ((test.retry ?? 0) > 0 || (test.repeats ?? 0) > 0 || (test.result?.retryCount ?? 0) > 0) {
    return "it is retried or repeated, and every attempt runs as the same test, so its stories cannot be tied to the attempt that passed";
  }
  if (runsConcurrently(test)) {
    return "it or a suite around it runs concurrently with other tests, so the steps of its story cannot be tied to the test that ran them";
  }
  return null;
};

export class CaseRecorder {
  protected readonly _made: MadeStory[] = [];

  constructor(readonly corpusRoot: string) {}

  track(context: RecordingContext, story: CorpusStory, layer: Layer): void {
    this._made.push({ test: context.task, story, layer });
  }

  finish(): RecordOutcome[] {
    return this.settle(true).map(({ outcome }) => outcome);
  }

  settle(write: boolean): SettledStory[] {
    const kept = this._made.splice(0).filter(({ test, story }) => passedFinally(test) && story.steps.length > 0);
    const ordinals = new Map<RecordedTest, number>();
    const owners = new Map<string, RecordedTest>();
    const reasons = new Map<RecordedTest, string>();
    for (const { test, story } of kept) {
      const reason = testUnrecordableReason(test) ?? storyUnrecordableReason(story);
      if (reason !== null && !reasons.has(test)) {
        reasons.set(test, reason);
      }
    }
    return kept.map(({ test, story, layer }): SettledStory => {
      const ordinal = (ordinals.get(test) ?? 0) + 1;
      ordinals.set(test, ordinal);
      const identity = identityOf(test, layer, ordinal);
      const id = caseIdOf(identity);
      const testReason = testUnrecordableReason(test);
      const sibling = reasons.get(test);
      const reason =
        testReason ??
        storyUnrecordableReason(story) ??
        (sibling === undefined ? null : `another story its test made cannot be recorded: ${sibling}`);
      if (reason !== null) {
        return { test, outcome: { kind: "unrecordable", id, reason } };
      }
      const owner = owners.get(id);
      if (owner !== undefined && owner !== test) {
        throw new Error(`Two tests of ${identity.recordedFrom.file} would record the case ${id}; give one of them another name.`);
      }
      owners.set(id, test);
      if (!write) {
        return { test, outcome: { kind: "recordable", id } };
      }
      try {
        return { test, outcome: recordCase(this.corpusRoot, story, identity) };
      } catch (error) {
        if (error instanceof CaseExistsError) {
          return { test, outcome: { kind: "exists", id, reason: error.message } };
        }
        throw error;
      }
    });
  }
}

const identityOf = (test: RecordedTest, layer: Layer, ordinal: number): CaseIdentity => ({
  area: areaOfTestFile(test.file.filepath),
  name: caseNameOfTest(
    test.name,
    ordinal,
    testsOf(test.file).some((other) => other !== test && titlesShareCaseName(test.name, other.name))
      ? titlesOf(test).join(" > ")
      : null,
  ),
  layer,
  recordedFrom: {
    file: repoPathOf(test.file),
    test: titlesOf(test).join(" > "),
  },
});

export const announce = (outcomes: readonly RecordOutcome[]): void => {
  for (const outcome of outcomes) {
    if (outcome.kind === "unrecordable") {
      console.warn(`corpus: ${outcome.id} was not recorded, because ${outcome.reason}.`);
    } else if (outcome.kind === "exists") {
      console.warn(`corpus: ${outcome.id} was not recorded: ${outcome.reason}`);
    }
  }
};

export const recordingRequested = process.env["SPARKDOWN_CORPUS_RECORD"] === "1";

export const sharedRecorder = new CaseRecorder(CORPUS_ROOT);

export const recordedStory = (
  sources: Files,
  layer: Layer,
  context: RecordingContext,
  recorder: CaseRecorder | null = sharedRecorder,
): RecordedStory => {
  const program = new CaseProgram(
    new Map([...sources].map(([path, text]) => [path, withTestExternals(text)])),
  );
  if (recorder === sharedRecorder && !isCovered(repoPathOf(context.task.file))) {
    throw new Error(
      `${repoPathOf(context.task.file)} is outside the folders whose tests the corpus covers, so its stories pass their own recorder.`,
    );
  }
  const story = new CorpusStory(program, sources, () => getCurrentTest() === context.task);
  recorder?.track(context, story, layer);
  if (recorder === sharedRecorder) {
    context.onTestFinished(() => story.seal());
  }
  return { story, program };
};
