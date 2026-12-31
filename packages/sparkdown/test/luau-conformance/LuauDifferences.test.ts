import { beforeAll, describe, expect, test } from "vitest";
import { runConformanceSource, runRecordedSource } from "./conformanceTestHarness";
import { inFunction, luauOfScript, messageOf, playedScript } from "./luauSnippets";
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

const scriptChecks = (differences: Difference[]) => {
  test.for(differences)("%s", ([, script, luauPrints], context) => {
    const luau = vm(luauOfScript(script));
    expect(luau).toMatchObject({ status: "ok", error: null });
    expect(luau.prints).toEqual([luauPrints]);
    const layer = luauOfScript(script).startsWith(script) ? "luau" : "story";
    const result = runRecordedSource(playedScript(script), context, layer);
    expect(result.errorMessages).toEqual([]);
    expect(result.printed).toHaveLength(1);
  });
};

const placedMessageOf = (body: string): string => `local ok, e = pcall(function() ${body} end)
print((string.gsub(tostring(e), "^[^:]+:%d+: ", "CHUNK:LINE: ")))`;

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

  test("the count namespace read as a value is a table", (context) => {
    const result = runConformanceSource(`print(type(count))`, context, "story");
    expect(result.errorMessages).toEqual([]);
    expect(result.returnedOK).toBe(true);
  });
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

  test("concat called on a table joins its strings", (context) => {
    const result = runConformanceSource(`local t = { "a", "b" }
print(t:concat())`, context, "story");
    expect(result.errorMessages).toEqual([]);
    expect(result.returnedOK).toBe(true);
  });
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

describe("table.sort with a function", () => {
  checks([
    [
      "table.sort compares the pairs Luau compares in Luau's order",
      `local pairs_seen = {}
table.sort({ 3, 1, 2, 5, 4 }, function(a, b)
  pairs_seen[#pairs_seen + 1] = a .. b
  return a < b
end)
print(table.concat(pairs_seen, " "))`,
      "43 23 13 53 35 31 45 12",
    ],
    [
      "table.sort refuses a function that puts every value before every other",
      `local _, e = pcall(table.sort, { 1, 2, 3, 4, 5, 6, 7, 8 }, function() return true end)
print(e)`,
      "invalid order function for sorting",
    ],
    [
      "table.sort refuses a function that gives the list a new key",
      `local list = { 3, 1, 2 }
local _, e = pcall(table.sort, list, function(a, b)
  list[#list + 1] = 0
  return a < b
end)
print(e)`,
      "table modified during sorting",
    ],
  ]);
});

describe("table.find with values that share an __eq", () => {
  checks([
    [
      "table.find asks the __eq of a table about the table itself",
      `local shared = { __eq = function() return false end }
local held = setmetatable({}, shared)
print(table.find({ held }, held))`,
      "nil",
    ],
  ]);
});

describe("an error a library function's own operation raises", () => {
  checks([
    [
      "a write of a library function to a frozen table names no line",
      `local _, e = pcall(function() table.insert(table.freeze({}), 1) end)
print(e)`,
      "attempt to modify a readonly table",
    ],
    [
      "a comparison of table.sort that Luau does not make names no line",
      `local _, e = pcall(function() table.sort({ 1, "a" }) end)
print(e)`,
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

const raising = (rows: [call: string, message: string][]): Difference[] =>
  rows.map(([call, message]) => [`${call} raises Luau's error`, messageOf(inFunction(`return ${call}`)), message]);

describe("a library function given a wrong or missing argument", () => {
  checks(
    raising([
      [`utf8.char("x")`, "invalid argument #1 to 'char' (number expected, got string)"],
      [`utf8.offset("x", "y")`, "invalid argument #2 to 'offset' (number expected, got string)"],
      [`string.pack("i")`, "invalid argument #2 to 'pack' (number expected, got nil)"],
      [`string.pack("i", "x")`, "invalid argument #2 to 'pack' (number expected, got string)"],
      [`math.random("x")`, "invalid argument #1 to 'random' (number expected, got string)"],
      ["xpcall()", "missing argument #2 to 'xpcall' (function expected)"],
      ["setfenv()", "missing argument #2 to 'setfenv' (table expected)"],
      ["bit32.lrotate()", "missing argument #2 to 'lrotate' (number expected)"],
      ["bit32.rrotate()", "missing argument #2 to 'rrotate' (number expected)"],
      ["table.move()", "missing argument #1 to 'move' (table expected)"],
      ["debug.info()", "invalid argument #1 to 'info' (function or level expected)"],
      ["table.insert({})", "wrong number of arguments to 'insert'"],
    ]),
  );
});

describe("a string method given a wrong or missing argument", () => {
  checks(
    raising([
      [`("x"):rep()`, "missing argument #2 to 'rep' (number expected)"],
      [`("x"):sub()`, "missing argument #2 to 'sub' (number expected)"],
      [`("x"):sub("x")`, "invalid argument #2 to 'sub' (number expected, got string)"],
      [`("x"):sub(1, "x")`, "invalid argument #3 to 'sub' (number expected, got string)"],
      [`("x"):find()`, "missing argument #2 to 'find' (string expected)"],
      [`("x"):find(nil)`, "invalid argument #2 to 'find' (string expected, got nil)"],
      [`("x"):match()`, "missing argument #2 to 'match' (string expected)"],
      [`("x"):match(nil)`, "invalid argument #2 to 'match' (string expected, got nil)"],
      [`("x"):gsub()`, "missing argument #2 to 'gsub' (string expected)"],
      [`("x"):gsub("a")`, "missing argument #3 to 'gsub' (string/function/table expected)"],
      [`("x"):gsub(nil, "a")`, "invalid argument #2 to 'gsub' (string expected, got nil)"],
    ]),
  );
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
      "error at level 2 names the place of the call that reached it",
      `local function g() error("nope", 2) end
local _, blamed = pcall(function() g() end) local _, raised = pcall(function() error("nope") end)
print(blamed == raised)`,
      "true",
    ],
    [
      "error at level 2 in a function that pcall calls raises the bare message",
      `local _, e = pcall(function() error("nope", 2) end)
print(e)`,
      "nope",
    ],
    [
      "error at level 2 counts through a metamethod",
      `local t = setmetatable({}, { __index = function() error("nope", 2) end })
local _, blamed = pcall(function() return t.x end) local _, raised = pcall(function() error("nope") end)
print(blamed == raised)`,
      "true",
    ],
    [
      "error at level 0 raises a number as a number",
      `local _, bare = pcall(error, 5, 0) local _, placed = pcall(error, 5)
print(type(bare) .. " " .. type(placed))`,
      "number string",
    ],
    [
      "a level counts from the handler of xpcall through the calls that raised the error",
      `local function inner() error("nope") end local _, raised = pcall(inner)
local function handler() return (select(2, pcall(function() error("nope", 5) end))) end
local _, blamed = xpcall(function() inner() end, handler)
print(blamed == raised)`,
      "true",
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
    ["the globals table gives a library function", `print(type(_G.pcall))`, "function"],
    [
      "the globals table holds itself under its own name",
      `local held = rawget(_G, "_G")
print(held ~= nil and rawequal(held, _G))`,
      "true",
    ],
    [
      "the globals table gives a library and holds none of it",
      `print(type(rawget(_G, "math")) .. " " .. type(_G.math))`,
      "nil table",
    ],
    [
      "the globals table begins with a read-only metatable that leads to the library",
      `local ok, got = pcall(function()
  local metatable = getmetatable(_G)
  local index = metatable.__index
  return index.pcall == pcall and not pcall(rawset, index, "pcall", 1) and not pcall(rawset, metatable, "x", 1)
end)
print(got == true)`,
      "true",
    ],
    [
      "a read of a global that holds nothing asks the metatable of the globals table",
      `local _, got = pcall(function()
  setmetatable(_G, { __index = function(_, k) return "from index " .. k end })
  return nowhere
end)
print(tostring(got))`,
      "from index nowhere",
    ],
    [
      "a write of a new global goes to the __newindex of the globals table",
      `local store = {}
setmetatable(_G, { __newindex = function(_, k, v) store[k] = v end })
fresh = 99
print(tostring(rawget(_G, "fresh")) .. " " .. tostring(store.fresh))`,
      "nil 99",
    ],
    [
      "a frozen globals table refuses a write of a global",
      `local frozen = pcall(function() table.freeze(_G) end)
local written = pcall(function() late = 1 end)
print(tostring(frozen) .. " " .. tostring(written))`,
      "true false",
    ],
    [
      "pairs visits each global of the script once",
      `one, two, three = 1, 10, 100
local step, globals, first = pairs(_G)
local function visited(name, value)
  return name == nil and 0 or ((name == "one" or name == "two" or name == "three") and value or 0) + visited(step(globals, name))
end
print(visited(step(globals, first)))`,
      "111",
    ],
    [
      "next visits each global of the script once while the walk clears them",
      `one, two, three = 1, 10, 100
local function cleared(name, value)
  return name == nil and 0 or ((name == "one" or name == "two" or name == "three") and rawset(_G, name, nil) and value or 0) + cleared(next(_G, name))
end
print(cleared(next(_G)) .. " " .. tostring(one) .. tostring(two) .. tostring(three))`,
      "111 nilnilnil",
    ],
  ]);
});

describe("the globals table given to a function of the table library", () => {
  checks([
    [
      "a clone of the globals table holds each global",
      `held = 5
print(rawget(table.clone(_G), "held"))`,
      "5",
    ],
    [
      "clearing the globals table clears each global",
      `local globals = _G
held = 5
table.clear(globals)
print(held)`,
      "nil",
    ],
  ]);
});

describe("a library name after a store through the globals table", () => {
  checks([
    [
      "a library function read by its name stays the library's after a store in the globals table",
      `_G.select = 5
print(type(select))`,
      "function",
    ],
    [
      "a library function read by its name stays the library's after its global is cleared",
      `local G = _G
G.pcall = nil
local f = pcall
print(type(f))`,
      "function",
    ],
    [
      "a library member read by its name is not the global of the dotted name",
      `_G["math.floor"] = 5
print(type(math.floor))`,
      "function",
    ],
    [
      "a library member read by its name stays the library's after a store of its library's global",
      `_G.math = { floor = "own" }
print(type(math.floor))`,
      "function",
    ],
    [
      "a library member called by its name stays the library's after a store of its library's global",
      `_G.math = { floor = function() return "own" end }
print(tostring(math.floor(2.5)))`,
      "2",
    ],
    [
      "a library function is called through the globals table once the script holds its environment",
      `getfenv().type = function() return "own" end
print(type(1))`,
      "own",
    ],
    [
      "a library read as a value stays the library's after a store of its global",
      `_G.math = { floor = "own" }
local m = math
print(type(m) .. " " .. type((m or {}).floor))`,
      "table function",
    ],
    [
      "an index of a library constant names the constant's type",
      messageOf(inFunction("return math.pi.x")),
      "attempt to index number with 'x'",
    ],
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

describe("a read or a method call of a userdata", () => {
  const both = `local both = newproxy(true)
getmetatable(both).__index = function() return function() return "from index" end end
getmetatable(both).__namecall = function() return "from namecall" end`;
  checks([
    [
      "a read of a userdata with no __index raises an error whatever its __namecall",
      `local named = newproxy(true)
getmetatable(named).__namecall = function() return "from namecall" end
${trapped(inFunction("return named.foo"))}`,
      "false",
    ],
    [
      "a read of a userdata with an empty metatable raises an error",
      `local bare = newproxy(true)
${trapped(inFunction("return bare.foo"))}`,
      "false",
    ],
    [
      "a method call of a userdata asks its __namecall before its __index",
      `${both}
print(both:foo(1))`,
      "from namecall",
    ],
    [
      "a method call of a userdata by a built-in method's name asks its __namecall",
      `${both}
local _, got = pcall(function() return both:gsub(1) end)
print(got)`,
      "from namecall",
    ],
    [
      "a method call of a userdata with no __index names the index",
      `local bare = newproxy(true)
${messageOf(inFunction("return bare:foo()"))}`,
      "attempt to index userdata with 'foo'",
    ],
    [
      "a method call of a userdata whose __index gives nil names the missing built-in method",
      `local empty = newproxy(true)
getmetatable(empty).__index = function() return nil end
${messageOf(inFunction("return empty:gsub()"))}`,
      "attempt to call missing method 'gsub' of userdata",
    ],
  ]);
});

describe("a call of a store that holds no function", () => {
  scriptChecks(
    [
      ["table", "{ a = 1 }"],
      ["number", "3"],
      ["string", `"Ann"`],
    ].map(([type, value]) => [
      `a bare call of a store that holds a ${type} raises Luau's error`,
      `store held = ${value}
function run()
  ${messageOf(inFunction("return held()"))}
end`,
      `attempt to call a ${type} value`,
    ]),
  );
});

describe("a named function compared with another value", () => {
  const compared = (left: string, operator: string, right: string): string => `function named() return 1 end
function run()
  local closure = function() return 1 end
  local plain = {}
  local ok, got = pcall(function() return ${left} ${operator} ${right} end)
  print(tostring(got))
end`;
  scriptChecks([
    ["a named function does not equal a closure", compared("named", "==", "closure"), "false"],
    ["a closure does not equal a named function", compared("closure", "==", "named"), "false"],
    ["a named function differs from a closure", compared("named", "~=", "closure"), "true"],
    ["a named function does not equal a builtin", compared("named", "==", "math.abs"), "false"],
    ["a builtin does not equal a named function", compared("math.abs", "==", "named"), "false"],
    ["a named function differs from a builtin", compared("named", "~=", "math.abs"), "true"],
    ["a named function does not equal a plain table", compared("named", "==", "plain"), "false"],
    ["a named function differs from a plain table", compared("named", "~=", "plain"), "true"],
  ]);
});

describe("the length of a constructor with a nil before its end", () => {
  checks([
    ["a constructor that starts with nil has its full length", `print(#{ nil, 2 })`, "2"],
    ["a constructor with nil in its middle has its full length", `print(#{ 1, nil, 3 })`, "3"],
  ]);
});

describe("a constructor whose last call gives nil for a key an earlier entry has", () => {
  const passes = "local function pass(...) return ... end";
  checks([
    [
      "a nil from a constructor's last call clears the entry an earlier key made",
      `${passes}
local t = { [3] = "keep", "a", "b", pass(nil) }
print(t[1] .. t[2] .. tostring(t[3]) .. " " .. #t)`,
      "abnil 2",
    ],
    [
      "a nil after a value from a constructor's last call clears the entry an earlier key made",
      `${passes}
local t = { [4] = "keep", "a", "b", pass("c", nil) }
print(t[1] .. t[2] .. t[3] .. tostring(t[4]) .. " " .. #t)`,
      "abcnil 3",
    ],
  ]);
});

describe("a loop that calls next, whose body gives each entry a new key", () => {
  checks([
    [
      "a loop that calls next comes to each entry it began with once",
      `local t = { a = 1, b = 2, c = 3, d = 4 }
local visits, sum = 0, 0
for k, v in next, t do
  t[k] = nil
  t[k .. "x"] = v
  visits = visits + 1
  sum = sum + v
end
print(visits .. " " .. sum)`,
      "4 10",
    ],
  ]);
});

describe("a random number from 0 to 1", () => {
  checks([
    [
      "math.random with no arguments gives numbers on both sides of a half",
      `math.randomseed(7)
local within, high = true, false
for _ = 1, 100 do
  local drawn = math.random()
  within = within and drawn >= 0 and drawn < 1
  high = high or drawn >= 0.5
end
print(within and high)`,
      "true",
    ],
  ]);
});

describe("a random seed that is no whole number", () => {
  checks([
    [
      "math.random gives whole numbers after a seed with a fraction",
      `math.randomseed(1.5)
local whole = true
for _ = 1, 20 do
  local drawn = math.random(1, 1000)
  whole = whole and drawn == math.floor(drawn)
end
print(whole)`,
      "true",
    ],
    [
      "math.random goes on drawing within its range after an infinite seed",
      `math.randomseed(math.huge)
local first, varies, within = math.random(1, 1000), false, true
for _ = 1, 50 do
  local drawn = math.random(1, 1000)
  varies = varies or drawn ~= first
  within = within and drawn >= 1 and drawn <= 1000
end
print(varies and within)`,
      "true",
    ],
  ]);
});

describe("a large negative random seed", () => {
  checks([
    [
      "math.random goes on drawing after a seed that is the negative of its range",
      `math.randomseed(-2147483646)
local first, varies = math.random(1, 1000), false
for _ = 1, 50 do
  local drawn = math.random(1, 1000)
  varies = varies or drawn ~= first
end
print(varies)`,
      "true",
    ],
  ]);
});

describe("a very small number", () => {
  checks([["tostring writes the exponent of a very small number with two digits", `print(tostring(1e-7))`, "1e-07"]]);

  test("a line of text writes a very small number as tostring does", (context) => {
    expect(vm("return tostring(1e-7)").returned).toBe("1e-07");
    const script = `scene start
  Got {1e-7} and {tostring(1e-7)}.
end
`;
    const result = runRecordedSource(script, context, "story");
    expect(result.errorMessages).toEqual([]);
    expect(result.output).toMatch(/^Got ([^ ]+) and \1[.]$/m);
  });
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
