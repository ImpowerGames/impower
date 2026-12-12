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

describe("Lua-fidelity multi-return spread", () => {
  test("f(g()) where g returns N spreads into f's N regular params", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
function g() return 1, 2, 3 end
function f(a, b, c) return a + b + c end
host_record(f(g()))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([6]);
  });

  test("f(g()) where g returns N spreads into f's variadic slot", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
function g() return 1, 2, 3 end
function f(...) return select("#", ...) end
host_record(f(g()))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([3]);
  });

  test("non-last multi-return truncates to first value", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
function g() return 1, 2, 3 end
function f(a, b) return a + b end
host_record(f(g(), 10))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([11]);
  });

  test("f(x, g()) spreads g's return values into the remaining params", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
function g() return 2, 3 end
function f(a, b, c) return a * 100 + b * 10 + c end
host_record(f(1, g()))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([123]);
  });

  test("table.unpack spreads into a non-variadic receiving function", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { 4, 5, 6 }
function f(a, b, c) return a + b + c end
host_record(f(table.unpack(t)))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([15]);
  });
});
