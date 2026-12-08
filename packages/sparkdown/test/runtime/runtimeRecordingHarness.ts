import type { ProgramRoot } from "../../src/program/ProgramRoot";
import type { TestStory } from "../engineUnderTest";
import { MAIN_FILE, type Files } from "../corpus/caseFormat";
import type { CorpusStory } from "../corpus/CorpusStory";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";
import { compileMessages, fixtureFiles, fixtureSource } from "./runtimeTestHarness";

export { collectDiagnostics, collectDiagnosticsFromFile } from "./runtimeTestHarness";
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

export function makeRuntimeStoryFromFiles(files: Files, context: RecordingContext): RecordedRuntimeContext {
  const { story, program } = recordedStory(files, "story", context);
  return { story, ...compileMessages(program.program), root: program.compiled };
}

export function runToEnd(story: { ContinueMaximally(): string }): string {
  return story.ContinueMaximally();
}

export function continueShowedSomething(story: { readonly continueShowedSomething: boolean }): boolean {
  return story.continueShowedSomething;
}

export function displayRouting(story: RuntimeStory): { target?: string; character?: string }[] {
  const tables: readonly { readonly value?: { get(key: string): unknown } | null }[] = story.currentDisplayInstructions;
  return tables.map((table) => {
    const routing: { target?: string; character?: string } = {};
    for (const key of ["target", "character"] as const) {
      const value = (table.value?.get(key) as { value?: unknown } | undefined)?.value;
      if (typeof value === "string") routing[key] = value;
    }
    return routing;
  });
}

export function continueBeats(story: RuntimeStory): { text: string; routing: string | null }[] {
  const beats: { text: string; routing: string | null }[] = [];
  while (story.canContinue) {
    const text = story.Continue() ?? "";
    if (!continueShowedSomething(story)) continue;
    const routed = displayRouting(story).find((r) => r.target);
    beats.push({
      text,
      routing: routed ? `${routed.target}:${routed.character ?? ""}` : null,
    });
  }
  return beats;
}
