import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedStory";
import { runConformanceSource } from "./conformanceTestHarness";
import { OVER_TYPESCRIPT_VM } from "../vmUnderTest";

const passes = (source: string, context: RecordingContext) => {
  const r = runConformanceSource(source, context);
  expect(r.errorMessages.join("\n")).toBe("");
  expect(r.returnedOK).toBe(true);
};

const CHECK = `local bad = {}
local function check(f, want)
  local ok, v = pcall(f)
  if not ok and type(v) == "string" then
    v = v:sub((v:find(": ") or -1) + 2, #v)
  end
  local got = tostring(ok) .. "|" .. tostring(v)
  if got ~= want then
    table.insert(bad, "got " .. got .. ", want " .. want)
  end
end
local function done()
  assert(#bad == 0, table.concat(bad, "; "))
end
`;

describe("mixed-type binary operators", () => {
  test("equality of different types is false and never raises", (context) => {
    passes(`${CHECK}
check(function() return 1 == "1" end, "true|false")
check(function() return 1 ~= "1" end, "true|true")
check(function() return {} == "x" end, "true|false")
check(function() return "x" ~= {} end, "true|true")
check(function() return true == 1 end, "true|false")
check(function() return 0 == false end, "true|false")
check(function() return "true" == true end, "true|false")
check(function() return print == "print" end, "true|false")
check(function() return (function() end) == 0 end, "true|false")
check(function() return {} ~= true end, "true|true")
done()`, context);
  });

  test("equality of one type still compares values", (context) => {
    passes(`${CHECK}
check(function() return 1 == 1.0 end, "true|true")
check(function() return "a" == "a" end, "true|true")
check(function() return true == true end, "true|true")
check(function() return true == false end, "true|false")
check(function() return false ~= false end, "true|false")
check(function() local t = {} return t == t end, "true|true")
check(function() return {} == {} end, "true|false")
local function f() end
local g = function() return 1 end
check(function() return f == f end, "true|true")
check(function() return f == g end, "true|false")
check(function() return f == print end, "true|false")
check(function() return print == print end, "true|true")
done()`, context);
  });

  test("arithmetic on a boolean raises", (context) => {
    passes(`${CHECK}
check(function() return true + 1 end, "false|attempt to perform arithmetic (add) on boolean and number")
check(function() return 1 - false end, "false|attempt to perform arithmetic (sub) on number and boolean")
check(function() return true * true end, "false|attempt to perform arithmetic (mul) on boolean")
check(function() return "2" / true end, "false|attempt to perform arithmetic (div) on string and boolean")
check(function() return false % 2 end, "false|attempt to perform arithmetic (mod) on boolean and number")
check(function() return 2 ^ true end, "false|attempt to perform arithmetic (pow) on number and boolean")
check(function() return true // 1 end, "false|attempt to perform arithmetic (idiv) on boolean and number")
check(function() local b = true return -b end, "false|attempt to perform arithmetic (unm) on boolean")
done()`, context);
  });

  test("ordering of mixed types or two booleans raises", (context) => {
    passes(`${CHECK}
check(function() return 1 < "a" end, "false|attempt to compare number < string")
check(function() return "a" <= 5 end, "false|attempt to compare string <= number")
check(function() return 1 > "a" end, "false|attempt to compare string < number")
check(function() return 1 >= "1" end, "false|attempt to compare string <= number")
check(function() return true < false end, "false|attempt to compare boolean < boolean")
check(function() return 1 <= true end, "false|attempt to compare number <= boolean")
check(function() return true > 1 end, "false|attempt to compare number < boolean")
done()`, context);
  });

  test("what Luau coerces stays coerced", (context) => {
    passes(`${CHECK}
check(function() return "10" + 1 end, "true|11")
check(function() return 1 .. "" end, "true|1")
check(function() return "a" < "b" end, "true|true")
check(function() return 1 < 2.5 end, "true|true")
check(function() return "x" .. 2 end, "true|x2")
done()`, context);
  });

  test("a builtin predicate on a float returns a boolean", (context) => {
    passes(`${CHECK}
check(function() return math.isnan(math.huge) == false end, "true|true")
check(function() return type(math.isnan(1.5)) end, "true|boolean")
check(function() return math.isinf(math.huge) == true end, "true|true")
check(function() return math.isfinite(1.5) == true end, "true|true")
check(function() return math.isfinite(math.huge) end, "true|false")
check(function() return math.floor(2.5) end, "true|2")
check(function() return -2.5 end, "true|-2.5")
done()`, context);
  });

  test("metamethods run before the type checks raise", (context) => {
    passes(`${CHECK}
local mt = {
  __add = function(a, b) return "add" end,
  __lt = function(a, b) return true end,
  __le = function(a, b) return false end,
  __eq = function(a, b) return true end,
}
local a = setmetatable({}, mt)
local b = setmetatable({}, mt)
check(function() return a + true end, "true|add")
check(function() return false + a end, "true|add")
check(function() return a < b end, "true|true")
check(function() return a <= b end, "true|false")
check(function() return a == b end, "true|true")
check(function() return a == true end, "true|false")
check(function() return a < 1 end, "false|attempt to compare table < number")
done()`, context);
  });

  test.runIf(OVER_TYPESCRIPT_VM)("a table and a userdata sharing comparison handlers stay apart", (context) => {
    passes(`${CHECK}
local u = newproxy(true)
local mt = getmetatable(u)
mt.__eq = function() error("__eq ran") end
mt.__lt = function() return true end
mt.__le = function() return true end
mt.__add = function() return "add" end
local t = setmetatable({}, mt)
local u2 = newproxy(true)
getmetatable(u2).__lt = mt.__lt
check(function() return u == t end, "true|false")
check(function() return t ~= u end, "true|true")
check(function() return t < u end, "false|attempt to compare table < userdata")
check(function() return u <= t end, "false|attempt to compare userdata <= table")
check(function() return t > u end, "false|attempt to compare userdata < table")
check(function() return t + u end, "true|add")
check(function() return u < u2 end, "true|true")
check(function() return table.find({t}, u) end, "true|nil")
check(function() return table.find({u}, u) end, "true|1")
check(function() return (pcall(table.sort, {t, u})) end, "true|false")
done()`, context);
  });
});
