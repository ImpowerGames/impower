import { makeRuntimeStoryFromSource, makeUnrecordedStoryFromSource, runToEnd, type RecordingContext } from "../../runtime/runtimeRecordingHarness";
import { quiet } from "../flowBodies";
import type { LuauVm } from "../officialLuauVm";
import { storyScript, transcriptOf, transcriptsExpected, transcriptsOf, type StoryCase } from "./storySweep";
import { answeredStory, answersOf, type AnsweredCase } from "./sweep";

type MakeStory = typeof makeRuntimeStoryFromSource;

interface Outcome {
  readonly errors: readonly string[];
  readonly shown: readonly string[];
}

interface Comparison {
  readonly found: Outcome;
  readonly wanted: Outcome;
}

export const compareAnswers = (cases: readonly AnsweredCase[], luau: LuauVm, context: RecordingContext, makeStory: MakeStory = makeRuntimeStoryFromSource): Comparison => {
  const { script, read } = answeredStory(cases);
  const found = quiet(() => {
    const { story, errorMessages } = makeStory(script, context);
    const output = runToEnd(story);
    return { errors: errorMessages, shown: read({ output, options: story.currentChoices.map((choice) => choice.text) }) };
  });
  return { found, wanted: { errors: [], shown: answersOf(cases, luau) } };
};

export const compareTranscripts = (cases: readonly StoryCase[], context: RecordingContext, makeStory: MakeStory = makeRuntimeStoryFromSource): Comparison => {
  const found = quiet(() => {
    const { story, errorMessages } = makeStory(storyScript(cases), context);
    return { errors: errorMessages, shown: transcriptsOf(cases, transcriptOf(story)) };
  });
  return { found, wanted: { errors: cases.flatMap(({ errors }) => errors), shown: transcriptsExpected(cases) } };
};

const outcomeOf = (script: string, context: RecordingContext): Outcome =>
  quiet(() => {
    const { story, errorMessages } = makeUnrecordedStoryFromSource(script, context);
    const raised: string[] = [];
    story.onError = (message: string) => raised.push(message);
    return { errors: errorMessages, shown: [runToEnd(story), ...raised] };
  });

export const comparePlays = (script: string, control: string, context: RecordingContext): Comparison => ({
  found: outcomeOf(script, context),
  wanted: outcomeOf(control, context),
});
