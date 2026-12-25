import { describe, expect, test } from "vitest";
import {
  AFTER_CUE_WITHOUT_BLOCK,
  AFTER_OPENING_BLOCK,
  AFTER_OTHER_TEXT,
  INSIDE_OPENING_BLOCK,
  LEVELS,
  type BlockScript,
} from "./midLineBlockScripts";
import { continueBeats, makeRuntimeStoryFromSource, type RuntimeStory } from "./runtimeRecordingHarness";
import { makeRuntimeStoryFromSource as makeUnrecordedStory } from "./runtimeTestHarness";

const SCRIPTS = [...AFTER_OPENING_BLOCK, ...AFTER_CUE_WITHOUT_BLOCK, ...INSIDE_OPENING_BLOCK, ...AFTER_OTHER_TEXT];

const expectPlay = (
  { story, errorMessages }: { story: RuntimeStory; errorMessages: string[] },
  { beats, options }: BlockScript,
  source: string,
) => {
  expect(errorMessages, source).toEqual([]);
  const played = continueBeats(story).filter(({ text }) => text !== "");
  expect(played.map(({ text, routing }) => [text.trimEnd(), routing]), source).toEqual(beats);
  expect(story.currentChoices.map((choice) => choice.text), source).toEqual(options);
};

describe("a script plays the same as written and as formatted, at each level size", () => {
  for (const script of SCRIPTS) {
    test(script.name, (context) => {
      const [first, ...sources] = LEVELS.flatMap((level) =>
        [script.formatted, ...Object.values(script.written)].map((write) => write(level)),
      );
      expectPlay(makeRuntimeStoryFromSource(first!, context), script, first!);
      for (const source of sources) {
        expectPlay(makeUnrecordedStory(source), script, source);
      }
    });
  }
});
