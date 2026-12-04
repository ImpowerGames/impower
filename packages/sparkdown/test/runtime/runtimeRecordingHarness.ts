import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { MAIN_FILE } from "../corpus/caseFormat";
import type { CorpusStory } from "../corpus/CorpusStory";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";
import { compileMessages, fixtureSource } from "./runtimeTestHarness";

export { collectDiagnostics, collectDiagnosticsFromFile } from "./runtimeTestHarness";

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

export function makeRuntimeStoryFromSource(source: string, context: RecordingContext): RecordedRuntimeContext {
  const { story, program } = recordedStory(new Map([[MAIN_FILE, source]]), "story", context);
  return { story, ...compileMessages(program.program), root: program.compiled };
}
