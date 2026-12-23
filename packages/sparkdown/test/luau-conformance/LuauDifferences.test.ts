import { beforeAll, describe, expect, test } from "vitest";
import { runConformanceSource } from "./conformanceTestHarness";
import { loadOfficialLuauVm, type LuauVm } from "./officialLuauVm";

let vm: LuauVm;

beforeAll(async () => {
  vm = await loadOfficialLuauVm();
});

type Difference = [title: string, snippet: string, luauPrints: string];

const checks = (differences: Difference[]) => {
  test.for(differences)("%s", ([, snippet, luauPrints], context) => {
    const luau = vm(snippet);
    expect(luau).toMatchObject({ status: "ok", error: null });
    expect(luau.prints).toEqual([luauPrints]);
    const result = runConformanceSource(snippet, context);
    expect(result.errorMessages).toEqual([]);
    expect(result.returnedOK).toBe(true);
  });
};

const messageOf = (call: string): string => `local ok, e = pcall(${call})
print((string.gsub(tostring(e), "^[^:]+:%d+: ", "")))`;

const placedMessageOf = (body: string): string => `local ok, e = pcall(function() ${body} end)
print((string.gsub(tostring(e), "^[^:]+:%d+: ", "CHUNK:LINE: ")))`;

const inFunction = (body: string): string => `function() ${body} end`;

const trapped = (call: string): string => `local ok = pcall(${call})
print(ok)`;

describe("a library namespace", () => {
  checks([
    ["a library read as a value is a table", `print(type(math))`, "table"],
    [
      "a library held in a local gives its functions",
      `local ok, got = pcall(function()
  local m = math
  return m.floor(2.5)
end)
print(got)`,
      "2",
    ],
    [
      "a write to a library's member raises the readonly error",
      messageOf(inFunction(`math.abs = 1`)),
      "attempt to modify a readonly table",
    ],
  ]);
});

describe("a colon call", () => {
  checks([
    [
      "a table's own gsub is called in place of the string method",
      `local t = {}
function t:gsub() return "own" end
local ok, got = pcall(function() return t:gsub() end)
print(got)`,
      "own",
    ],
    [
      "a table's own insert is called in place of the table method",
      `local t = {}
function t:insert() return "own" end
print(t:insert(1) == "own")`,
      "true",
    ],
    [
      "a table's own len is called in place of the table method",
      `local t = {}
function t:len() return "own" end
print(t:len() == "own")`,
      "true",
    ],
    ["gsub called on a string reads its pattern", `print((("a1b"):gsub("%d", "X")))`, "aXb"],
    [
      "gsub called on a string returns its count",
      `local _, count = ("abab"):gsub("a", "")
print(tostring(count))`,
      "2",
    ],
    [
      "match called on a string returns every capture",
      `local _, second = ("key=val"):match("(%w+)=(%w+)")
print(tostring(second))`,
      "val",
    ],
    [
      "concat called on a table with no such field raises an error",
      messageOf(inFunction(`local t = { "a", "b" } return t:concat()`)),
      "attempt to call missing method 'concat' of table",
    ],
    [
      "concat called on a table with a function element raises an error",
      `local t = { function() end, concat = table.concat }
${trapped(inFunction(`return t:concat()`))}`,
      "false",
    ],
    [
      "table.concat on a table with a function element raises Luau's error",
      messageOf("table.concat, { function() end }"),
      "invalid value (function) at index 1 in table for 'concat'",
    ],
  ]);
});

describe("rawset and rawget", () => {
  const keys: [name: string, key: string][] = [
    ["table", "{}"],
    ["boolean", "true"],
    ["function", "function() end"],
  ];
  checks([
    ...keys.map(([name, key]): Difference => [
      `rawset stores under a ${name} key`,
      `local t, k = {}, ${key}
pcall(rawset, t, k, 1)
print(tostring(t[k]))`,
      "1",
    ]),
    ...keys.map(([name, key]): Difference => [
      `rawget reads a ${name} key`,
      `local t, k = {}, ${key}
t[k] = 1
print(tostring(rawget(t, k)))`,
      "1",
    ]),
    ["rawset with a nil key raises Luau's error", messageOf("rawset, {}, nil, 1"), "table index is nil"],
    [
      "rawset with a not-a-number key raises Luau's error",
      `local _, e = pcall(rawset, {}, 0/0, 1)
print(e == "table index is NaN")`,
      "true",
    ],
    ["rawget with a nil key reads nil", `print(tostring(rawget({}, nil)))`, "nil"],
    ["rawget with a not-a-number key reads nil", `print(tostring(rawget({}, 0/0)))`, "nil"],
    [
      "rawset with a nil value removes the key",
      `local t = { 1, 2, 3 }
rawset(t, 3, nil)
print(#t)`,
      "2",
    ],
  ]);
});

describe("an error raised in a callback of a builtin", () => {
  checks([
    [
      "an error in a table.sort comparator reaches pcall unchanged",
      messageOf(`table.sort, {2, 1}, function() error("boom", 0) end`),
      "boom",
    ],
    [
      "an error in a string.gsub replacement reaches pcall unchanged",
      messageOf(`string.gsub, "a", "a", function() error("boom", 0) end`),
      "boom",
    ],
  ]);
});

describe("table.sort on values that do not compare", () => {
  checks([
    [
      "table.sort on two tables names the operator and both types",
      messageOf("table.sort, {{}, {}}"),
      "attempt to compare table < table",
    ],
    [
      "table.sort on a number and a string names both types in order",
      messageOf(`table.sort, {1, "a"}`),
      "attempt to compare string < number",
    ],
  ]);
});

describe("a builtin function passed where a table is expected", () => {
  checks([
    [
      "table.clear refuses a builtin function",
      messageOf(`table.clear, print`),
      "invalid argument #1 to 'clear' (table expected, got function)",
    ],
    [
      "table.insert refuses a builtin function",
      messageOf(`table.insert, print, 1`),
      "invalid argument #1 to 'insert' (table expected, got function)",
    ],
    [
      "rawset refuses a builtin function",
      messageOf(`rawset, print, "x", 1`),
      "invalid argument #1 to 'rawset' (table expected, got function)",
    ],
    [
      "setmetatable refuses a builtin function",
      messageOf(`setmetatable, print, {}`),
      "invalid argument #1 to 'setmetatable' (table expected, got function)",
    ],
  ]);
});

describe("the levels of error and debug.info", () => {
  const lineOf = (name: string): string => `(tonumber(string.match(${name}, ":(%d+):")) or 0)`;
  checks([
    [
      "error at level 0 raises the bare message",
      `local ok, e = pcall(function() error("nope", 0) end)
print(e)`,
      "nope",
    ],
    ["error at level 1 raises the message with a position", placedMessageOf(`error("nope", 1)`), "CHUNK:LINE: nope"],
    [
      "error at level 0 and level 1 raise different messages",
      `local function raise(level) error("nope", level) end
local _, bare = pcall(raise, 0)
local _, placed = pcall(raise, 1)
print(bare == placed)`,
      "false",
    ],
    [
      "error at level 2 names the caller's line",
      `local function g(level)
  error("nope", level)
end
local function lineAt(level)
  local ok, e = pcall(function()
    g(level)
    return 1
  end)
  return ${lineOf("e")}
end
print(lineAt(2) - lineAt(1))`,
      "4",
    ],
    [
      "debug.info gives the function running at level 1",
      `local function f() return debug.info(1, "f") == f end
print(f())`,
      "true",
    ],
    [
      "debug.info gives the function running at level 2",
      `local function inner() return debug.info(2, "f") end
local function outer()
  local caller = inner()
  return caller == outer
end
print(outer())`,
      "true",
    ],
  ]);
});

describe("the globals table", () => {
  checks([
    ["the globals table equals itself", `print(_G == _G)`, "true"],
    ["the globals table is rawequal to itself", `print(rawequal(_G, _G))`, "true"],
  ]);
});

describe("a call of a missing function", () => {
  const userdata = (setup: string): string => `local ud = newproxy(true)
local mt = getmetatable(ud)
mt.__namecall = function() return "namecall" end
${setup}`;
  checks([
    [
      "a dot call of a field that reads nil does not reach __namecall",
      `${userdata(`mt.__index = function() return nil end`)}
local ok, got = pcall(function() return ud.foo(ud, 1) end)
print((string.gsub(tostring(got), "^[^:]+:%d+: ", "")))`,
      "attempt to call a nil value",
    ],
    [
      "a dot call on a userdata with no __index does not reach __namecall",
      `${userdata("")}
local ok, got = pcall(function() return ud.foo(ud, 1) end)
print((string.gsub(tostring(got), "^[^:]+:%d+: ", "")))`,
      "attempt to index userdata with 'foo'",
    ],
    [
      "a bare call of a nil global raises Luau's error",
      messageOf(inFunction("return missing()")),
      "attempt to call a nil value",
    ],
  ]);
});

describe("the length of a constructor with a nil before its end", () => {
  checks([
    ["a constructor that starts with nil has its full length", `print(#{ nil, 2 })`, "2"],
    ["a constructor with nil in its middle has its full length", `print(#{ 1, nil, 3 })`, "3"],
  ]);
});

describe("a string key and the number it spells", () => {
  checks([
    [
      "a number does not read the string key that spells it",
      `local t = { ["1000"] = true }
print(tostring(t[1000]))`,
      "nil",
    ],
    ["table.maxn counts no string key", `print(table.maxn({ ["1000"] = true }))`, "0"],
  ]);
});

describe("a trapped error's position", () => {
  checks([
    ["a message trapped by pcall starts with its position", placedMessageOf(`error("oops")`), "CHUNK:LINE: oops"],
    [
      "an error the VM raises starts with its position",
      placedMessageOf(`local t = nil return t.x`),
      "CHUNK:LINE: attempt to index nil with 'x'",
    ],
  ]);
});

describe("the length of a string outside ASCII", () => {
  checks([
    ["the length operator counts a string's bytes", `print(#"汉字")`, "6"],
    ["string.len counts a string's bytes", `print(string.len("汉字"))`, "6"],
  ]);
});

describe("a long callback in pcall", () => {
  checks([
    [
      "pcall runs a long callback to its end",
      `local ok, got = pcall(function()
  local _, count = string.gsub(string.rep("a", 50000), "a", function() return "b" end)
  return count
end)
print(got)`,
      "50000",
    ],
  ]);
});

describe("print with several arguments", () => {
  checks([["print joins its arguments with a tab", `print("c", 1)`, "c\t1"]]);
});
