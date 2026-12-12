import { describe, expect, test } from "vitest";
import { runConformanceSource } from "./conformanceTestHarness";

describe("function statement naming an enclosing function's local", () => {
  test("assigns the enclosing local", (context) => {
    const r = runConformanceSource(`local function g() return 1 end
local function changeFixed() function g() return 3 end end
changeFixed()
assert(g() == 3, tostring(g()))`, context);
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("a variadic definition assigns the enclosing local", (context) => {
    const r = runConformanceSource(`local function g() return 1 end
local function changeFixed() function g(...) return select("#", ...) + 3 end end
changeFixed()
assert(g() == 3, tostring(g()))
assert(g(1, 2) == 5, tostring(g(1, 2)))`, context);
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("assigns a local defined two functions up", (context) => {
    const r = runConformanceSource(`local function g() return 1 end
local function outer()
  local function inner() function g() return 3 end end
  inner()
end
outer()
assert(g() == 3, tostring(g()))`, context);
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("assigns a parameter of the enclosing function", (context) => {
    const r = runConformanceSource(`local function outer(g)
  local function change() function g() return 3 end end
  change()
  return g()
end
assert(outer(nil) == 3, tostring(outer(nil)))`, context);
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("the defining function and other closures see the new value", (context) => {
    const r = runConformanceSource(`local g = nil
local function get() return g() end
local function change()
  function g() return 3 end
  return g()
end
assert(change() == 3)
assert(get() == 3, tostring(get()))
assert(g() == 3, tostring(g()))`, context);
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("a local of the same function is assigned in place", (context) => {
    const r = runConformanceSource(`local function g() return 1 end
function g() return 3 end
assert(g() == 3, tostring(g()))`, context);
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("a name no enclosing function declares is reachable after its block in the defining function", (context) => {
    const r = runConformanceSource(`local function f()
  do
    function h() return 5 end
  end
  return h()
end
assert(f() == 5, tostring(f()))`, context);
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });
});

describe("a function nested in a define's method", () => {
  test("a function statement assigns the method's parameter", (context) => {
    const r = runConformanceSource(`define thing with
  function change(math)
    local function inner()
      function math() return 3 end
    end
    inner()
    return math()
  end
end
assert(thing.change(nil) == 3)`, context, "story");
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("a function statement assigns the method's local", (context) => {
    const r = runConformanceSource(`define thing with
  function change()
    local math = nil
    local function inner()
      function math() return 3 end
    end
    inner()
    return math()
  end
end
assert(thing.change() == 3)`, context, "story");
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("reads and writes the method's local", (context) => {
    const r = runConformanceSource(`define thing with
  function get()
    local math = 5
    local function read() return math end
    local function write() math = 6 end
    local before = read()
    write()
    return before, math
  end
end
local before, after = thing.get()
assert(before == 5, tostring(before))
assert(after == 6, tostring(after))`, context, "story");
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });
});
