import { describe, expect, test } from "vitest";
import { runConformanceSource } from "./conformanceTestHarness";

const RECURSIVE = `function(n)
  if n == 0 then return "replacement" end
  return type(n - 1)
end`;

describe("a function assigned to a builtin's name inside a function", () => {
  test.for<[string, string]>([
    ["calls itself by that name", `type = ${RECURSIVE}\nassert(type(1) == "replacement")`],
    [
      "calls itself from a function nested in it",
      `type = function(n)
  local again = function() return type(n - 1) end
  if n == 0 then return "replacement" end
  return again()
end
assert(type(1) == "replacement")`,
    ],
    [
      "calls itself when a call returns it",
      `local function same(f) return f end\ntype = same(${RECURSIVE})\nassert(type(1) == "replacement")`,
    ],
    [
      "calls itself when several targets are assigned",
      `local a\na, type = 1, ${RECURSIVE}\nassert(a == 1 and type(1) == "replacement")`,
    ],
    [
      "calls itself when a field is assigned beside it",
      `local t = {}\nt.a, type = 1, ${RECURSIVE}\nassert(t.a == 1 and type(1) == "replacement")`,
    ],
    [
      "calls the function assigned last",
      `type = function() return "first" end
local first = type
type = function(n)
  if n == 0 then return "second" end
  return type(n - 1)
end
assert(first() == "first" and type(1) == "second")`,
    ],
    [
      "is reached by calls after an assignment of several targets",
      `local a\na, type = 1, function() return "replacement" end\nassert(a == 1 and type(1) == "replacement")`,
    ],
    [
      "leaves the builtin to a call before the assignment",
      `local before = type(5)\ntype = ${RECURSIVE}\nassert(before == "number" and type(1) == "replacement")`,
    ],
    ["leaves the builtin to a call in the assigned value", `type = type(5)\nassert(type == "number")`],
    [
      "leaves the builtin to a function the assigned value calls",
      `type = (function() return type(5) end)()\nassert(type == "number")`,
    ],
    [
      "leaves the builtin to a call in another target's key",
      `local t = {}\nt[type(5)], type = 1, ${RECURSIVE}\nassert(t.number == 1 and type(1) == "replacement")`,
    ],
  ])("%s", ([_, source], context) => {
    const { errorMessages, warningMessages, returnedOK } = runConformanceSource(source, context);
    expect(errorMessages).toEqual([]);
    expect(warningMessages.filter((message) => message.includes("Cannot find variable"))).toEqual([]);
    expect(returnedOK).toBe(true);
  });
});
