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

describe("Luau varargs", () => {
  test("function with only `...` captures all args", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
function f(...) return select("#", ...) end
host_record(f())
host_record(f(10, 20, 30))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([0, 3]);
  });

  test("function with regular params plus `...`", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
function f(a, b, ...)
  return select("#", ...) + a + b
end
host_record(f(100, 200, 1, 2, 3))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([303]);
  });

  test("missing regular params bind to nil on variadic call", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
function f(a, ...)
  return tostring(a)
end
host_record(f())
host_record(f(7))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["nil", "7"]);
  });

  test("select(n, ...) returns nth and following extras", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
function f(...) return select(2, ...) end
host_record(f(10, 20, 30))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([20]);
  });

  test("`{...}` packs varargs into a table in source order", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
function f(...)
  local t = {...}
  host_record(t[1])
  host_record(t[2])
  host_record(t[3])
end
f("a", "b", "c")
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["a", "b", "c"]);
  });

  test("`return ...` propagates all varargs via multi-target assignment", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
function f(...) return ... end
local a, b, c = f(1, 2, 3)
host_record(a)
host_record(b)
host_record(c)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, 2, 3]);
  });

  test("`...` as last call-arg spreads into receiving stdlib", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
function f(...)
  host_record(string.format("%d/%d/%d", ...))
end
f(10, 20, 30)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["10/20/30"]);
  });
});
