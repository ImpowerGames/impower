import { expect, test } from "vitest";
import { makeRuntimeStoryFromSource } from "./runtimeRecordingHarness";

test("a store below a closed define stays global", (context) => {
  const source = [
    "define hero as character with",
    '  name = "Hero"',
    "end",
    "",
    "store trust = 5",
    "",
    "scene start",
    "  Trust is {trust}.",
    "end",
    "",
  ].join("\n");
  const ctx = makeRuntimeStoryFromSource(source, context);
  expect(ctx.errorMessages).toEqual([]);
  expect(ctx.story.ContinueMaximally()).toBe("Trust is 5.\n");
});
