import { getCurrentTest } from "vitest/suite";
import { withTestExternals } from "../engineUnderTest";
import { CaseExistsError, casesRecordedFrom } from "./caseFiles";
import { caseIdOf, type Files, type Layer } from "./caseFormat";
import { areaOfTestFile, caseNameOfTest, titlesShareCaseName } from "./caseNames";
import { CaseProgram } from "./CaseProgram";
import { CORPUS_ROOT } from "./corpusRoot";
import { isCovered, repoPathOf } from "./coveredFolders";
import { CorpusStory } from "./CorpusStory";
import { loadOfficialLuauVm } from "../luau-conformance/officialLuauVm";
import { recordCase, storyUnrecordableReason, type CaseIdentity, type LuauOracle, type RecordOutcome } from "./recordCase";
import {
  passedFinally,
  shareRecording,
  testUnrecordableReason,
  titlesOf,
  type RecordedTest,
  type RecordingContext,
  type SettledStory,
} from "./recordedTests";

export interface RecordedStory {
  readonly story: CorpusStory;
  readonly program: CaseProgram;
}

export {
  passedFinally,
  recordingRequested,
  testsOf,
  testUnrecordableReason,
  titlesOf,
  type RecordedTask,
  type RecordedTest,
  type RecordingContext,
  type SettledStory,
} from "./recordedTests";

interface MadeStory {
  readonly test: RecordedTest;
  readonly story: CorpusStory;
  readonly layer: Layer;
}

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
    return this.settle(true).map(({ outcome }) => outcome);
  }

  settle(write: boolean): SettledStory[] {
    return [...this.settling(write)];
  }

  async settleYielding(write: boolean): Promise<SettledStory[]> {
    const settled: SettledStory[] = [];
    for (const story of this.settling(write)) {
      settled.push(story);
      await new Promise((resolve) => setImmediate(resolve));
    }
    return settled;
  }

  protected *settling(write: boolean): Generator<SettledStory> {
    const kept = this._made.splice(0).filter(({ test, story }) => passedFinally(test) && story.steps.length > 0);
    const ordinals = new Map<RecordedTest, number>();
    const own = kept.map(({ test, story, layer }) => {
      const ordinal = (ordinals.get(test) ?? 0) + 1;
      ordinals.set(test, ordinal);
      return { test, story, layer, ordinal, reason: testUnrecordableReason(test) ?? storyUnrecordableReason(story) };
    });
    const firstRefused = new Map<RecordedTest, string>();
    for (const { test, layer, ordinal, reason } of own) {
      if (reason !== null && !firstRefused.has(test)) {
        firstRefused.set(test, caseIdOf(identityOf(test, layer, ordinal, false)));
      }
    }
    const judged = own.map((story) => {
      const refused = firstRefused.get(story.test);
      return story.reason === null && refused !== undefined
        ? { ...story, reason: `another story its test made cannot be recorded: ${refused}` }
        : story;
    });
    const recording = new Set(judged.filter(({ reason }) => reason === null).map(({ test }) => test));
    const sharesName = (test: RecordedTest): boolean =>
      [...recording].some((other) => other !== test && titlesShareCaseName(test.name, other.name));
    const owners = new Map<string, RecordedTest>();
    const heldByFile = new Map<string, Map<string, string[]>>();
    const heldFrom = (test: RecordedTest): readonly string[] => {
      const file = repoPathOf(test.file);
      let held = heldByFile.get(file);
      if (!held) {
        held = casesRecordedFrom(this.corpusRoot, areaOfTestFile(test.file.filepath), file);
        heldByFile.set(file, held);
      }
      return held.get(titlesOf(test).join(" > ")) ?? [];
    };
    for (const { test, story, layer, ordinal, reason } of judged) {
      const identity = identityOf(test, layer, ordinal, reason === null && sharesName(test));
      const id = caseIdOf(identity);
      if (reason !== null) {
        yield { test, outcome: { kind: "unrecordable", id, reason } };
        continue;
      }
      const owner = owners.get(id);
      if (owner !== undefined && owner !== test) {
        throw new Error(`Two tests of ${identity.recordedFrom.file} would record the case ${id}; give one of them another name.`);
      }
      owners.set(id, test);
      if (!write) {
        yield { test, outcome: { kind: "recordable", id } };
        continue;
      }
      const held = heldFrom(test);
      if (held.length > 0) {
        yield {
          test,
          outcome: {
            kind: "exists",
            id,
            reason: `the corpus already holds ${held.join(", ")} recorded from this test; delete them to record it again.`,
          },
        };
        continue;
      }
      try {
        yield { test, outcome: recordCase(this.corpusRoot, story, identity, this._oracle) };
      } catch (error) {
        if (!(error instanceof CaseExistsError)) {
          throw error;
        }
        yield { test, outcome: { kind: "exists", id, reason: error.message } };
      }
    }
  }
}

const identityOf = (test: RecordedTest, layer: Layer, ordinal: number, sharesName: boolean): CaseIdentity => ({
  area: areaOfTestFile(test.file.filepath),
  name: caseNameOfTest(test.name, ordinal, sharesName ? titlesOf(test).join(" > ") : null),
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
    } else if (outcome.kind === "exempted") {
      console.warn(`corpus: ${outcome.id} was recorded with what Luau does and exempted under ${outcome.exemption.ticket}: ${outcome.exemption.reason}`);
    }
  }
};

export const sharedRecorder = new CaseRecorder(CORPUS_ROOT);

shareRecording({
  settle: async (write) => {
    if (write) {
      sharedRecorder.useOracle({
        vm: await loadOfficialLuauVm(),
        ticket: process.env["SPARKDOWN_CORPUS_LUAU_TICKET"] || null,
      });
    }
    return sharedRecorder.settleYielding(write);
  },
  announce,
});

export const recordedStory = (
  sources: Files,
  layer: Layer,
  context: RecordingContext,
  recorder: CaseRecorder | null = sharedRecorder,
): RecordedStory => {
  const program = new CaseProgram(
    new Map([...sources].map(([path, text]) => [path, withTestExternals(text)])),
  );
  const tracking = recorder === sharedRecorder && !isCovered(repoPathOf(context.task.file)) ? null : recorder;
  const story = new CorpusStory(program, sources, () => getCurrentTest() === context.task);
  tracking?.track(context, story, layer);
  if (tracking === sharedRecorder) {
    context.onTestFinished(() => story.seal());
  }
  return { story, program };
};
