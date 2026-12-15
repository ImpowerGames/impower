import { describe, expect, test } from "vitest";
import { MAIN_FILE } from "../corpus/caseFormat";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";

function compileAndCapture(source: string, context: RecordingContext): {
  errors: string[];
  recorded: unknown[];
} {
  const { story } = recordedStory(new Map([[MAIN_FILE, source]]), "story", context);
  const recorded: unknown[] = [];
  story.BindExternalFunction("host_record", (v: unknown) => {
    recorded.push(v);
    return v;
  });
  const errors: string[] = [];
  story.onError = (m: string) => errors.push(m);
  story.ContinueMaximally();
  return { errors, recorded };
}

describe("method-call receiver single evaluation", () => {
  test("chained colon calls and trailing property access", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local a = {x=0}
function a:add (x) self.x, a.y = self.x+x, 20; return self end
host_record(a:add(10):add(20):add(30).x)
host_record(a.y)
local b = {x=5}
function b:get () return self end
host_record(b:get().x)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([60, 20, 5]);
  });
});

describe("multi-return adjustment", () => {
  test("no-value tails pack to zero values; non-last adjust to nil", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local pack = table.pack
function unl (t, i)
  i = i or 1
  if (i <= table.getn(t)) then
    return t[i], unl(t, i+1)
  end
end
local r = pack(unl({1, 2, 3}))
host_record(r.n)
host_record(r[3])
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([3, 3]);
  });

  test("zero-arg calls don't spread the caller's pending multi-return", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local function g() return 7, 8 end
local a, b, c = g(), g()
host_record(a)
host_record(b)
host_record(c)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([7, 7, 8]);
  });

  test("parens adjust to one value; extra native args are discarded", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local function f() return 1, 2, 30, 4 end
local function ret2 (a, b) return a, b end
local a, b, c = table.unpack(table.pack(ret2(f()), (ret2(f()))))
host_record(a)
host_record(b)
host_record(c)
host_record(math.sin(1, 2) == math.sin(1))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, 1, null, true]);
  });
});

describe("operator results adjust to one value", () => {
  test("and/or results truncate a multi-return RHS", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local function f() return 1, 2, 3 end
local a, b = 3 and f()
host_record(a)
host_record(b)
local c, d = nil or f()
host_record(c)
host_record(d)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, null, 1, null]);
  });

  test("table constructor entries lower whole node groups", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local function f (i) return i end
local x = {f'alo'..'xixi'}
host_record(x[1])
host_record(#x)
local y = {f'a', k = f'b'..'c', f'd'}
host_record(y[1])
host_record(y.k)
host_record(y[2])
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["aloxixi", 1, "a", "bc", "d"]);
  });
});

describe("self as a plain variable outside methods", () => {
  test("chunk-level self assignment is readable from dot-form functions", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local a = {i = 10}
self = 20
function a:x (x) return x+self.i end
function a.y (x) return x+self end
host_record(a:x(1))
host_record(a.y(1))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([11, 21]);
  });
});
