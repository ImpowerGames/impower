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

describe("__namecall", () => {
  test("function handler fires for colon-calls with no method", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local obj = newproxy(true)
getmetatable(obj).__namecall = function(self, arg) return 42 + arg end
host_record(obj:Foo(10))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([52]);
  });

  test("callable-table handler resolves through __call", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local obj = newproxy(true)
local t = {}
setmetatable(t, { __call = function(self1, self2, arg) return 42 + arg end })
getmetatable(obj).__namecall = t
host_record(obj:Foo(10))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([52]);
  });
});

describe("__call via pcall", () => {
  test("pcall on a callable table rewrites to __call(t, args...)", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local t = setmetatable({}, { __call = function(self, a, b) return a + b end })
local ok, r = pcall(t, 3, 4)
host_record(ok)
host_record(r)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([true, 7]);
  });
});

describe("__eq same-handler rule", () => {
  test("the handler is consulted for a == a", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local a = setmetatable({}, { __eq = function() return false end })
host_record(a == a)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([false]);
  });

  test("same metatable fires the handler", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local mt = { __eq = function(l, r) return #l == #r end }
local a = setmetatable({}, mt)
local b = setmetatable({}, mt)
host_record(a == b)
host_record(a ~= b)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([true, false]);
  });

  test("different metatables sharing one handler still fire it", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local function eq(l, r) return #l == #r end
local a = setmetatable({}, { __eq = eq })
local b = setmetatable({}, { __eq = eq })
host_record(a == b)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([true]);
  });

  test("distinct handlers do NOT fire — plain reference equality", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local a = setmetatable({}, { __eq = function(l, r) return #l == #r end })
local b = setmetatable({}, { __eq = function(l, r) return #l == #r end })
host_record(a == b)
host_record(a ~= b)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([false, true]);
  });
});

describe("first-class stdlib builtins through pcall", () => {
  test("pcall(rawequal, a, b) dispatches the builtin", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local ok1, r1 = pcall(rawequal, "a", "a")
host_record(ok1)
host_record(r1)
local ok2, r2 = pcall(rawequal, "a", "b")
host_record(ok2)
host_record(r2)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([true, true, true, false]);
  });

  test("under-application of a fixed-arity builtin traps", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
host_record(pcall(rawequal, "a") == false)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([true]);
  });
});

describe("vec3t metamethod arithmetic", () => {
  test("__idiv and __tostring dispatch; %g formats shortest-form", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function vec3t(x, y, z)
    return setmetatable({x=x, y=y, z=z}, {
        __add = function(l, r) return vec3t(l.x + r.x, l.y + r.y, l.z + r.z) end,
        __idiv = function(l, r) return type(r) == "number" and vec3t(l.x \\ r, l.y \\ r, l.z \\ r) or vec3t(l.x \\ r.x, l.y \\ r.y, l.z \\ r.z) end,
        __tostring = function(v) return string.format("%g, %g, %g", v.x, v.y, v.z) end
    })
end

function run()
host_record(tostring(vec3t(1,2,3) + vec3t(4,5,6)))
host_record(tostring(vec3t(1,2,3) \\ vec3t(2,4,2)))
host_record(tostring(vec3t(1,2,3) \\ 2))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["5, 7, 9", "0, 0, 1", "0, 1, 1"]);
  });

  test("`\\` and `\\=` call __idiv with the operands in their order (I-4659)", (context) => {
    const source = `scene start
  {run()}
  done
end

function run()
local halves = setmetatable({}, {
    __idiv = function(l, r) return (type(l) == "table" and "table" or l) .. " by " .. (type(r) == "table" and "table" or r) end
})
local held = halves
held \\= 3
return (halves \\ 2) .. ", " .. (7 \\ halves) .. ", " .. held
end
`;
    const { story } = recordedStory(new Map([[MAIN_FILE, source]]), "story", context);
    expect(story.ContinueMaximally()).toBe("table by 2, 7 by table, table by 3\n");
  });

  test("%g matches C semantics at the fixed/exponential boundary", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
host_record(string.format("%g", 5))
host_record(string.format("%g", 0.5))
host_record(string.format("%g", 100000))
host_record(string.format("%g", 1000000))
host_record(string.format("%g", 0.00001))
host_record(string.format("%.3g", 1234))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["5", "0.5", "100000", "1e+06", "1e-05", "1.23e+03"]);
  });
});
