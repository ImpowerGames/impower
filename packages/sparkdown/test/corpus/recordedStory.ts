import { relative, sep } from "node:path";
import { afterAll, type RunnerTestCase, type TaskContext } from "vitest";
import { getCurrentTest } from "vitest/suite";
import { withTestExternals } from "../engineUnderTest";
import { CaseExistsError } from "./caseFiles";
import { caseIdOf, type Files, type Layer } from "./caseFormat";
import { areaOfTestFile, caseNameOfTest } from "./caseNames";
import { CaseProgram } from "./CaseProgram";
import { CORPUS_ROOT, REPO_ROOT } from "./corpusRoot";
import { CorpusStory } from "./CorpusStory";
import { loadOfficialLuauVm } from "../luau-conformance/officialLuauVm";
import { recordCase, storyUnrecordableReason, type CaseIdentity, type LuauOracle, type RecordOutcome } from "./recordCase";

export interface RecordedStory {
  readonly story: CorpusStory;
  readonly program: CaseProgram;
}

export type RecordingContext = TaskContext<RunnerTestCase>;

type RecordedTest = RecordingContext["task"];

interface MadeStory {
  readonly test: RecordedTest;
  readonly story: CorpusStory;
  readonly layer: Layer;
}

const titlesOf = (test: RecordedTest): string[] => {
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

  constructor(
    readonly corpusRoot: string,
    protected _oracle: LuauOracle | null = null,
  ) {}

  useOracle(oracle: LuauOracle): void {
    this._oracle = oracle;
  }

  track(context: RecordingContext, story: CorpusStory, layer: Layer): void {
    this._made.push({ test: context.task, story, layer });
  }

  finish(): RecordOutcome[] {
    const kept = this._made.splice(0).filter(({ test, story }) => passedFinally(test) && story.steps.length > 0);
    const ordinals = new Map<RecordedTest, number>();
    const owners = new Map<string, RecordedTest>();
    return kept.map(({ test, story, layer }) => {
      const ordinal = (ordinals.get(test) ?? 0) + 1;
      ordinals.set(test, ordinal);
      const identity = identityOf(test, layer, ordinal);
      const id = caseIdOf(identity);
      const reason = testUnrecordableReason(test) ?? storyUnrecordableReason(story);
      if (reason !== null) {
        return { kind: "unrecordable", id, reason };
      }
      const owner = owners.get(id);
      if (owner !== undefined && owner !== test) {
        throw new Error(`Two tests of ${identity.recordedFrom.file} would record the case ${id}; give one of them another name.`);
      }
      owners.set(id, test);
      try {
        return recordCase(this.corpusRoot, story, identity, this._oracle);
      } catch (error) {
        if (error instanceof CaseExistsError) {
          return { kind: "exists", id, reason: error.message };
        }
        throw error;
      }
    });
  }
}

const identityOf = (test: RecordedTest, layer: Layer, ordinal: number): CaseIdentity => ({
  area: areaOfTestFile(test.file.filepath),
  name: caseNameOfTest(test.name, ordinal),
  layer,
  recordedFrom: {
    file: relative(REPO_ROOT, test.file.filepath).split(sep).join("/"),
    test: titlesOf(test).join(" > "),
  },
});

export const announce = (outcomes: readonly RecordOutcome[]): void => {
  for (const outcome of outcomes) {
    if (outcome.kind === "unrecordable") {
      console.warn(`corpus: ${outcome.id} was not recorded, because ${outcome.reason}.`);
    } else if (outcome.kind === "exists") {
      console.warn(`corpus: ${outcome.id} was not recorded: ${outcome.reason}`);
    } else if (outcome.kind === "exempted") {
      console.warn(`corpus: ${outcome.id} was recorded with what Luau does and exempted under ${outcome.exemption.ticket}: ${outcome.exemption.reason}`);
    }
  }
};

const requestedRecorder =
  process.env["SPARKDOWN_CORPUS_RECORD"] === "1" ? new CaseRecorder(CORPUS_ROOT) : null;

if (requestedRecorder) {
  afterAll(async () => {
    requestedRecorder.useOracle({
      vm: await loadOfficialLuauVm(),
      ticket: process.env["SPARKDOWN_CORPUS_LUAU_TICKET"] || null,
    });
    announce(requestedRecorder.finish());
  });
}

export const recordedStory = (
  sources: Files,
  layer: Layer,
  context: RecordingContext,
  recorder: CaseRecorder | null = requestedRecorder,
): RecordedStory => {
  const externals = (files: Files): Files =>
    new Map([...files].map(([path, text]) => [path, withTestExternals(text)]));
  const edits = new Map<string, Files>();
  const program = new CaseProgram(externals(sources), edits);
  const story = new CorpusStory(
    program,
    sources,
    () => getCurrentTest() === context.task,
    (name, files) => edits.set(name, externals(files)),
  );
  recorder?.track(context, story, layer);
  return { story, program };
};
