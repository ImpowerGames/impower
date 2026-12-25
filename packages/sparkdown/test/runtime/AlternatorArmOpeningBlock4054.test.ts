import { describe, expect, test } from "vitest";
import { AFTER_CUE_WITHOUT_BLOCK, AFTER_OPENING_BLOCK, LEVEL_COLUMNS } from "./armOpeningBlockScripts";
import { continueBeats, makeRuntimeStoryFromSource } from "./runtimeRecordingHarness";

describe("an alternator arm's lines after what opens on its bar's line", () => {
  test.for([...AFTER_OPENING_BLOCK, ...AFTER_CUE_WITHOUT_BLOCK])(
    "$name plays the same as written and as formatted, at each level size",
    ({ written, formatted, beats, options }, context) => {
      const sources = new Set(LEVEL_COLUMNS.flatMap((columns) => [written(columns), formatted(columns)]));
      for (const source of sources) {
        const { story, errorMessages } = makeRuntimeStoryFromSource(source, context);
        expect(errorMessages).toEqual([]);
        const played = continueBeats(story).filter(({ text }) => text !== "");
        expect(played.map(({ text, routing }) => [text.trimEnd(), routing])).toEqual(beats);
        expect(story.currentChoices.map((choice) => choice.text)).toEqual(options);
      }
    },
  );
});
