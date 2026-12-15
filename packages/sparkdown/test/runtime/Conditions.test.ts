import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromFile, runToEnd } from "./runtimeRecordingHarness";
import * as internal from "./runtimeTestHarness";

describe("Conditions (ported from inkjs)", () => {
  test("all switch branches fail is clean", () => {
    const ctx = internal.makeRuntimeStoryFromFile(
      "conditions",
      "all-switch-branches-fail-is-clean",
    );
    expect(ctx.errorMessages).toEqual([]);
    ctx.story.Continue();
    expect(ctx.story.state.evaluationStack.length).toBe(0);
  });

  test("else branches", (context) => {
    const ctx = makeRuntimeStoryFromFile("conditions", "else-branches", context);
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("other\nother\nother\nother\n");
  });

  test("trivial condition", (context) => {
    const ctx = makeRuntimeStoryFromFile("conditions", "trivial-condition", context);
    expect(ctx.errorMessages).toEqual([]);
    ctx.story.Continue();
  });

  test("gather after if-block (divergent intros converging)", (context) => {
    const ctx = makeRuntimeStoryFromFile("conditions", "gather-inside-if", context);
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe(
      "Tom enters.\nNow they look at each other.\n",
    );
  });

  test("gather inside conditional body (labeled anchor)", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "conditions",
      "gather-inside-conditional-body", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("Tom enters.\nThe crowd hushes.\n");
  });

  test("inline `{if cond then a else b}` conditional expression", (context) => {
    const ctx = makeRuntimeStoryFromFile("conditions", "conditionals", context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe(
      "true\ntrue\ntrue\ntrue\ntrue\ngreat\nright?\n",
    );
  });

  test("empty conditional branch emits nothing", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "conditions",
      "empty-conditional-branch", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.Continue()).toBe("");
  });
});
