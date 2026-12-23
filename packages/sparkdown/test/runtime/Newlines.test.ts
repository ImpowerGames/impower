import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromFile, runToEnd } from "./runtimeRecordingHarness";

describe("Newlines (ported from inkjs)", () => {
  test("newline consistency: same-line divert", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "newlines",
      "newline-consistency-1", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("hello world\n");
  });

  test("newline consistency: same-line choice + divert (* hello -> there)", (context) => {
    const ctx = makeRuntimeStoryFromFile("newlines", "newline-consistency-2", context);
    expect(ctx.errorMessages).toEqual([]);
    ctx.story.Continue();
    ctx.story.ChooseChoiceIndex(0);
    expect(runToEnd(ctx.story)).toBe("hello world\n");
  });

  test("newline consistency: choice + next-line divert", (context) => {
    const ctx = makeRuntimeStoryFromFile("newlines", "newline-consistency-3", context);
    expect(ctx.errorMessages).toEqual([]);
    ctx.story.Continue();
    ctx.story.ChooseChoiceIndex(0);
    expect(runToEnd(ctx.story)).toBe("hello\nworld\n");
  });

  test("newline at start of multiline conditional (scene rewrite of `newline_at_start_of_multiline_conditional.ink`)", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "newlines",
      "newline-at-start-of-multiline-conditional", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("X\nx\n");
  });

  test("newlines around value-returning function (rewrite of `newlines_with_string_eval`)", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "newlines",
      "value-returning-function-eval", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("A\nB\nA\n3\nB\n");
  });

  test("a line inside an if a function call gates starts on its own line (rewrite of inkjs `newlines_trimming_with_func_external_fallback`)", (context) => {
    const ctx = makeRuntimeStoryFromFile("newlines", "function-call-condition", context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("Phrase 1\nPhrase 2\n");
  });
});
