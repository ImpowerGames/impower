import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";
import { coded } from "../reportText";

const story = (context: RecordingContext, line: string) =>
  makeRuntimeStoryFromSource(
    `scene start\n  ${line}\nend\n\nscene later\n  Later.\n  fin\n\nend\n`, context,
  );

describe("text after a divert on the same line", () => {
  test.for([
    ["-> later > After", "-> later", "Later.\n", "> After"],
    ["-> later more words", "-> later", "Later.\n", "more words"],
    ["-> later // note", "-> later", "Later.\n", null],
    ["A -> later > After", "A -> later", "A Later.\n", "> After"],
    ["A -> later>After", "A -> later", "A Later.\n", ">After"],
    ["A -> later ! After", "A -> later", "A Later.\n", "! After"],
    ["A -> later more words", "A -> later", "A Later.\n", "more words"],
    ["A -> later // note", "A -> later", "A Later.\n", null],
    ["HERO: Go -> later > After", "HERO: Go -> later", "Go Later.\n", "> After"],
  ] as const)("%j plays like %j", ([line, control, shown, stray], context) => {
    const withText = story(context, line);
    const without = story(context, control);
    expect(withText.errorMessages).toEqual(
      stray === null
        ? []
        : [expect.stringContaining(coded("text-after-divert-target", { text: stray }))],
    );
    expect(without.errorMessages).toEqual([]);
    expect(withText.warningMessages).toEqual(without.warningMessages);
    expect(withText.story.ContinueMaximally()).toBe(shown);
    expect(without.story.ContinueMaximally()).toBe(shown);
  });
});
