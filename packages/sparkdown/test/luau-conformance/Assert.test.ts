import { describe, expect, test } from "vitest";
import { MAIN_FILE } from "../corpus/caseFormat";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";

function compileAndRun(source: string, context: RecordingContext) {
  const { story, program } = recordedStory(new Map([[MAIN_FILE, source]]), "story", context);
  const result = { program: program.program };
  const errors: string[] = [];
  story.onError = (m: string) => errors.push(m);
  story.ContinueMaximally();
  return { result, errors };
}

describe("native assert(cond [, message])", () => {
  test("truthy condition: no error", (context) => {
    const { errors } = compileAndRun(`scene start
  & run()
  done
end

function run()
assert(true)
assert(1)
assert("hello")
end
`, context);
    expect(errors).toEqual([]);
  });

  test("falsy condition (false): default message", (context) => {
    const { errors } = compileAndRun(`scene start
  & run()
  done
end

function run()
assert(false)
end
`, context);
    expect(errors.length).toBe(1);
    expect(errors[0]).toContain("assertion failed");
  });

  test("falsy condition with custom message", (context) => {
    const { errors } = compileAndRun(`scene start
  & run()
  done
end

function run()
assert(false, "custom failure")
end
`, context);
    expect(errors.length).toBe(1);
    expect(errors[0]).toContain("custom failure");
  });

  test("returns its arguments; zero args raises missing-argument", (context) => {
    const { errors } = compileAndRun(`scene start
  & run()
  done
end

function run()
assert(assert(1) == 1)
assert(type(assert({})) == 'table')
assert(select('#', assert(1, 2, 3)) == 3)
assert(table.concat(table.pack(assert(1, 2, 3)), "") == "123")
local ok, err = pcall(function() assert() end)
assert(not ok)
assert(err:find("missing argument #1") ~= nil)
local ok2, err2 = pcall(function() assert(nil) end)
assert(not ok2)
assert(err2:find("assertion failed!", 1, true) ~= nil)
end
`, context);
    expect(errors).toEqual([]);
  });

  test("assert(0) and assert('') pass under Lua truthiness", (context) => {
    const { errors } = compileAndRun(`scene start
  & run()
  done
end

function run()
assert(0)
assert("")
end
`, context);
    expect(errors).toEqual([]);
  });
});
