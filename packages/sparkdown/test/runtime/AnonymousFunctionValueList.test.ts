import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

function run(context: RecordingContext, source: string) {
  const ctx = makeRuntimeStoryFromSource(source, context);
  const errors = [...ctx.errorMessages];
  ctx.story.onError = (m: string) => errors.push(m);
  const text = ctx.story.Continue();
  return { errors, text };
}

const local = (declaration: string, body: string) =>
  `scene start\n  Value {f()}.\nend\nfunction f()\n  ${declaration}\n  ${body}\nend\n`;

describe("anonymous function in a declaration value list", () => {
  test.for([
    ["two values", "local a, g = 1, function() return 7 end", "return g()", "Value 7.\n"],
    [
      "middle of three",
      "local a, g, b = 1, function() return 7 end, 2",
      "return g() + b",
      "Value 9.\n",
    ],
    ["earlier slot untouched", "local a, g = 1, function() return 7 end", "return a", "Value 1.\n"],
    [
      "parenthesized control",
      "local a, g = 1, (function() return 7 end)",
      "return g()",
      "Value 7.\n",
    ],
    [
      "function first",
      "local g, a = function() return 7 end, 1",
      "return g() + a",
      "Value 8.\n",
    ],
  ] as const)("local: %s", ([_name, declaration, body, expected], context) => {
    const { errors, text } = run(context, local(declaration, body));
    expect(errors).toEqual([]);
    expect(text).toBe(expected);
  });

  test("a named function on the same line stays a trailing statement", (context) => {
    const { errors, text } = run(context,
      local("local x = 5 function h() return 3 end", "return x + h()"),
    );
    expect(errors).toEqual([]);
    expect(text).toBe("Value 8.\n");
  });

  test("a named function directly after a comma is the slot's value, and an error", (context) => {
    const { errors, text } = run(context,
      local("local a, g = 1, function named() return 7 end", "return g()"),
    );
    expect(errors).toEqual(["Expected '(' when parsing function, got 'named'"]);
    expect(text).toBe("Value 7.\n");
  });

  test.for([
    ["two values", "store a, g = 1, function() return 7 end"],
    ["parenthesized control", "store a, g = 1, (function() return 7 end)"],
  ] as const)("store: %s", ([_name, declaration], context) => {
    const ctx = makeRuntimeStoryFromSource(
      `${declaration}\nscene start\n  Value {a + g()}.\nend\n`, context,
    );
    const errors = [...ctx.errorMessages];
    ctx.story.onError = (m: string) => errors.push(m);
    const text = ctx.story.Continue();
    expect(errors).toEqual([]);
    expect(text).toBe("Value 8.\n");
  });
});
