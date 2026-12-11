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
import {
  judgeCase,
  storyUnrecordableReason,
  writeJudgedCase,
  type CaseIdentity,
  type JudgedCase,
  type LuauOracle,
  type RecordOutcome,
} from "./recordCase";
import {
  ranToAPass,
  recordingRequested,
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
  ranToAPass,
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

  needsOracle(): boolean {
    const heldByFile = new Map<string, Map<string, string[]>>();
    return this._made.some(({ test, story, layer }) => {
      if (layer !== "luau" || !ranToAPass(test) || story.steps.length === 0) {
        return false;
      }
      if (testUnrecordableReason(test) !== null || storyUnrecordableReason(story) !== null) {
        return false;
      }
      const file = repoPathOf(test.file);
      let held = heldByFile.get(file);
      if (!held) {
        held = casesRecordedFrom(this.corpusRoot, areaOfTestFile(test.file.filepath), file);
        heldByFile.set(file, held);
      }
      return (held.get(titlesOf(test).join(" > ")) ?? []).length === 0;
    });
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
    const kept = this._made.splice(0).filter(({ test, story }) => ranToAPass(test) && story.steps.length > 0);
    const ordinals = new Map<RecordedTest, number>();
    const stories = kept.map(({ test, story, layer }) => {
      const ordinal = (ordinals.get(test) ?? 0) + 1;
      ordinals.set(test, ordinal);
      return { test, story, layer, ordinal, reason: testUnrecordableReason(test) ?? storyUnrecordableReason(story) };
    });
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
    const judgements = new Map<CorpusStory, { readonly id: string; readonly judged: JudgedCase }>();
    let recording = new Set<RecordedTest>();
    let identities: CaseIdentity[] = [];
    for (;;) {
      const firstRefused = new Map<RecordedTest, string>();
      for (const { test, layer, ordinal, reason } of stories) {
        if (reason !== null && !firstRefused.has(test)) {
          firstRefused.set(test, caseIdOf(identityOf(test, layer, ordinal, false)));
        }
      }
      for (const story of stories) {
        const refused = firstRefused.get(story.test);
        if (story.reason === null && refused !== undefined) {
          story.reason = `another story its test made cannot be recorded: ${refused}`;
        }
      }
      recording = new Set(stories.filter(({ reason }) => reason === null).map(({ test }) => test));
      const sharesName = (test: RecordedTest): boolean =>
        [...recording].some((other) => other !== test && titlesShareCaseName(test.name, other.name));
      identities = stories.map(({ test, layer, ordinal, reason }) => identityOf(test, layer, ordinal, reason === null && sharesName(test)));
      let refusedNow = false;
      stories.forEach((story, index) => {
        const identity = identities[index]!;
        const id = caseIdOf(identity);
        if (story.reason !== null || heldFrom(story.test).length > 0 || judgements.get(story.story)?.id === id) {
          return;
        }
        const judged = judgeCase(this.corpusRoot, story.story, identity, this._oracle);
        judgements.set(story.story, { id, judged });
        if (judged.kind === "unrecordable") {
          story.reason = judged.reason;
          refusedNow = true;
        }
      });
      if (!refusedNow) {
        break;
      }
    }
    const owners = new Map<string, RecordedTest>();
    for (const [index, { test, story, reason }] of stories.entries()) {
      const identity = identities[index]!;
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
      const judged = judgements.get(story)!.judged;
      if (judged.kind === "unrecordable") {
        throw new Error(`The case ${id} was judged unrecordable and still recorded.`);
      }
      try {
        yield { test, outcome: writeJudgedCase(this.corpusRoot, judged) };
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

export const sharedRecorder: CaseRecorder = shareRecording(() => {
  const recorder = new CaseRecorder(CORPUS_ROOT);
  return {
    recorder,
    settle: async (write: boolean) => {
      if (recorder.needsOracle()) {
        recorder.useOracle({
          vm: await loadOfficialLuauVm(),
          ticket: (write && process.env["SPARKDOWN_CORPUS_LUAU_TICKET"]) || null,
        });
      }
      return recorder.settleYielding(write);
    },
    announce,
  };
}).recorder;

export const sharedTracks = (path: string, recording: boolean = recordingRequested): boolean =>
  isCovered(path) || recording;

export const recordedStory = (
  sources: Files,
  layer: Layer,
  context: RecordingContext,
  recorder: CaseRecorder | null = sharedRecorder,
): RecordedStory => {
  const tracking = recorder === sharedRecorder && !sharedTracks(repoPathOf(context.task.file)) ? null : recorder;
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
  tracking?.track(context, story, layer);
  if (tracking === sharedRecorder) {
    context.onTestFinished(() => story.seal());
  }
  return { story, program };
};
