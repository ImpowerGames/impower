import { describe, expect, test } from "vitest";
import { runConformanceSource, runConformanceSourceInternally } from "./conformanceTestHarness";
import { OVER_TYPESCRIPT_VM } from "../vmUnderTest";

const missing: [call: string, fn: string, args: string, message: string][] = [
  ["string.rep()", "string.rep", "", "missing argument #1 to 'rep' (string expected)"],
  ["string.rep('x')", "string.rep", "'x'", "missing argument #2 to 'rep' (number expected)"],
  ["string.sub()", "string.sub", "", "missing argument #1 to 'sub' (string expected)"],
  ["string.sub('x')", "string.sub", "'x'", "missing argument #2 to 'sub' (number expected)"],
  ["string.upper()", "string.upper", "", "missing argument #1 to 'upper' (string expected)"],
  ["string.format()", "string.format", "", "missing argument #1 to 'format' (string expected)"],
  ["string.format('%d')", "string.format", "'%d'", "missing argument #2"],
  ["string.byte()", "string.byte", "", "missing argument #1 to 'byte' (string expected)"],
  ["string.len()", "string.len", "", "missing argument #1 to 'len' (string expected)"],
  ["string.find('x')", "string.find", "'x'", "missing argument #2 to 'find' (string expected)"],
  ["string.gsub('x', 'x')", "string.gsub", "'x', 'x'", "missing argument #3 to 'gsub' (string/function/table expected)"],
  ["table.concat()", "table.concat", "", "missing argument #1 to 'concat' (table expected)"],
  ["table.insert()", "table.insert", "", "missing argument #1 to 'insert' (table expected)"],
  ["select()", "select", "", "missing argument #1 to 'select' (number expected)"],
  ["setmetatable({})", "setmetatable", "{}", "missing argument #2 to 'setmetatable' (nil or table expected)"],
  ["rawget({})", "rawget", "{}", "missing argument #2"],
  ["tostring()", "tostring", "", "missing argument #1"],
  ["getmetatable()", "getmetatable", "", "missing argument #1"],
  ["math.abs()", "math.abs", "", "missing argument #1 to 'abs' (number expected)"],
  ["math.floor()", "math.floor", "", "missing argument #1 to 'floor' (number expected)"],
  ["math.max()", "math.max", "", "missing argument #1 to 'max' (number expected)"],
  ["math.fmod(1)", "math.fmod", "1", "missing argument #2 to 'fmod' (number expected)"],
  ["os.difftime()", "os.difftime", "", "missing argument #1 to 'difftime' (number expected)"],
  ["xpcall(function() end)", "xpcall", "function() end", "missing argument #2 to 'xpcall' (function expected)"],
  ["setfenv(1)", "setfenv", "1", "missing argument #2 to 'setfenv' (table expected)"],
  ["bit32.lrotate(1)", "bit32.lrotate", "1", "missing argument #2 to 'lrotate' (number expected)"],
  ["bit32.rrotate(1)", "bit32.rrotate", "1", "missing argument #2 to 'rrotate' (number expected)"],
  ["debug.info(1)", "debug.info", "1", "missing argument #2 to 'info' (string expected)"],
];

describe("a state-aware builtin given too few arguments", () => {
  test.for(missing)("%s raises Luau's error", ([call, _fn, _args, message], context) => {
    const result = runConformanceSource(`local v = ${call}`, context);
    expect(result.returnedOK).toBe(false);
    expect(result.errorMessages.join("\n")).toContain(message);
  });

  test.for(missing)(
    "%s raises it through pcall",
    ([call, fn, args, message], context) => {
      const pcallArgs = args ? `${fn}, ${args}` : fn;
      const result = runConformanceSource(`
local ok, e = pcall(${pcallArgs})
assert(not ok, "pcall(${fn}) succeeded")
assert(e == "${message}", e)
local ok2, e2 = pcall(function() return ${call} end)
assert(not ok2, "the wrapped call succeeded")
assert(string.find(e2, "${message}", 1, true), e2)
`, context);
      expect(result.errorMessages).toEqual([]);
      expect(result.returnedOK).toBe(true);
    },
  );

  test("a builtin called through a value raises it too", (context) => {
    const result = runConformanceSource(`
local rep = string.rep
local ok, e = pcall(function() return rep() end)
assert(not ok, "rep() succeeded")
assert(string.find(e, "missing argument #1 to 'rep' (string expected)", 1, true), e)
local len = string.len
local ok2, e2 = pcall(function() return len() end)
assert(not ok2, "len() succeeded")
assert(string.find(e2, "missing argument #1 to 'len' (string expected)", 1, true), e2)
local v = rep()
`, context);
    expect(result.returnedOK).toBe(false);
    expect(result.errorMessages.join("\n")).toContain(
      "missing argument #1 to 'rep' (string expected)",
    );
  });

  test("os.difftime without its second argument subtracts zero", (context) => {
    const result = runConformanceSource(`
assert(os.difftime(5) == 5, tostring(os.difftime(5)))
assert(os.difftime(5, 2) == 3, tostring(os.difftime(5, 2)))
`, context);
    expect(result.errorMessages).toEqual([]);
    expect(result.returnedOK).toBe(true);
  });

  test("assert keeps Luau's message, which names no function", () => {
    const result = runConformanceSourceInternally(`
local ok, e = pcall(function() assert() end)
assert(not ok)
assert(e:sub(e:find(": ") + 2, #e) == "missing argument #1", e)
`);
    expect(result.errorMessages).toEqual([]);
    expect(result.returnedOK).toBe(true);
  });
});

const invalid: [line: string, message: string][] = [
  [`local s = ("abc"):rep("x")`, "invalid argument #1 to 'rep' (number expected, got string)"],
  [`local s = ("abc"):rep(true)`, "invalid argument #1 to 'rep' (number expected, got boolean)"],
  [`local s = ("abc"):rep(nil)`, "invalid argument #1 to 'rep' (number expected, got nil)"],
];

const invalidSparkdownMethods: [line: string, message: string][] = [
  [`local s = ("abc"):at("x")`, "invalid argument #1 to 'at' (number expected, got string)"],
  [`local s = ("abc"):padstart("x")`, "invalid argument #1 to 'padstart' (number expected, got string)"],
  [`local s = ("abc"):padstart(true)`, "invalid argument #1 to 'padstart' (number expected, got boolean)"],
  [`local s = ("abc"):padend("x")`, "invalid argument #1 to 'padend' (number expected, got string)"],
  [`local t = {1, 2}\nt:remove("x")`, "invalid argument #1 to 'remove' (number expected, got string)"],
  [`local t = {1, 2}\nt:remove(true)`, "invalid argument #1 to 'remove' (number expected, got boolean)"],
  [`local t = {}\nt:remove("x")`, "invalid argument #1 to 'remove' (number expected, got string)"],
  [`local t = {1, 2}\nt:insert("x", 5)`, "invalid argument #1 to 'insert' (number expected, got string)"],
  [`local t = {1, 2}\nlocal s = t:concat(",", "x")`, "invalid argument #2 to 'concat' (number expected, got string)"],
];

describe("a method's numeric argument", () => {
  test.runIf(OVER_TYPESCRIPT_VM).for(invalid)("%s raises Luau's invalid argument", ([line, message], context) => {
    const result = runConformanceSource(line, context);
    expect(result.returnedOK).toBe(false);
    expect(result.errorMessages.join("\n")).toContain(message);
  });

  test.for(invalidSparkdownMethods)("%s raises Luau's invalid argument", ([line, message], context) => {
    const result = runConformanceSource(line, context, "story");
    expect(result.returnedOK).toBe(false);
    expect(result.errorMessages.join("\n")).toContain(message);
  });

  test("a trailing nil is absent and a numeric string is a number", (context) => {
    const result = runConformanceSource(`
local t = {1, 2, 3}
assert(t:concat(",", nil) == "1,2,3", t:concat(",", nil))
assert(t:concat(",", 1, nil) == "1,2,3", t:concat(",", 1, nil))
assert(t:concat(",", 2, 3) == "2,3")
assert(("ab"):rep("2") == "abab")
local appended = t:insert("x")
assert(#appended == 4 and appended[4] == "x")
`, context, "story");
    expect(result.errorMessages).toEqual([]);
    expect(result.returnedOK).toBe(true);
  });
});
