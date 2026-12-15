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

describe("setmetatable / getmetatable", () => {
  test("setmetatable returns the table and stores the metatable", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local t = {}
local mt = {}
local r = setmetatable(t, mt)
host_record(r == t)
host_record(getmetatable(t) == mt)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([true, true]);
  });

  test("setmetatable(t, nil) clears the metatable", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local t = setmetatable({}, { x = 1 })
host_record(getmetatable(t) ~= nil)
setmetatable(t, nil)
host_record(getmetatable(t) == nil)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([true, true]);
  });

  test("__metatable field hides and protects the real metatable", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local t = setmetatable({}, { __metatable = "locked" })
host_record(getmetatable(t))
local ok = pcall(function() setmetatable(t, {}) end)
host_record(ok)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["locked", false]);
  });
});

describe("__index metamethod", () => {
  test("table-form __index chains lookup to parent", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local parent = { x = 10, y = 20 }
local child = setmetatable({}, { __index = parent })
host_record(child.x)
host_record(child.y)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10, 20]);
  });

  test("direct child key shadows parent", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local parent = { x = 10 }
local child = setmetatable({}, { __index = parent })
child.x = 99
host_record(child.x)
host_record(parent.x)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([99, 10]);
  });

  test("__index chain across multiple levels", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local gp = { name = "grandparent" }
local p = setmetatable({}, { __index = gp })
local c = setmetatable({}, { __index = p })
host_record(c.name)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["grandparent"]);
  });

  test("function-form __index", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local t = setmetatable({}, {
  __index = function(tbl, key)
    return "missing:" .. key
  end,
})
host_record(t.foo)
host_record(t.bar)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["missing:foo", "missing:bar"]);
  });
});

describe("__newindex metamethod", () => {
  test("table-form __newindex redirects new keys to target", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local fallback = {}
local t = setmetatable({ existing = 1 }, { __newindex = fallback })
t.existing = 99
t.new = 42
host_record(t.existing)
host_record(rawget(t, "new"))
host_record(fallback.new)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([99, null, 42]);
  });

  test("function-form __newindex receives (t, key, value)", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local logged = {}
local t = setmetatable({}, {
  __newindex = function(tbl, key, value)
    rawset(logged, key, value)
  end,
})
t.a = 1
t.b = 2
host_record(rawget(t, "a"))
host_record(logged.a)
host_record(logged.b)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([null, 1, 2]);
  });
});

describe("arithmetic metamethods", () => {
  test("__add fires when one operand is a table", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local mt = { __add = function(a, b) return 99 end }
local v = setmetatable({}, mt)
local w = setmetatable({}, mt)
host_record(v + w)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([99]);
  });

  test("__sub", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local mt = { __sub = function(a, b) return a.n - b.n end }
local x = setmetatable({ n = 10 }, mt)
local y = setmetatable({ n = 3 }, mt)
host_record(x - y)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([7]);
  });

  test("__unm (unary minus)", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local mt = { __unm = function(v) return -v.x end }
local p = setmetatable({ x = 5 }, mt)
host_record(-p)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([-5]);
  });
});

describe("comparison metamethods", () => {
  test("__eq fires when both operands are tables with the same metatable", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local mt = { __eq = function(a, b) return a.k == b.k end }
local a = setmetatable({ k = "hi" }, mt)
local b = setmetatable({ k = "hi" }, mt)
local c = setmetatable({ k = "bye" }, mt)
host_record(a == b)
host_record(a == c)
host_record(a ~= c)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([true, false, true]);
  });

  test("__lt with symmetric > and < dispatch", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local mt = { __lt = function(a, b) return a.n < b.n end }
local one = setmetatable({ n = 1 }, mt)
local two = setmetatable({ n = 2 }, mt)
host_record(one < two)
host_record(two > one)
host_record(two < one)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([true, true, false]);
  });

  test("__le for less-than-or-equal", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local mt = { __le = function(a, b) return a.n <= b.n end }
local one = setmetatable({ n = 1 }, mt)
local two = setmetatable({ n = 1 }, mt)
host_record(one <= two)
host_record(two <= one)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([true, true]);
  });
});

describe("__tostring metamethod", () => {
  test("__tostring formats a custom display string", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local mt = { __tostring = function(t) return "Point(" .. t.x .. "," .. t.y .. ")" end }
local p = setmetatable({ x = 1, y = 2 }, mt)
host_record(tostring(p))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["Point(1,2)"]);
  });
});

describe("__call metamethod", () => {
  test("__call dispatches calls on a table value", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local mt = { __call = function(t) return t.value * 2 end }
local f = setmetatable({ value = 21 }, mt)
host_record(f())
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([42]);
  });
});

describe("metamethod property names compile", () => {
  test("mt.__len = ... compiles (dot-assignment to metamethod key)", (context) => {
    const { errors } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local mt = {}
mt.__len = function() return 7 end
host_record(1)
end
`, context);
    expect(errors).toEqual([]);
  });

  test("getmetatable(x).__index = ... compiles (call-chain assignment)", (context) => {
    const { errors } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local t = {}
setmetatable(t, {})
getmetatable(t).__index = function() return 7 end
host_record(1)
end
`, context);
    expect(errors).toEqual([]);
  });

  test("obj.__call read compiles (dot-read of metamethod key)", (context) => {
    const { errors } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local mt = { __call = function() return 42 end }
local fn = mt.__call
host_record(fn())
end
`, context);
    expect(errors).toEqual([]);
  });
});
