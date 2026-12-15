import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

function probe(context: RecordingContext, body: string): string {
  const ctx = makeRuntimeStoryFromSource(`scene start
  Got {run()}.
end
function run()
  local ok, e = pcall(function() return ${body} end)
  return tostring(ok) .. " " .. tostring(e)
end
`, context);
  const text = ctx.story.ContinueMaximally();
  expect(ctx.errorMessages).toEqual([]);
  return text.trim();
}

describe("string.sub start index", () => {
  test("function form raises invalid argument #2 for a nil start index", (context) => {
    expect(probe(context, `string.sub("abc", nil)`)).toBe(
      "Got false invalid argument #2 to 'sub' (number expected, got nil).",
    );
  });

  test("method form raises invalid argument #1 for a nil start index", (context) => {
    expect(probe(context, `("abc"):sub(nil)`)).toBe(
      "Got false invalid argument #1 to 'sub' (number expected, got nil).",
    );
  });

  test("a table start index names its type", (context) => {
    expect(probe(context, `string.sub("abc", {})`)).toBe(
      "Got false invalid argument #2 to 'sub' (number expected, got table).",
    );
    expect(probe(context, `("abc"):sub({})`)).toBe(
      "Got false invalid argument #1 to 'sub' (number expected, got table).",
    );
  });

  test("a table end index raises", (context) => {
    expect(probe(context, `string.sub("abc", 1, {})`)).toBe(
      "Got false invalid argument #3 to 'sub' (number expected, got table).",
    );
    expect(probe(context, `("abc"):sub(1, {})`)).toBe(
      "Got false invalid argument #2 to 'sub' (number expected, got table).",
    );
  });

  test("an absent or nil end index means to the end", (context) => {
    expect(probe(context, `string.sub("abc", 2)`)).toBe("Got true bc.");
    expect(probe(context, `string.sub("abc", 2, nil)`)).toBe("Got true bc.");
    expect(probe(context, `("abc"):sub(2)`)).toBe("Got true bc.");
    expect(probe(context, `("abc"):sub(2, nil)`)).toBe("Got true bc.");
  });
});
