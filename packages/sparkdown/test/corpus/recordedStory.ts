import { relative, sep } from "node:path";
import { onTestFinished } from "vitest";
import { getCurrentTest } from "vitest/suite";
import { withTestExternals } from "../engineUnderTest";
import { caseIdOf, type Files, type Layer } from "./caseFormat";
import { areaOfTestFile, caseNameOfTest } from "./caseNames";
import { CaseProgram } from "./CaseProgram";
import { CORPUS_ROOT, REPO_ROOT } from "./corpusRoot";
import { CorpusStory } from "./CorpusStory";
import { recordCase, type CaseIdentity, type RecordOutcome } from "./recordCase";

export interface Recording {
  readonly corpusRoot: string;
}

export interface RecordedStory {
  readonly story: CorpusStory;
  readonly program: CaseProgram;
}

type RunningTest = NonNullable<ReturnType<typeof getCurrentTest>>;

const recordingRequested = (): Recording | null =>
  process.env["SPARKDOWN_CORPUS_RECORD"] === "1" ? { corpusRoot: CORPUS_ROOT } : null;

const storiesOfTest = new Map<string, number>();
const testOfCase = new Map<string, string>();

const titlesOf = (test: RunningTest): string[] => {
  const titles = [test.name];
  for (let suite = test.suite; suite && suite !== test.file; suite = suite.suite) {
    titles.unshift(suite.name);
  }
  return titles;
};

const identityOf = (test: RunningTest, layer: Layer): CaseIdentity => {
  const ordinal = (storiesOfTest.get(test.id) ?? 0) + 1;
  storiesOfTest.set(test.id, ordinal);
  const identity: CaseIdentity = {
    area: areaOfTestFile(test.file.filepath),
    name: caseNameOfTest(test.name, ordinal),
    layer,
    recordedFrom: {
      file: relative(REPO_ROOT, test.file.filepath).split(sep).join("/"),
      test: titlesOf(test).join(" > "),
    },
  };
  const id = caseIdOf(identity);
  const other = testOfCase.get(id);
  if (other !== undefined && other !== test.id) {
    throw new Error(
      `Two tests of ${identity.recordedFrom.file} would record the case ${id}; give one of them another name.`,
    );
  }
  testOfCase.set(id, test.id);
  return identity;
};

const announce = (outcome: RecordOutcome): void => {
  if (outcome.kind === "unrecordable") {
    console.warn(`corpus: ${outcome.id} was not recorded, because ${outcome.reason}.`);
  }
};

export const recordedStory = (
  sources: Files,
  layer: Layer,
  recording: Recording | null = recordingRequested(),
): RecordedStory => {
  const program = new CaseProgram(
    new Map([...sources].map(([path, text]) => [path, withTestExternals(text)])),
  );
  const story = new CorpusStory(program, sources);
  if (recording) {
    const test = getCurrentTest();
    if (!test) {
      throw new Error("A story is recorded as the case of the test that makes it, and no test is running.");
    }
    const identity = identityOf(test, layer);
    onTestFinished((result) => {
      if (result.state === "pass") {
        announce(recordCase(recording.corpusRoot, story, identity));
      }
    });
  }
  return { story, program };
};
