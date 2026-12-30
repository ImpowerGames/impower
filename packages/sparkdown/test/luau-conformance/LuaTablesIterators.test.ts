import { describe, expect, test } from "vitest";
import { runConformanceSource } from "./conformanceTestHarness";

describe("nil entries don't exist", () => {
  test("constructor gaps (basic.luau lines 224-226)", (context) => {
    const r = runConformanceSource(
      `local t = {5, 6, 7, nil, 8}
assert(t[3] == 7)
assert(t[4] == nil)
assert(t[5] == 8)
local a = ''
for k in ipairs(t) do a = a .. k end
assert(a == "123", "got " .. a)`, context,
    );
    expect(
      r.errorMessages.filter((e) => !e.startsWith("RUNTIME")),
    ).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("pairs skips constructor gaps (lines 238-240)", (context) => {
    const r = runConformanceSource(
      `local a = ''
for k in pairs({5, 6, 7, nil, 8}) do a = a .. k end
assert(a == "1235", "got " .. a)`, context,
    );
    expect(
      r.errorMessages.filter((e) => !e.startsWith("RUNTIME")),
    ).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("duplicate fields assign left-to-right; nil deletes (lines 327-328)", (context) => {
    const r = runConformanceSource(
      `assert((function() local t = {data = 4, data = nil, data = 42} return t.data end)() == 42)
assert((function() local t = {data = 4, data = nil, data = 42, data = nil} return t.data end)() == nil)`, context,
    );
    expect(
      r.errorMessages.filter((e) => !e.startsWith("RUNTIME")),
    ).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("t[k] = nil deletes the key", (context) => {
    const r = runConformanceSource(
      `local t = {x = 1, y = 2}
t.x = nil
local a = ''
for k in pairs(t) do a = a .. k end
assert(a == "y", "got " .. a)`, context,
    );
    expect(
      r.errorMessages.filter((e) => !e.startsWith("RUNTIME")),
    ).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });
});

describe("iterator protocol", () => {
  test("manual ipairs iterator invocation (basic.luau lines 229-230)", (context) => {
    const r = runConformanceSource(
      `function concat(head, ...) if select('#', ...) == 0 then return tostring(head) else return tostring(head) .. "," .. concat(...) end end
local inext = ipairs({5,6,7})
assert(concat(inext({5,6,7}, 2)) == "3,7", "got " .. concat(inext({5,6,7}, 2)))`, context,
    );
    expect(
      r.errorMessages.filter((e) => !e.startsWith("RUNTIME")),
    ).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("for k,v in next, t (lines 253-258)", (context) => {
    const r = runConformanceSource(
      `local a = ''
for k in next,{5, 6, 7} do a = a .. k end
assert(a == "123", "got " .. a)
local s = ''
for k,v in next,{5, 6, 7} do s = s .. v end
assert(s == "567", "got " .. s)
local t = {}
for k,v in next,{a=1, b=2, c=3} do t[k] = v end
assert(t.a + t.b + t.c == 6)`, context,
    );
    expect(
      r.errorMessages.filter((e) => !e.startsWith("RUNTIME")),
    ).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("regression: pairs/ipairs loops and closure iterators still work", (context) => {
    const r = runConformanceSource(
      `local a = ''
for k, v in ipairs({9, 8, 7}) do a = a .. k .. v end
assert(a == "192837", "got " .. a)
local function range(n)
  local i = 0
  return function() i = i + 1 if i <= n then return i end end
end
local s = 0
for x in range(4) do s = s + x end
assert(s == 10)`, context,
    );
    expect(
      r.errorMessages.filter((e) => !e.startsWith("RUNTIME")),
    ).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });
});

describe("computed table keys", () => {
  test("{[1+2] = 4} evaluates the key at runtime (line 293)", (context) => {
    const r = runConformanceSource(
      `local t = {[1+2] = 4}
assert(t[3] == 4)
local k = "dy"
local u = {[k .. "n"] = 9}
assert(u.dyn == 9)
local s = {["lit"] = 1}
assert(s.lit == 1)`, context,
    );
    expect(
      r.errorMessages.filter((e) => !e.startsWith("RUNTIME")),
    ).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });
});

describe("a loop whose body gives each entry a new key", () => {
  test.for([
    ["pairs", "pairs(t)"],
    ["the table itself", "t"],
  ])("comes to each entry it began with once, through %s", ([, iterated], context) => {
    const result = runConformanceSource(
      `local t = { a = 1, b = 2, c = 3, d = 4 }
local visits, sum = 0, 0
for k, v in ${iterated} do
  t[k] = nil
  t[k .. "x"] = v
  visits = visits + 1
  sum = sum + v
end
print(visits .. " " .. sum .. " " .. t.ax + t.bx + t.cx + t.dx)`,
      context,
    );
    expect(result.errorMessages).toEqual([]);
    expect(result.printed).toEqual(["4 10 10"]);
  });
});
