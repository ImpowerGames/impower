import { describe, expect, test } from "vitest";
import { MAIN_FILE } from "../corpus/caseFormat";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";

function compileAndCapture(source: string, context: RecordingContext): {
  errors: string[];
  recorded: unknown[];
} {
  const { story } = recordedStory(new Map([[MAIN_FILE, source]]), "story", context);
  const errors: string[] = [];
  const recorded: unknown[] = [];
  story.BindExternalFunction("host_record", (v: unknown) => {
    recorded.push(v);
    return v;
  });
  story.onError = (m: string) => errors.push(m);
  story.ContinueMaximally();
  return { errors, recorded };
}

describe("pcall — success path", () => {
  test("returns (true, ...returns) when the call succeeds", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local ok, result = pcall(function() return 42 end)
host_record(ok)
host_record(result)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([true, 42]);
  });

  test("passes args through to the callee", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local ok, sum = pcall(function(a, b) return a + b end, 10, 32)
host_record(ok)
host_record(sum)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([true, 42]);
  });

  test("accepts bare-named function targets", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function double(n)
return n * 2
end

function run()
local ok, v = pcall(double, 21)
host_record(ok)
host_record(v)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([true, 42]);
  });
});

describe("pcall — failure path", () => {
  test("traps a story.Error and returns (false, msg)", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local ok, err = pcall(function()
-- Call assert with a falsy value — assert raises a runtime error.
assert(false, "expected failure")
end)
host_record(ok)
host_record(string.contains(err, "expected failure"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([false, true]);
  });

  test("does not surface trapped errors to the host", (context) => {
    const { errors } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
pcall(function() assert(false, "should be swallowed") end)
end
`, context);
    expect(errors).toEqual([]);
  });

  test("execution continues after a trapped error", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
pcall(function() assert(false, "boom") end)
host_record("after pcall")
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["after pcall"]);
  });
});

describe("xpcall — message handler", () => {
  test("calls msgh with the error and returns (false, msgh(err))", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local ok, msg = xpcall(
function() assert(false, "raw error") end,
function(e) return "wrapped: " .. e end
)
host_record(ok)
host_record(string.contains(msg, "wrapped:"))
host_record(string.contains(msg, "raw error"))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([false, true, true]);
  });

  test("success path bypasses the handler", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local ok, result = xpcall(
function() return "ok" end,
function(e) return "should-not-see-this" end
)
host_record(ok)
host_record(result)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([true, "ok"]);
  });
});
