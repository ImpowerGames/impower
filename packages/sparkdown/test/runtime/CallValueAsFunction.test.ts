import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource } from "./runtimeRecordingHarness";

describe("calling a value as a function", () => {
  test("dispatches to the function the value holds", (context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(
      [
        "function double(x)",
        "  return x * 2",
        "end",
        "function run()",
        "  local f = double",
        "  return f(5)",
        "end",
        "scene start",
        "  {run()}",
        "end",
        "",
      ].join("\n"), context,
    );
    expect(errorMessages).toEqual([]);
    expect(story.ContinueMaximally().trim()).toBe("10");
  });

  test("throws on a value that is not a function", (context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(
      [
        "function run()",
        '  local f = "not a target"',
        "  return f()",
        "end",
        "scene start",
        "  {run()}",
        "end",
        "",
      ].join("\n"), context,
    );
    expect(errorMessages).toEqual([]);
    expect(()=> story.ContinueMaximally()).toThrow(/attempt to call a \w+ value/);
  });
});
