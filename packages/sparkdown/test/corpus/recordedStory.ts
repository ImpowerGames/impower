import { relative, sep } from "node:path";
import { afterAll } from "vitest";
import { getCurrentTest } from "vitest/suite";
import { withTestExternals } from "../engineUnderTest";
import { caseIdOf, type Files, type Layer } from "./caseFormat";
import { areaOfTestFile, caseNameOfTest } from "./caseNames";
import { CaseProgram } from "./CaseProgram";
import { CORPUS_ROOT, REPO_ROOT } from "./corpusRoot";
import { CorpusStory } from "./CorpusStory";
import { recordCase, type CaseIdentity, type RecordOutcome } from "./recordCase";

export interface RecordedStory {
  readonly story: CorpusStory;
  readonly program: CaseProgram;
}

type RunningTest = NonNullable<ReturnType<typeof getCurrentTest>>;

interface MadeStory {
  readonly test: RunningTest;
  readonly story: CorpusStory;
  readonly layer: Layer;
}

const titlesOf = (test: RunningTest): string[] => {
  const titles = [test.name];
  for (let suite = test.suite; suite && suite !== test.file; suite = suite.suite) {
    titles.unshift(suite.name);
  }
  return titles;
};

const passed = (test: RunningTest): boolean => test.result?.state === "pass" && !test.fails;

const unrecordableReason = (test: RunningTest): string | null =>
  test.concurrent
    ? "it runs concurrently with other tests, so its stories cannot be told apart from theirs"
    : (test.retry ?? 0) > 0 || (test.repeats ?? 0) > 0
      ? "it is retried or repeated, so its stories cannot be tied to the run that passed"
      : null;

export class CaseRecorder {
  protected readonly _made: MadeStory[] = [];

  constructor(readonly corpusRoot: string) {}

  track(story: CorpusStory, layer: Layer): void {
    const test = getCurrentTest();
    if (!test) {
      throw new Error("A story is recorded as the case of the test that makes it, and no test is running.");
    }
    this._made.push({ test, story, layer });
  }

  finish(): RecordOutcome[] {
    const kept = this._made.splice(0).filter(({ test, story }) => passed(test) && story.steps.length > 0);
    const ordinals = new Map<RunningTest, number>();
    const owners = new Map<string, RunningTest>();
    return kept.map(({ test, story, layer }) => {
      const ordinal = (ordinals.get(test) ?? 0) + 1;
      ordinals.set(test, ordinal);
      const identity = identityOf(test, layer, ordinal);
      const id = caseIdOf(identity);
      const reason = unrecordableReason(test);
      if (reason !== null) {
        return { kind: "unrecordable", id, reason };
      }
      const owner = owners.get(id);
      if (owner !== undefined && owner !== test) {
        throw new Error(`Two tests of ${identity.recordedFrom.file} would record the case ${id}; give one of them another name.`);
      }
      owners.set(id, test);
      return recordCase(this.corpusRoot, story, identity);
    });
  }
}

const identityOf = (test: RunningTest, layer: Layer, ordinal: number): CaseIdentity => ({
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
    }
  }
};

const requestedRecorder =
  process.env["SPARKDOWN_CORPUS_RECORD"] === "1" ? new CaseRecorder(CORPUS_ROOT) : null;

if (requestedRecorder) {
  afterAll(() => announce(requestedRecorder.finish()));
}

export const recordedStory = (
  sources: Files,
  layer: Layer,
  recorder: CaseRecorder | null = requestedRecorder,
): RecordedStory => {
  const program = new CaseProgram(
    new Map([...sources].map(([path, text]) => [path, withTestExternals(text)])),
  );
  const story = new CorpusStory(program, sources);
  recorder?.track(story, layer);
  return { story, program };
};
