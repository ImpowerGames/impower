import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedStory";
import { runConformanceSource, runConformanceSourceInternally } from "./conformanceTestHarness";
import { OVER_TYPESCRIPT_VM } from "../vmUnderTest";

const passesInternally = (source: string, name = "repro.luau") => {
  const r = runConformanceSourceInternally(source, name);
  expect(r.errorMessages.join("\n")).toBe("");
  expect(r.returnedOK).toBe(true);
};

const passes = (source: string, context: RecordingContext) => {
  const r = runConformanceSource(source, context);
  expect(r.errorMessages.join("\n")).toBe("");
  expect(r.returnedOK).toBe(true);
};

describe("error with a non-string value", () => {
  test("pcall returns the table error raised", (context) => {
    passes(`local t = {1}
local ok, err = pcall(function() error(t) end)
assert(not ok and err == t)`, context);
  });

  test("pcall(error, t) returns the table", (context) => {
    passes(`local t = {1}
local ok, err = pcall(error, t)
assert(not ok and err == t)`, context);
  });

  test("error through a local alias returns the table", (context) => {
    passes(`local t = {1}
local e = error
local ok, err = pcall(function() e(t) end)
assert(not ok and err == t)`, context);
  });

  test("error(nil) raises nil", (context) => {
    passes(`local ok, err = pcall(function() error(nil) end)
assert(not ok and err == nil)
local ok2, err2 = pcall(error)
assert(not ok2 and err2 == nil)
assert(select('#', pcall(error)) == 2)`, context);
  });

  test("error() with no argument raises nil", (context) => {
    passes(`local ok, err = pcall(function() error() end)
assert(not ok and err == nil)`, context);
  });

  test("a boolean is raised unchanged", (context) => {
    passes(`local ok, err = pcall(function() error(false) end)
assert(not ok and err == false)`, context);
  });

  test("a function value is raised unchanged", (context) => {
    passes(`local f = function() end
local ok, err = pcall(function() error(f) end)
assert(not ok and err == f)`, context);
  });

  test("a string and a number message still get the position prefix", () => {
    passesInternally(`local ok, err = pcall(function() error("oops") end)
assert(err == "repro.luau:1: oops", err)
local ok2, err2 = pcall(function() error(42) end)
assert(err2 == "repro.luau:3: 42", err2)`);
  });

  test("xpcall's handler receives the value", (context) => {
    passes(`local t = {1}
local ok, err = xpcall(function() error(t) end, function(e) return e == t end)
assert(not ok and err == true)
local ok2, err2 = xpcall(function() error(t) end, function(e) return e end)
assert(not ok2 and err2 == t)`, context);
  });

  test("xpcall returns error in error handling when its handler fails", (context) => {
    passes(`local t = {1}
local ok, err = xpcall(function() error(t) end, function(e) error("handler") end)
assert(not ok and err == "error in error handling")
local ok2, err2 = xpcall(function() error("x") end, function(e) error("handler") end)
assert(not ok2 and err2 == "error in error handling")`, context);
  });

  test("a metamethod that is error raises the table it receives", (context) => {
    passes(`local t = {}
setmetatable(t, { __len = error })
local ok, err = pcall(function() return #t end)
assert(not ok and err == t)`, context);
  });

  test("a nested pcall rethrowing the value keeps it", (context) => {
    passes(`local t = {1}
local ok, err = pcall(function()
  local ok2, err2 = pcall(error, t)
  error(err2)
end)
assert(not ok and err == t)`, context);
  });

  test("a value raised in a builtin's callback reaches pcall unchanged", (context) => {
    passes(`local t = {}
local ok, err = pcall(table.sort, {2, 1}, function() error(t) end)
assert(not ok and rawequal(err, t))
local ok2, err2 = pcall(function()
  table.sort({2, 1}, function() error(t) end)
end)
assert(not ok2 and rawequal(err2, t))
local ok3, err3 = pcall(string.gsub, "a", "a", function() error(nil) end)
assert(not ok3 and err3 == nil)
local ok4, err4 = xpcall(function()
  table.sort({2, 1}, function() error(t) end)
end, function(e) return rawequal(e, t) end)
assert(not ok4 and err4 == true)`, context);
  });

  test("string.format raises for a table under %s before its __tostring runs", (context) => {
    passes(`local t = {}
local v = setmetatable({}, { __tostring = function() error(t) end })
local ok, err = pcall(string.format, "%s", v)
assert(not ok and err == "invalid argument #2 to 'format' (string expected, got table)", tostring(err))`, context);
  });

  test("an uncaught table error still ends the story with an error", (context) => {
    const r = runConformanceSource(`error({})`, context);
    expect(r.errorMessages.length).toBe(1);
    expect(r.errorMessages[0]).toMatch(/^RUNTIME ERROR/);
    expect(r.returnedOK).toBe(false);
  });
});

describe("a VM-raised error trapped by pcall", () => {
  const trapped = (body: string, expected: string) =>
    passesInternally(`local ok, err = pcall(function()
${body}
end)
assert(not ok)
assert(err == ${JSON.stringify(expected)}, err)`);

  test("calling nil", () => {
    trapped(`local f
f()`, "repro.luau:3: attempt to call a nil value");
  });

  test("calling a number", () => {
    trapped(`local f = 42
f()`, "repro.luau:3: attempt to call a number value");
  });

  test("calling the nil an __index returned", () => {
    trapped(`local t = setmetatable({}, { __index = function() return nil end })
t.f()`, "repro.luau:3: attempt to call a nil value");
  });

  test("indexing nil with a name", () => {
    trapped(`local t = nil
return t.x`, "repro.luau:3: attempt to index nil with 'x'");
  });

  test("arithmetic on nil and a number", () => {
    trapped(`local x = nil
return x + 5`, "repro.luau:3: attempt to perform arithmetic (add) on nil and number");
  });

  test("arithmetic on two strings", () => {
    trapped(`local a = "a"
return a + "b"`, "repro.luau:3: attempt to perform arithmetic (add) on string");
  });

  test("comparing nil with a number", () => {
    trapped(`local x = nil
return 1 > x`, "repro.luau:3: attempt to compare nil < number");
  });

  test("a nil table index", () => {
    trapped(`local t = {}
t[nil] = 2`, "repro.luau:3: table index is nil");
  });

  test("concatenating nil", () => {
    trapped(`local x = nil
return "a" .. x`, "repro.luau:3: attempt to concatenate string with nil");
  });

  test("the length of nil keeps I-1083's text", () => {
    trapped(`local x = nil
return #x`, "repro.luau:3: attempt to get length of a nil value");
  });

  test("the length of a number, a boolean or a function", () => {
    trapped(`local n = 42
return #n`, "repro.luau:3: attempt to get length of a number value");
    trapped(`local b = true
return #b`, "repro.luau:3: attempt to get length of a boolean value");
    trapped(`local f = function() end
return #f`, "repro.luau:3: attempt to get length of a function value");
  });

  test("an index key is quoted up to 64 bytes", () => {
    trapped(`local t, k = nil, string.rep("界", 21)
return t[k]`, `repro.luau:3: attempt to index nil with '${"界".repeat(21)}'`);
    trapped(`local t, k = nil, string.rep("界", 22)
return t[k]`, "repro.luau:3: attempt to index nil with string");
    trapped(`local t, k = nil, string.rep("a", 65)
return t[k]`, "repro.luau:3: attempt to index nil with string");
  });

  test("a quoted index key shows only the bytes before a NUL", () => {
    trapped(`local t, k = nil, "a" .. string.char(0) .. "b"
return t[k]`, "repro.luau:3: attempt to index nil with 'a'");
    trapped(`local t, k = nil, "a" .. string.char(0) .. "b"
t[k] = 1`, "repro.luau:3: attempt to index nil with 'a'");
  });

  test("negating nil keeps I-1083's text", () => {
    trapped(`local x = nil
return -x`, "repro.luau:3: attempt to perform arithmetic (unm) on a nil value");
  });

  test("arithmetic on a table and a number", () => {
    trapped(`local t = {}
return t + 1`, "repro.luau:3: attempt to perform arithmetic (add) on table and number");
  });

  test("arithmetic on a number and a non-numeric string names both", () => {
    trapped(`local s = "x"
return 2 * s`, "repro.luau:3: attempt to perform arithmetic (mul) on number and string");
  });

  test("negating a table", () => {
    trapped(`local t = {}
return -t`, "repro.luau:3: attempt to perform arithmetic (unm) on table");
  });

  test("floor division and power on nil name Luau's operators", () => {
    trapped(`local x = nil
return 1 // x`, "repro.luau:3: attempt to perform arithmetic (idiv) on number and nil");
    trapped(`local x = nil
return 2 ^ x`, "repro.luau:3: attempt to perform arithmetic (pow) on number and nil");
  });

  test("comparing two tables with no metamethod", () => {
    trapped(`local a, b = {}, {}
return a < b`, "repro.luau:3: attempt to compare table < table");
  });

  test("comparing nil with >= names the operands reversed", () => {
    trapped(`local x = nil
return x >= 1`, "repro.luau:3: attempt to compare number <= nil");
  });

  test("indexing a number", () => {
    trapped(`local n = 5
return n.x`, "repro.luau:3: attempt to index number with 'x'");
  });

  test("indexing nil with a number key names its type", () => {
    trapped(`local t = nil
return t[1]`, "repro.luau:3: attempt to index nil with number");
  });

  test("a dotted read through a missing member", () => {
    trapped(`local t = {}
return t.a.b`, "repro.luau:3: attempt to index nil with 'b'");
  });

  test("assigning into nil", () => {
    trapped(`local t = {}
t.x.y = 1`, "repro.luau:3: attempt to index nil with 'y'");
  });

  test("an error in a metamethod body takes that body's line", () => {
    passesInternally(`local t = setmetatable({}, { __index = function(t, k)
  local x = nil
  return x.y
end })
local ok, err = pcall(function() return t.a end)
assert(not ok)
assert(err == "repro.luau:3: attempt to index nil with 'y'", err)`);
  });

  test("an uncaught VM error ends the story with the positioned message", () => {
    const r = runConformanceSourceInternally(`local f\nf()`, "repro.luau");
    expect(r.errorMessages).toEqual([
      expect.stringMatching(/repro\.luau:2: attempt to call a nil value$/),
    ]);
  });

  test.runIf(OVER_TYPESCRIPT_VM)("a stdlib argument error has no position", (context) => {
    passes(`local ok, err = pcall(function() return math.abs() end)
assert(not ok)
assert(err == "missing argument #1 to 'abs' (number expected)", err)
local ok2, err2 = pcall(function() return math.floor("x") end)
assert(not ok2)
assert(err2 == "invalid argument #1 to 'floor' (number expected, got string)", err2)`, context);
  });
});
