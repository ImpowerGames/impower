import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

function run(context: RecordingContext, source: string) {
  const ctx = makeRuntimeStoryFromSource(source, context);
  expect(ctx.errorMessages).toEqual([]);
  const story: any = ctx.story;
  const runtimeErrors: string[] = [];
  story.onError = (message: string) => runtimeErrors.push(message);
  const lines: string[] = [];
  while (story.canContinue) {
    const text = story.Continue();
    if (text?.trim()) lines.push(text.trim());
  }
  const choices = story.currentChoices.map((c: any) => c.text);
  return { lines, choices, runtimeErrors };
}

describe("mixed-type operators in story expressions", () => {
  test("a condition compares values of different types as unequal", (context) => {
    const r = run(context, `store n = 1
store s = "1"

scene start
  if n == s then
    {"equal"}
  else
    {"unequal"}
  end
  if n ~= s then
    {"differ"}
  end
  if n == 1 then
    {"same type"}
  end
end`);
    expect(r.runtimeErrors).toEqual([]);
    expect(r.lines).toEqual(["unequal", "differ", "same type"]);
  });

  test("an interpolation of a mixed-type equality shows false", (context) => {
    const r = run(context, `store b = true

scene start
  {b == 1}
  {b == true}
end`);
    expect(r.runtimeErrors).toEqual([]);
    expect(r.lines).toEqual(["false", "true"]);
  });

  test("an interpolation of arithmetic on a boolean raises", (context) => {
    const r = run(context, `store b = true

scene start
  {b + 1}
end`);
    expect(r.runtimeErrors.join("\n")).toContain(
      "attempt to perform arithmetic (add) on boolean and number",
    );
  });

  test("a condition ordering a number with a string raises", (context) => {
    const r = run(context, `store n = 1
store s = "a"

scene start
  if n < s then
    {"less"}
  end
end`);
    expect(r.runtimeErrors.join("\n")).toContain(
      "attempt to compare number < string",
    );
  });

  test("a condition around a choice with a mixed-type equality hides the choice", (context) => {
    const r = run(context, `store n = 1

scene start
  choose
    if n == "1" then
      * coerced
    end
    if n == 1 then
      * numeric
    end
  end
  done
end`);
    expect(r.runtimeErrors).toEqual([]);
    expect(r.choices).toEqual(["numeric"]);
  });

  test("a condition around a choice ordering two booleans raises", (context) => {
    const r = run(context, `store b = true

scene start
  choose
    if b < false then
      * never
    end
    * fallback
  end
  done
end`);
    expect(r.runtimeErrors.join("\n")).toContain(
      "attempt to compare boolean < boolean",
    );
  });
});
