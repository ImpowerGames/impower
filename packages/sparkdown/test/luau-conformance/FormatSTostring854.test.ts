import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import type { RecordingContext } from "../corpus/recordedStory";
import { runConformanceSource } from "./conformanceTestHarness";

const passes = (source: string, context: RecordingContext) => {
  const r = runConformanceSource(source, context);
  expect(r.errorMessages).toEqual([]);
  expect(r.returnedOK).toBe(true);
};

describe("string.format `%s` and `__tostring`", () => {
  test("the ticket's story raises for a table with `__tostring`", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      `function run() local t = setmetatable({}, { __tostring = function() return "T" end }) return string.format("%s", t) end
scene start
  Got {run()}.
end
`, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    const errors: string[] = [];
    ctx.story.onError = (message: string) => errors.push(message);
    ctx.story.Continue();
    expect(errors.join("\n")).toContain(
      "invalid argument #2 to 'format' (string expected, got table)",
    );
  });

  test("`%s` takes a string or a number and raises for any other value", (context) => {
    passes(`
local function raises(expected, ...)
  local ok, err = pcall(string.format, ...)
  assert(not ok and err == expected, tostring(err))
end
local t = setmetatable({}, { __tostring = function() return "gororoba" end })
raises("invalid argument #2 to 'format' (string expected, got table)", "%s", t)
raises("invalid argument #2 to 'format' (string expected, got table)", "%.3s", t)
raises("invalid argument #2 to 'format' (string expected, got nil)", "%s", nil)
raises("invalid argument #2 to 'format' (string expected, got boolean)", "%s", true)
raises("invalid argument #3 to 'format' (string expected, got boolean)", "%s|%s", 1, true)
raises("invalid argument #2 to 'format' (string expected, got function)", "%s", print)
assert(string.format("%s", 42) == "42")
assert(string.format("%s", 1.5) == "1.5")
assert(string.format("%s", "x") == "x")
assert(string.format("%.3s", "gororoba") == "gor")
assert(string.format("[%10s]", "gororoba") == "[  gororoba]")
assert(string.format("%s|%s", 1, "a") == "1|a")
`, context);
  });

  test("a `__tostring` that returns no string is never called", (context) => {
    passes(`
local called = false
local a = setmetatable({}, { __tostring = function() called = true return {} end })
local ok, err = pcall(string.format, "%s", a)
assert(not ok and err == "invalid argument #2 to 'format' (string expected, got table)", tostring(err))
assert(not called)
`, context);
  });

  test("an absent argument still raises the missing-argument error", (context) => {
    passes(`
local ok, err = pcall(string.format, "%s")
assert(not ok)
`, context);
  });
});
