import { beforeAll, describe, expect, test } from "vitest";
import { runConformanceSource, runRecordedSource } from "./conformanceTestHarness";
import { luauOfScript, playedScript } from "./luauSnippets";
import { loadOfficialLuauVm, type LuauVm } from "./officialLuauVm";

let vm: LuauVm;

beforeAll(async () => {
  vm = await loadOfficialLuauVm();
});

type Case = [title: string, source: string, prints: string[]];

const replacing = (name: string, returned = "1"): string =>
  `(function() ${name} = function() return "new" end return ${returned} end)()`;

const snippets: Case[] = [
  [
    "a local holding a function",
    `local f = function(x) return "old" .. x end
print(f(${replacing("f")}))
print(f(1))`,
    ["old1", "new"],
  ],
  [
    "an upvalue holding a function",
    `local f = function(x) return "old" .. x end
local function call() return f(${replacing("f")}) end
print(call())`,
    ["old1"],
  ],
  [
    "a table field",
    `local t = { f = function(x) return "old" .. x end }
print(t.f(${replacing("t.f")}))
print(t.f(1))`,
    ["old1", "new"],
  ],
  [
    "a field of a table the argument replaces",
    `local t = { f = function(x) return "old" .. x end }
print(t.f((function() t = { f = function() return "new" end } return 1 end)()))`,
    ["old1"],
  ],
  [
    "a computed key",
    `local t, k = { a = function(x) return "a" .. x end, b = function(x) return "b" .. x end }, "a"
print(t[k]((function() k = "b" return 1 end)()))`,
    ["a1"],
  ],
  [
    "a builtin",
    `print(type(${replacing("type")}))
print(type(1))`,
    ["number", "new"],
  ],
  [
    "a builtin the script has replaced already",
    `type = function(x) return "first" .. x end
print(type(${replacing("type")}))
print(type(1))`,
    ["first1", "new"],
  ],
  [
    "a builtin in a statement of its own",
    `local seen = "none"
print((pcall(function() assert((function() assert = function() seen = "new" end return true end)()) end)))
print(seen)
assert(true)
print(seen)`,
    ["true", "none", "new"],
  ],
  [
    "a library's member, when the argument replaces the library",
    `print(math.floor((function() math = { floor = function() return "new" end } return 1.5 end)()))
print(math.floor(1.5))`,
    ["1", "new"],
  ],
  [
    "a member of the script's own library",
    `math = { floor = function(x) return "first" .. x end }
print(math.floor(${replacing("math.floor")}))
print(math.floor(1))`,
    ["first1", "new"],
  ],
  [
    "the receiver of a colon call on the script's own library, whose method is found after the arguments",
    `math = { name = "first", floor = function(self, x) return self.name .. x end }
local first = math
print(math:floor((function() math = { name = "second", floor = first.floor } return 1 end)()))
print(first:floor((function() first.floor = function(self) return "method of " .. self.name end return 1 end)()))`,
    ["first1", "method of first"],
  ],
  [
    "a table with a call metamethod",
    `local function callable(name) return setmetatable({}, { __call = function(self, x) return name .. x end }) end
local f = callable("old")
print(f((function() f = callable("new") return 1 end)()))`,
    ["old1"],
  ],
  [
    "each call of a chain and of nested arguments",
    `local f = function(x) return function(y) return "old" .. x .. y end end
local g = function(x) return "g" .. x end
print(f(g((function() f = nil g = nil return 1 end)()))(2))`,
    ["oldg12"],
  ],
  [
    "a call given several values, no values and varargs",
    `local f = function(...) return select("#", ...) end
local function two() f = nil return 1, 2 end
local function none() end
local function pass(...) local g = f return g(...) end
print(f(none()))
print(pass(1, 2, 3))
print(f(0, two()))`,
    ["0", "3", "3"],
  ],
  [
    "a call inside a loop and a recursion",
    `local f
f = function(n) if n == 0 then return "" end return n .. f((function() return n - 1 end)()) end
local held = f
for i = 1, 2 do
  print(f((function() f = function() return "new" end return 2 end)()))
  f = held
end`,
    ["2new", "2new"],
  ],
  [
    "a nil callee, called after its arguments run",
    `local f
print((pcall(function() f((function() print("argument") f = print return "called" end)()) end)))`,
    ["argument", "false"],
  ],
  [
    "a field of nil, read before the arguments run",
    `local t
print((pcall(function() t.f(print("argument")) end)))`,
    ["false"],
  ],
];

const scripts: Case[] = [
  [
    "a store holding a function",
    `store f = function(x) return "old" .. x end
function run()
  print(f(${replacing("f")}))
  print(f(1))
end`,
    ["old1", "new"],
  ],
  [
    "a top-level function",
    `function f(x) return "old" .. x end
function run()
  print(f(${replacing("f")}))
  print(f(1))
end`,
    ["old1", "new"],
  ],
];

describe("a call reads the function it calls before its arguments run", () => {
  test.for(snippets)("%s", ([, source, prints], context) => {
    expect(vm(source)).toMatchObject({ status: "ok", error: null, prints });
    const result = runConformanceSource(source, context);
    expect(result.errorMessages).toEqual([]);
    expect(result.printed).toEqual(prints);
    expect(result.returnedOK).toBe(true);
  });

  test.for(scripts)("%s", ([, script, prints], context) => {
    expect(vm(luauOfScript(script))).toMatchObject({ status: "ok", error: null, prints });
    const result = runRecordedSource(playedScript(script), context, "story");
    expect(result.errorMessages).toEqual([]);
    expect(result.printed).toEqual(prints);
  });
});
