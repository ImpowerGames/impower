import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, runToEnd } from "./runtimeRecordingHarness";

describe("Luau long strings treat backslashes as literal text", () => {
  test.for(["", "=", "=="])("closes after a backslash at level %s", (level, context) => {
    const ctx = makeRuntimeStoryFromSource(`function f()
  local s = [${level}[a\\]${level}]
  return #s
end
scene start
  : {f()}
end
`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story).trim()).toBe("2");
  });

  test("keeps escape spellings and the following statements intact", (context) => {
    const ctx = makeRuntimeStoryFromSource(`function f()
  local s = [[a\\]]
  local other = [[later]]
  return #s + #other + #[[\\n\\t]]
end
scene start
  : {f()}
end
`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story).trim()).toBe("11");
  });
});
