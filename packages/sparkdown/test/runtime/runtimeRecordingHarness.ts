import type { ProgramRoot } from "../../src/program/ProgramRoot";
import type { TestStory } from "../engineUnderTest";
import { MAIN_FILE, type Files } from "../corpus/caseFormat";
import { isCovered, repoPathOf } from "../corpus/coveredFolders";
import type { CorpusStory } from "../corpus/CorpusStory";
import { recordedStory, sharedRecorder, type CaseRecorder, type RecordingContext } from "../corpus/recordedStory";
import { playsRuntimeFixturesOnPackedPrograms } from "../program/runtimeFixtureTestsOnPackedPrograms";
import { compileMessages, fixtureFiles, fixtureSource } from "./runtimeTestHarness";

export {
  collectDiagnostics,
  collectDiagnosticsFromFile,
  continueBeats,
  continueShowedSomething,
  continueShown,
  cueText,
  directiveText,
  displayRouting,
  playPicking,
  runToEnd,
  shownParts,
} from "./runtimeTestHarness";
export type { RecordingContext } from "../corpus/recordedStory";
export type { CorpusStory } from "../corpus/CorpusStory";

export type RuntimeStory = CorpusStory | TestStory;

export interface RecordedRuntimeContext {
  story: CorpusStory;
  errorMessages: string[];
  warningMessages: string[];
  root: ProgramRoot;
}

export function makeRuntimeStoryFromFile(
  feature: string,
  name: string,
  context: RecordingContext,
): RecordedRuntimeContext {
  return makeRuntimeStoryFromSource(fixtureSource(feature, name), context);
}

export function makeRuntimeStoryFromDirectory(
  feature: string,
  name: string,
  context: RecordingContext,
): RecordedRuntimeContext {
  return makeRuntimeStoryFromFiles(fixtureFiles(feature, name), context);
}

export function makeRuntimeStoryFromSource(source: string, context: RecordingContext): RecordedRuntimeContext {
  return makeRuntimeStoryFromFiles(new Map([[MAIN_FILE, source]]), context);
}

export const runtimeRecorderFor = (context: RecordingContext): CaseRecorder | null => {
  const path = repoPathOf(context.task.file);
  return isCovered(path) && !playsRuntimeFixturesOnPackedPrograms(path) ? sharedRecorder : null;
};

export function makeUnrecordedStoryFromSource(source: string, context: RecordingContext): RecordedRuntimeContext {
  return playedThroughSurface(new Map([[MAIN_FILE, source]]), context, null);
}

export function makeRuntimeStoryFromFiles(files: Files, context: RecordingContext): RecordedRuntimeContext {
  return playedThroughSurface(files, context, runtimeRecorderFor(context));
}

function playedThroughSurface(files: Files, context: RecordingContext, recorder: CaseRecorder | null): RecordedRuntimeContext {
  const { story, program } = recordedStory(files, "story", context, recorder);
  return { story, ...compileMessages(program.program), root: program.compiled };
}
