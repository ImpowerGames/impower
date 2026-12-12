import { beforeAll, describe, expect, test } from "vitest";
import { runConformanceSource } from "./conformanceTestHarness";
import { loadOfficialLuauVm, type LuauVm } from "./officialLuauVm";

let vm: LuauVm;

beforeAll(async () => {
  vm = await loadOfficialLuauVm();
});

const cases: [string, string][] = [
  [
    "a local receiver an argument reassigns is read after the arguments",
    `local t = { tag = 1, m = function(self, _) return self.tag end }
local function r() t = { tag = 2, m = function(self, _) return 99 end } return 0 end
local got = t:m(r())
assert(got == 99, "got " .. tostring(got))`,
  ],
  [
    "a local receiver passes the table it holds after the arguments as self",
    `local t = { tag = 1, m = function(self, _) return self.tag end }
local function r() t = { tag = 2, m = t.m } return 0 end
local got = t:m(r())
assert(got == 2, "got " .. tostring(got))`,
  ],
  [
    "a local receiver's method is looked up after the arguments",
    `local t = { tag = 1, m = function(self, _) return self.tag end }
local function r() t.m = function(self, _) return 99 end return 0 end
local got = t:m(r())
assert(got == 99, "got " .. tostring(got))`,
  ],
  [
    "a local receiver keeps every argument in order",
    `local t = { m = function(self, a, b, c) return self.tag .. a .. b .. c end, tag = "x" }
local function r() t = { m = t.m, tag = "y" } return "2" end
local got = t:m("1", r(), "3")
assert(got == "y123", "got " .. tostring(got))`,
  ],
  [
    "a local receiver spreads a last call's values",
    `local t = { m = function(self, a, b, c) return self.tag .. a .. b .. c end, tag = "x" }
local function r() t = { m = t.m, tag = "y" } return "2", "3" end
local got = t:m("1", r())
assert(got == "y123", "got " .. tostring(got))`,
  ],
  [
    "a local receiver with no other arguments",
    `local t = { tag = 3, m = function(self) return self.tag end }
local got = t:m()
assert(got == 3, "got " .. tostring(got))`,
  ],
  [
    "a local receiver passes nothing for a last call that returns no values",
    `local t = { m = function(self, ...) return select("#", ...) end }
local function r() t = { m = t.m } end
local got = t:m(1, r())
assert(got == 1, "got " .. tostring(got))`,
  ],
  [
    "a local receiver spreads a last vararg",
    `local function f(...)
  local t = { tag = "x", m = function(self, a, b) return self.tag .. a .. b end }
  return t:m(...)
end
local got = f("1", "2")
assert(got == "x12", "got " .. tostring(got))`,
  ],
  [
    "a global receiver is read before the arguments",
    `t = { tag = 1, m = function(self, _) return self.tag end }
local function r() t = { tag = 2, m = function(self, _) return 99 end } return 0 end
local got = t:m(r())
assert(got == 1, "got " .. tostring(got))`,
  ],
  [
    "a field receiver is read before the arguments",
    `local o = { x = { tag = 1, m = function(self, _) return self.tag end } }
local function r() o.x = { tag = 2, m = function(self, _) return 99 end } return 0 end
local got = o.x:m(r())
assert(got == 1, "got " .. tostring(got))`,
  ],
  [
    "a local copy of a field keeps the table it holds",
    `local o = { x = { tag = 1, m = function(self, _) return self.tag end } }
local t = o.x
local function r() o.x = { tag = 2, m = function(self, _) return 99 end } return 0 end
local got = t:m(r())
assert(got == 1, "got " .. tostring(got))`,
  ],
  [
    "an upvalue receiver is read before the arguments",
    `local t = { tag = 1, m = function(self, _) return self.tag end }
local function r() t = { tag = 2, m = function(self, _) return 99 end } return 0 end
local function call() return t:m(r()) end
local got = call()
assert(got == 1, "got " .. tostring(got))`,
  ],
];

describe("a colon call's receiver order", () => {
  test.for(cases)("%s, in the official Luau VM", ([, source]) => {
    expect(vm(source)).toMatchObject({ status: "ok", error: null });
  });

  test.for(cases)("%s", ([, source], context) => {
    const r = runConformanceSource(source, context);
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });
});
