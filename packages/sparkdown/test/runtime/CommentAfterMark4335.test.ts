import { describe, expect, test } from "vitest";
import {
  CHOSEN_SCRIPTS,
  COMMENTS,
  DIVISION_SCRIPTS,
  INLINE_SCRIPTS,
  KEYWORD_SCRIPTS,
  LINE_COMMENT,
  MARK_SCRIPTS,
} from "./commentAfterMarkScripts";
import {
  continueBeats,
  makeRuntimeStoryFromSource,
  makeUnrecordedStoryFromSource,
  type RuntimeStory,
} from "./runtimeRecordingHarness";

const beatsOf = (story: RuntimeStory) =>
  continueBeats(story)
    .filter(({ routing }) => routing !== null)
    .map(({ text, routing }) => [text.trim(), routing]);

const expectPlay = (
  { story, errorMessages, warningMessages }: ReturnType<typeof makeRuntimeStoryFromSource>,
  beats: [string, string][],
  options: string[],
  source: string,
) => {
  expect([...errorMessages, ...warningMessages], source).toEqual([]);
  expect(beatsOf(story), source).toEqual(beats);
  expect(story.currentChoices.map((choice) => choice.text), source).toEqual(options);
};

describe("a comment after a cue or a block mark leaves the block as the mark alone opens it", () => {
  for (const { name, written, beats } of MARK_SCRIPTS) {
    test(name, (context) => {
      const source = written(LINE_COMMENT);
      expectPlay(makeRuntimeStoryFromSource(source, context), beats, [], source);
      for (const comment of ["", ...COMMENTS]) {
        const other = written(comment);
        expectPlay(makeUnrecordedStoryFromSource(other, context), beats, [], other);
      }
    });
  }
});

describe("text after a comment on a cue's or a mark's line plays as that line's text", () => {
  for (const { name, written, beats } of INLINE_SCRIPTS) {
    test(name, (context) => {
      const source = written(" /* note */");
      expectPlay(makeRuntimeStoryFromSource(source, context), beats, [], source);
    });
  }

  test("text after a comment that ends on a later line opens the block", (context) => {
    const source = "scene start\n  : /* one\n    two */ Hello.\n    There.\n  Last.\nend\n";
    expectPlay(
      makeRuntimeStoryFromSource(source, context),
      [["Hello.\nThere.", "action:"], ["Last.", "action:"]],
      [],
      source,
    );
  });
});

describe("`//` divides where it is no comment", () => {
  for (const { name, written, beats } of DIVISION_SCRIPTS) {
    test(name, (context) => {
      const source = written(LINE_COMMENT);
      expectPlay(makeRuntimeStoryFromSource(source, context), beats, [], source);
    });
  }
});

describe("a `//` comment after a keyword or an arm's mark plays nothing", () => {
  for (const { name, written, beats, options = [] } of KEYWORD_SCRIPTS) {
    test(name, (context) => {
      const source = written(LINE_COMMENT);
      expectPlay(makeRuntimeStoryFromSource(source, context), beats, options, source);
      for (const comment of ["", " //"]) {
        const other = written(comment);
        expectPlay(makeUnrecordedStoryFromSource(other, context), beats, options, other);
      }
    });
  }

  for (const { name, written, beats } of CHOSEN_SCRIPTS) {
    test(name, (context) => {
      const source = written(LINE_COMMENT);
      const { story, errorMessages } = makeRuntimeStoryFromSource(source, context);
      expect(errorMessages).toEqual([]);
      expect(beatsOf(story)).toEqual([]);
      story.ChooseChoiceIndex(0);
      expect(beatsOf(story).filter(([text]) => text !== "Stay")).toEqual(beats);
    });
  }
});
