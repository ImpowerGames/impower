import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromFile, runToEnd } from "./runtimeRecordingHarness";

describe("Scoping (luau block-scoped local)", () => {
  test("reassign-without-local mutates the outer binding", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "scoping",
      "reassign-without-local", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("99\n");
  });

  test("else-branch scope is isolated from outer", (context) => {
    const ctx = makeRuntimeStoryFromFile("scoping", "else-branch-isolated", context);
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("2\n1\n");
  });

  test("local x in if-block shadows outer local x", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "scoping",
      "local-shadows-in-if-block", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("2\n1\n");
  });
});
