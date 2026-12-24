import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

const play = (context: RecordingContext, declaration: string) => {
  const { story, errorMessages } = makeRuntimeStoryFromSource(
    [
      "store calls = 0",
      declaration,
      "function bump()",
      "  calls = calls + 1",
      "  return 2",
      "end",
      "scene start",
      "  Value {x} {calls}.",
      "end",
      "",
    ].join("\n"), context,
  );
  expect(errorMessages).toEqual([]);
  return story.ContinueMaximally();
};

describe("a store's values after its last name", () => {
  test.for([
    ["store x = 1, bump()", "Value 1 1.\n"],
    ["store x, y = 1, bump()", "Value 1 1.\n"],
    ["store x = bump(), 1", "Value 2 1.\n"],
    ["store x, y = 1, 2, bump()", "Value 1 1.\n"],
  ] as const)("%s runs every value", ([declaration, expected], context) => {
    expect(play(context, declaration)).toBe(expected);
  });

  test("runs them in source order", (context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(
      [
        "store calls = 0",
        "store x = 1, first(), second()",
        "function first()",
        "  calls = calls * 10 + 1",
        "end",
        "function second()",
        "  calls = calls * 10 + 2",
        "end",
        "scene start",
        "  Value {calls}.",
        "end",
        "",
      ].join("\n"), context,
    );
    expect(errorMessages).toEqual([]);
    expect(story.ContinueMaximally()).toBe("Value 12.\n");
  });
});
