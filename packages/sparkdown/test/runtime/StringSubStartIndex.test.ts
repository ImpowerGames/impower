import { beforeAll, describe, expect, test } from "vitest";
import { runConformanceSource } from "../luau-conformance/conformanceTestHarness";
import { inFunction, messageOf } from "../luau-conformance/luauSnippets";
import { loadOfficialLuauVm, type LuauVm } from "../luau-conformance/officialLuauVm";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

let vm: LuauVm;

beforeAll(async () => {
  vm = await loadOfficialLuauVm();
});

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

function raises(context: RecordingContext, call: string, message: string): void {
  const snippet = messageOf(inFunction(`return ${call}`));
  expect(vm(snippet)).toMatchObject({ status: "ok", error: null, prints: [message] });
  const result = runConformanceSource(snippet, context);
  expect(result.errorMessages).toEqual([]);
  expect(result.returnedOK).toBe(true);
}

describe("string.sub start index", () => {
  test("function form raises invalid argument #2 for a nil start index", (context) => {
    raises(context, `string.sub("abc", nil)`, "invalid argument #2 to 'sub' (number expected, got nil)");
  });

  test("method form raises invalid argument #2 for a nil start index", (context) => {
    raises(context, `("abc"):sub(nil)`, "invalid argument #2 to 'sub' (number expected, got nil)");
  });

  test("a table start index names its type", (context) => {
    raises(context, `string.sub("abc", {})`, "invalid argument #2 to 'sub' (number expected, got table)");
    raises(context, `("abc"):sub({})`, "invalid argument #2 to 'sub' (number expected, got table)");
  });

  test("a table end index raises", (context) => {
    raises(context, `string.sub("abc", 1, {})`, "invalid argument #3 to 'sub' (number expected, got table)");
    raises(context, `("abc"):sub(1, {})`, "invalid argument #3 to 'sub' (number expected, got table)");
  });

  test("an absent or nil end index means to the end", (context) => {
    expect(probe(context, `string.sub("abc", 2)`)).toBe("Got true bc.");
    expect(probe(context, `string.sub("abc", 2, nil)`)).toBe("Got true bc.");
    expect(probe(context, `("abc"):sub(2)`)).toBe("Got true bc.");
    expect(probe(context, `("abc"):sub(2, nil)`)).toBe("Got true bc.");
  });
});
