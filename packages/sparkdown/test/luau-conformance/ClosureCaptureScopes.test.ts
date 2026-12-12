import { describe, expect, test } from "vitest";
import { runConformanceSource } from "./conformanceTestHarness";

describe("a closure captures the outer local it reads", () => {
  test.for<[string, string]>([
    [
      "a nested function declares a local of the same name",
      "local x = 7\nlocal f = function()\n  local g = function()\n    local x = 3\n    return x\n  end\n  return x + g() - 3\nend\nassert(f() == 7)\n",
    ],
    [
      "a nested function takes a parameter of the same name",
      "local x = 7\nlocal f = function()\n  local g = function(x) return x end\n  return x + g(0)\nend\nassert(f() == 7)\n",
    ],
    [
      "the body declares a local of the same name after the read",
      "local x = 7\nlocal f = function()\n  local y = x\n  local x = 3\n  return y + x - 3\nend\nassert(f() == 7)\n",
    ],
    [
      "a block in the body declares a local of the same name",
      "local x = 7\nlocal f = function()\n  do\n    local x = 3\n  end\n  return x\nend\nassert(f() == 7)\n",
    ],
    [
      "a loop in the body declares a variable of the same name",
      "local x = 7\nlocal f = function()\n  for x = 1, 2 do end\n  return x\nend\nassert(f() == 7)\n",
    ],
  ])("%s", ([_name, source], context) => {
    const r = runConformanceSource(source, context);
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("a parameter of the same name is the closure's own", (context) => {
    const r = runConformanceSource(
      "local x = 7\nlocal f = function(x) return x end\nassert(f(3) == 3)\n", context,
    );
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });
});

describe("a function of the same name declared elsewhere is another variable", () => {
  test.for<[string, string]>([
    [
      "declared in a nested function",
      `local x = 7
local f = function()
  local g = function()
    local function x() return 3 end
    return x()
  end
  return x + g() - 3
end
assert(f() == 7)`,
    ],
    [
      "declared after the read",
      `local x = 7
local f = function()
  local y = x
  local function x() return 3 end
  return y + x() - 3
end
assert(f() == 7)`,
    ],
    [
      "declared in a block",
      `local x = function() return 7 end
local f = function()
  do
    local function x() return 3 end
    assert(x() == 3)
  end
  return x()
end
assert(f() == 7)`,
    ],
    [
      "a function statement in a nested function names the outer local",
      `local x = 7
local f = function()
  local a = x
  local g = function()
    function x() return 3 end
    return x()
  end
  return a + g() - 3
end
assert(f() == 7)`,
    ],
    [
      "declared in a function beside one that reads the outer local",
      `local x = 7
local f = function()
  local h = function() return x end
  local g = function()
    local function x() return 3 end
    return x()
  end
  return h() + g() - 3
end
assert(f() == 7)`,
    ],
  ])("%s", ([_name, source], context) => {
    const r = runConformanceSource(source, context);
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test.for<[string, string]>([
    [
      "a local's initializer reads the outer local",
      `local x = 7
local f = function()
  local x = x + 1
  return x
end
assert(f() == 8)`,
    ],
    [
      "a write to the outer local beside a nested local of its name",
      `local x = 7
local f = function()
  local g = function() local x = 3 return x end
  x = 9
  return g()
end
assert(f() == 3)
assert(x == 9)`,
    ],
    [
      "a returned closure keeps the outer cell",
      `local function make()
  local x = 7
  return function()
    local g = function() local x = 3 return x end
    x += 1
    return x + g() - 3
  end
end
local f = make()
assert(f() == 8)
assert(f() == 9)`,
    ],
  ])("%s", ([_name, source], context) => {
    const r = runConformanceSource(source, context);
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test.for<[string, string]>([
    [
      "in the function's body",
      `local x = function() return 7 end
local f = function()
  function x() return 3 end
  return x()
end
assert(f() == 3)`,
    ],
    [
      "in a block of the function's body",
      `local x = function() return 7 end
local f = function()
  do
    function x() return 3 end
  end
  return x()
end
assert(f() == 3)`,
    ],
    [
      "variadic, in the function's body",
      `local function x(a, b) return b end
local f = function()
  function x(y, ...)
    local a, b, c = ...
    return a + b + c
  end
  return x(1, 2, 3, 4)
end
assert(f() == 9)`,
    ],
  ])("a function statement %s binds the name", ([_name, source], context) => {
    const r = runConformanceSource(source, context);
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });
});
