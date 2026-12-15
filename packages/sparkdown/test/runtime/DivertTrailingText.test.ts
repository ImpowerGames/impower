import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

const story = (context: RecordingContext, line: string) =>
  makeRuntimeStoryFromSource(
    `scene start\n  ${line}\nend\n\nscene later\n  Later.\n  fin\n\nend\n`, context,
  );

describe("text after a divert on the same line", () => {
  test.for([
    ["-> later > After", "-> later", "Later.\n"],
    ["-> later more words", "-> later", "Later.\n"],
    ["-> later // note", "-> later", "Later.\n"],
    ["A -> later > After", "A -> later", "A Later.\n"],
    ["A -> later>After", "A -> later", "A Later.\n"],
    ["A -> later ! After", "A -> later", "A Later.\n"],
    ["A -> later more words", "A -> later", "A Later.\n"],
    ["A -> later // note", "A -> later", "A Later.\n"],
    ["HERO: Go -> later > After", "HERO: Go -> later", "Go Later.\n"],
  ] as const)("%j plays like %j", ([line, control, shown], context) => {
    const withText = story(context, line);
    const without = story(context, control);
    expect(withText.errorMessages).toEqual([]);
    expect(withText.errorMessages).toEqual(without.errorMessages);
    expect(withText.warningMessages).toEqual(without.warningMessages);
    expect(withText.story.ContinueMaximally()).toBe(shown);
    expect(without.story.ContinueMaximally()).toBe(shown);
  });
});
