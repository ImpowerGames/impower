import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromFile, runToEnd, type RecordingContext } from "./runtimeRecordingHarness";

describe("Booleans (ported from inkjs)", () => {
  function expectOutput(context: RecordingContext, fixture: string, expected: string) {
    const ctx = makeRuntimeStoryFromFile("booleans", fixture, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe(expected);
  }

  function expectRuntimeError(context: RecordingContext, fixture: string, expected: string) {
    const ctx = makeRuntimeStoryFromFile("booleans", fixture, context);
    expect(ctx.errorMessages).toEqual([]);
    const runtimeErrors: string[] = [];
    (ctx.story as any).onError = (message: string) =>
      runtimeErrors.push(message);
    runToEnd(ctx.story);
    expect(runtimeErrors.join("\n")).toContain(expected);
  }

  test("true", (context) => expectOutput(context, "true", "true\n"));
  test("true + 1", (context) =>
    expectRuntimeError(context,
      "true-plus-one",
      "attempt to perform arithmetic (add) on boolean and number",
    ));
  test("2 + true", (context) =>
    expectRuntimeError(context,
      "two-plus-true",
      "attempt to perform arithmetic (add) on number and boolean",
    ));
  test("false + false", (context) =>
    expectRuntimeError(context,
      "false-plus-false",
      "attempt to perform arithmetic (add) on boolean",
    ));
  test("true + true", (context) =>
    expectRuntimeError(context,
      "true-plus-true",
      "attempt to perform arithmetic (add) on boolean",
    ));
  test("true == 1", (context) => expectOutput(context, "true-equals-one", "false\n"));
  test("not 1", (context) => expectOutput(context, "not-one", "false\n"));
  test("not true", (context) => expectOutput(context, "not-true", "false\n"));
  test("3 > 1", (context) => expectOutput(context, "three-greater-than-one", "true\n"));

  test("list hasnt — `not t:find(x)` truthy-check (rewrite of inkjs `list_hasnt.ink`)", (context) => {
    expectOutput(context, "list-hasnt", "true\n");
  });
});
