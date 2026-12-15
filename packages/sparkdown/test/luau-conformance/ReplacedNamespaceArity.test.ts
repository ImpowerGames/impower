import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import type { RecordingContext } from "../corpus/recordedStory";

const decl =
  'math = { abs = function(a, b) return tostring(a) .. "/" .. tostring(b) end }';

function run(line: string, context: RecordingContext, functions = ""): { text: string; errors: string[] } {
  const ctx = makeRuntimeStoryFromSource(
    `${functions}scene start\n  ${decl}\n  ${line}\nend\n`,
    context,
  );
  const errors: string[] = [...ctx.errorMessages];
  ctx.story.onError = (m: string) => errors.push(m);
  const text = ctx.story.ContinueMaximally();
  return { text, errors };
}

describe("replaced namespace member receives every argument", () => {
  test.for<[string, string, string, string]>([
    ["two literals", "", "Got {math.abs(1, 2)}.", "Got 1/2.\n"],
    [
      "a call spreading two values",
      "function two()\n  return 1, 2\nend\n",
      "Got {math.abs(two())}.",
      "Got 1/2.\n",
    ],
    [
      "a call returning nothing then a literal",
      "function none()\nend\n",
      "Got {math.abs(none(), 2)}.",
      "Got nil/2.\n",
    ],
  ])("%s", ([_, functions, line, expected], context) => {
    const { text, errors } = run(line, context, functions);
    expect(errors).toEqual([]);
    expect(text).toBe(expected);
  });

  test("a variadic member's replacement", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      [
        "function none()",
        "end",
        "scene start",
        '  math = { max = function(a, b) return tostring(a) .. "/" .. tostring(b) end }',
        "  Got {math.max(none(), 2)}.",
        "end",
        "",
      ].join("\n"), context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("Got nil/2.\n");
  });

  test.for<[string, string, string]>([
    ["more arguments than it takes", "Got {math.floor(2.5, 9)}.", "Got 2.\n"],
    ["its own arguments", "Got {math.floor(2.5)}.", "Got 2.\n"],
  ])("a member the replacement lacks, with %s", ([_, body, expected], context) => {
    const { text, errors } = run(body, context);
    expect(errors).toEqual([]);
    expect(text).toBe(expected);
  });

  test("a member the replacement lacks, with no argument, raises", (context) => {
    const { errors } = run("Got {math.floor()}.", context);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("missing argument #1 to 'floor' (number expected)");
  });
});

describe("an unreplaced namespace member keeps its parameters", () => {
  test.for<[string, string]>([
    ["math.abs(-3, 2)", "Got 3.\n"],
    ["math.abs(-3)", "Got 3.\n"],
  ])("%s", ([expr, expected], context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start\n  Got {${expr}}.\nend\n`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe(expected);
  });

  test("math.abs() raises", (context) => {
    const ctx = makeRuntimeStoryFromSource("scene start\n  Got {math.abs()}.\nend\n", context);
    const errors: string[] = [];
    ctx.story.onError = (m: string) => errors.push(m);
    ctx.story.ContinueMaximally();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("missing argument #1 to 'abs' (number expected)");
  });
});
