import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { MAIN_FILE } from "../corpus/caseFormat";
import type { CorpusStory } from "../corpus/CorpusStory";
import { recordedStory } from "../corpus/recordedStory";
import { compileMessages, fixtureSource } from "./runtimeTestHarness";

export { collectDiagnostics, collectDiagnosticsFromFile } from "./runtimeTestHarness";

export interface RecordedRuntimeContext {
  story: CorpusStory;
  errorMessages: string[];
  warningMessages: string[];
  root: ProgramRoot;
}

export function makeRuntimeStoryFromFile(feature: string, name: string): RecordedRuntimeContext {
  return makeRuntimeStoryFromSource(fixtureSource(feature, name));
}

export function makeRuntimeStoryFromSource(source: string): RecordedRuntimeContext {
  const { story, program } = recordedStory(new Map([[MAIN_FILE, source]]), "story");
  return { story, ...compileMessages(program.program), root: program.compiled };
}
