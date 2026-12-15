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
  story.onError = (m: string) => {
    if (/should be marked as: -> /.test(m)) return;
    errors.push(m);
  };
  story.ContinueMaximally();
  return { errors, recorded };
}

describe("anonymous function literals", () => {
  test("local f = function(x) return x * 2 end", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local f = function(x) return x * 2 end
host_record(f(5))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10]);
  });

  test("pass anonymous fn as call arg", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function call_with_5(fn)
return fn(5)
end

function run()
host_record(call_with_5(function(x) return x * 3 end))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([15]);
  });

  test("anonymous fn returning multi-value composes with multi-target", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local f = function() return 1, 2, 3 end
local a, b, c = f()
host_record(a)
host_record(b)
host_record(c)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, 2, 3]);
  });

  test("named knot called via stored value (existing -> divert literal)", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function double(x)
return x * 2
end

function run()
local f = -> double
host_record(f(5))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10]);
  });

  test("anonymous fn with two parameters", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local add = function(a, b) return a + b end
host_record(add(7, 8))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([15]);
  });

  test("multiple anonymous fns in same scope get unique names", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local doubler = function(x) return x * 2 end
local tripler = function(x) return x * 3 end
host_record(doubler(5))
host_record(tripler(5))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10, 15]);
  });
});

describe("bare knot names as values", () => {
  test("local f = double — bare function-knot reference works as value", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function double(x)
return x * 2
end

function run()
local f = double
host_record(f(5))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10]);
  });

  test("pass bare knot name as a function argument", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function double(x)
return x * 2
end

function call_it(fn, arg)
return fn(arg)
end

function run()
host_record(call_it(double, 5))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10]);
  });

  test("multiple bare knot references in scope", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function double(x)
return x * 2
end

function triple(x)
return x * 3
end

function pick(use_double, x)
local f = double
if use_double == 0 then
f = triple
end
return f(x)
end

function run()
host_record(pick(1, 5))
host_record(pick(0, 5))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10, 15]);
  });
});

describe("closures (capture-by-value)", () => {
  test("simple capture: function() return n + 1 end", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local n = 10
local f = function() return n + 1 end
host_record(f())
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([11]);
  });

  test("closure with user arg AND captured upval", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local n = 10
local f = function(x) return n + x end
host_record(f(5))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([15]);
  });

  test("two captures", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local a = 3
local b = 4
local f = function() return a * b end
host_record(f())
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([12]);
  });

  test("live capture: closure sees outer mutations", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local n = 10
local f = function() return n end
n = 100
host_record(f())
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([100]);
  });

  test("only locally-bound names ARE bound (params + locals don't capture)", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local f = function(x)
local y = x + 1
return y * 2
end
host_record(f(5))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([12]);
  });
});

describe("true lexical closures (open/close upvalues)", () => {
  test("closure mutation propagates to outer scope", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local n = 0
local incr = function()
n = n + 1
end
incr()
incr()
incr()
host_record(n)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([3]);
  });

  test("two closures sharing the same upval see each other's writes", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local n = 0
local incr = function()
n = n + 1
end
local read = function()
return n
end
incr()
incr()
host_record(read())
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([2]);
  });

  test("closure outlives its lexical parent (close-on-pop)", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & driver()
  done
end

function driver()
local g = make()
g()
g()
host_record(g())
end

function make()
local total = 0
local f = function()
total = total + 1
return total
end
return f
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([3]);
  });

  test("two closures share state via closed upval (table-routed)", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & driver()
  done
end

function driver()
local pair = make_totaler()
local bump = pair.bump
local peek = pair.peek
bump()
bump()
host_record(peek())
end

function make_totaler()
local n = 0
local bump = function()
n = n + 1
end
local peek = function()
return n
end
return { bump = bump, peek = peek }
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([2]);
  });
});

describe("nested named function definitions", () => {
  test("function defined inside another function is callable from its body", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
function helper()
return 42
end
host_record(helper())
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([42]);
  });

  test("nested function takes args and returns a computed value", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
function double(n)
return n * 2
end
host_record(double(7))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([14]);
  });

  test("nested function with the same name in two different functions does not collide", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & a()
  & b()
  done
end

function a()
function helper()
return 1
end
host_record(helper())
end

function b()
function helper()
return 2
end
host_record(helper())
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, 2]);
  });

  test("three-level nesting: function inside function inside function", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & outer()
  done
end

function outer()
function middle()
function inner()
return 99
end
host_record(inner())
end
middle()
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([99]);
  });
});
