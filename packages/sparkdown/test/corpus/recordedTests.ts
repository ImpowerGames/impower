import type { RunnerTask, RunnerTestCase, TaskContext } from "vitest";
import type { RecordOutcome } from "./recordCase";

export type RecordingContext = TaskContext<RunnerTestCase>;

export type RecordedTest = RecordingContext["task"];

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

export const ranToAPass = (test: RecordedTask): boolean => test.result?.state === "pass";

export const testUnrecordableReason = (test: RecordedTask): string | null => {
  if (test.fails) {
    return "it is expected to fail, so its stories do not show the behaviour it checks";
  }
  if ((test.retry ?? 0) > 0 || (test.repeats ?? 0) > 0 || (test.result?.retryCount ?? 0) > 0) {
    return "it is retried or repeated, and every attempt runs as the same test, so its stories cannot be tied to the attempt that passed";
  }
  if (runsConcurrently(test)) {
    return "it or a suite around it runs concurrently with other tests, so the steps of its story cannot be tied to the test that ran them";
  }
  return null;
};

export const recordingRequested = process.env["SPARKDOWN_CORPUS_RECORD"] === "1";

export interface SharedRecording {
  settle(write: boolean): Promise<SettledStory[]>;
  announce(outcomes: readonly RecordOutcome[]): void;
}

const SHARED = Symbol.for("impower.corpus.sharedRecording");

const holder = globalThis as { [SHARED]?: SharedRecording };

export const shareRecording = <Recording extends SharedRecording>(make: () => Recording): Recording =>
  (holder[SHARED] ??= make()) as Recording;

export const sharedRecording = (): SharedRecording | null => holder[SHARED] ?? null;
