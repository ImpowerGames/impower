import { describe, expect, test } from "vitest";
import { recordedScript, storyBeats } from "../program/programHarness";
import { runConformanceSource } from "./conformanceTestHarness";

const NEW = `function(n) return "new" end`;

const passes = (cases: [string, string][]) =>
  test.for<[string, string]>(cases)("%s", ([_, source], context) => {
    const { errorMessages, returnedOK } = runConformanceSource(source, context);
    expect(errorMessages).toEqual([]);
    expect(returnedOK).toBe(true);
  });

const shows = (cases: [string, string, string[]][]) =>
  test.for<[string, string, string[]]>(cases)("%s", ([_, source, shown], context) => {
    const { beats, errors } = storyBeats(recordedScript(source, context));
    expect(errors).toEqual([]);
    expect(beats.map((beat) => beat.text.trim())).toEqual(shown);
  });

describe("a dot call of a field named like a builtin method", () => {
  passes([
    [
      "calls a function written in the table",
      `local u = { upper = function(s) return "mine" .. s end }\nassert(u.upper("a") == "minea")`,
    ],
    [
      "calls a function defined into the table",
      `local t = {}\nfunction t.upper(s) return "own" .. s end\nassert(t.upper("a") == "owna")`,
    ],
    [
      "passes exactly the arguments written",
      `local t = { insert = function(...) return select("#", ...), ... end }
local count, first, second = t.insert(t, 1)
assert(count == 2 and first == t and second == 1)
assert(t.insert() == 0)`,
    ],
    [
      "does not measure its argument",
      `local t = { len = function(a) return "own" .. a end }\nassert(t.len("x") == "ownx")`,
    ],
    [
      "calls the field of a nested table",
      `local t = { a = { concat = function(...) return select("#", ...) end } }\nassert(t.a.concat(1, 2) == 2)`,
    ],
    [
      "raises an error when the field is missing",
      `local t = {}
local ok, message = pcall(function() return t.upper("a") end)
assert(not ok and string.find(message, "attempt to call a nil value", 1, true))`,
    ],
    [
      "calls the string library on a string",
      `local s = "ab"\nassert(s.upper(s) == "AB" and s.upper("q") == "Q")`,
    ],
    [
      "leaves a colon call on a string as it was",
      `local s = "ab"\nassert(("a"):upper() == "A" and s:upper() == "AB")`,
    ],
  ]);
});

describe("a library constant", () => {
  passes([
    ["is the library's when nothing hides it", `assert(math.pi > 3.14 and -math.pi < -3.14 and _VERSION == "Luau")`],
    ["is read from a local of the library's name", `local math = { pi = 3 }\nassert(math.pi == 3 and -math.pi == -3)`],
    ["is read from a parameter", `local function f(math) return math.pi end\nassert(f({ pi = 3 }) == 3)`],
    [
      "is read from a local a closure captures",
      `local math = { pi = 3 }\nlocal f = function() return math.pi end\nassert(f() == 3)`,
    ],
    [
      "is read from a local only inside its block",
      `local inside
do
  local math = { pi = 3 }
  inside = math.pi
end
assert(inside == 3 and math.pi > 3.14)`,
    ],
    [
      "is read from an assigned global once the assignment has run",
      `local read = function() return math.pi, -math.pi, not math.pi end
local before = read()
math = { pi = 3 }
local pi, negative, negated = read()
assert(before > 3.14 and pi == 3 and negative == -3 and negated == false)
math = { abs = math }
pi, negated = math.pi, not math.pi
assert(pi == nil and negated == true)`,
    ],
    [
      "is the assigned value for a constant with no library",
      `local before = _VERSION\n_VERSION = false\nassert(before == "Luau" and _VERSION == false)`,
    ],
  ]);

  shows([
    [
      "is read from a declared global",
      "store math = { pi = 3 }\nstore half = math.pi\nscene start\n  Got {math.pi} {-math.pi} {half}.\nend\n",
      ["Got 3 -3 3."],
    ],
    [
      "is read from a global stored in the globals table",
      "scene start\n  Got {math.huge}.\n  & _G.math = { huge = 3 }\n  Got {math.huge}.\nend\n",
      ["Got inf.", "Got 3."],
    ],
    [
      "is read from a global stored through another name of the globals table",
      "scene start\n  Got {math.huge}.\n  & local G = _G\n  & G.math = { huge = 3 }\n  Got {math.huge}.\nend\n",
      ["Got inf.", "Got 3."],
    ],
    ["is read from a declared constant", "const math = { pi = 3 }\nscene start\n  Got {math.pi}.\nend\n", ["Got 3."]],
    [
      "is read from a declared constant by constants written above it",
      `const half = math.pi
const opposite = -math.pi
const version = _VERSION
const math = { pi = 3 }
const _VERSION = "mine"
scene start
  Got {half} {opposite} {version}.
end
`,
      ["Got 3 -3 mine."],
    ],
    [
      "is the library's inside the declaration that takes the library's name",
      `const math = { huge = math.huge, pi = 3 }
store utf8 = { charpattern = #utf8.charpattern }
scene start
  Got {math.huge} {math.pi} {utf8.charpattern}.
end
`,
      ["Got inf 3 14."],
    ],
  ]);
});

describe("a call of a library's function when the script takes the library's name", () => {
  passes([
    [
      "calls the assigned library's member once the assignment has run",
      `local call = function()
  return math.floor(1.5), table.concat({ 1, 2 }), string.upper("a"), math.random(1, 1)
end
local floor, joined, upper, random = call()
assert(floor == 1 and joined == "12" and upper == "A" and random == 1)
local own = function(name) return function(...) return name .. select("#", ...) end end
math = { floor = own("floor"), random = own("random") }
table = { concat = own("concat") }
string = { upper = own("upper") }
floor, joined, upper, random = call()
assert(floor == "floor1" and joined == "concat1" and upper == "upper1" and random == "random2")`,
    ],
    [
      "calls nothing when the assigned library has no such member",
      `string = {}
local ok = pcall(function() return string.upper("a") end)
assert(not ok)`,
    ],
    [
      "calls the member of a parameter and of a local",
      `local own = { upper = function(s) return "own" .. s end }
local function f(string) return string.upper("a") end
local function g() local string = own return string.upper("b") end
assert(f(own) == "owna" and g() == "ownb" and string.upper("c") == "C")`,
    ],
  ]);

  shows([
    [
      "calls the member of a library stored in the globals table and leaves a colon call",
      `scene start
  Got {string.upper("a")}.
  & _G.string = { upper = function(s) return "own " .. s end }
  Got {string.upper("a")} {("a"):upper()}.
end
`,
      ["Got A.", "Got own a A."],
    ],
    [
      "calls the member of a declared global",
      `store string = { upper = function(s) return "own " .. s end }
scene start
  Got {string.upper("a")}.
end
`,
      ["Got own a."],
    ],
    [
      "calls nothing through a top-level function of the library's name",
      `function string() return 1 end
function math() return 1 end
function attempt(f) return (pcall(f)) end
scene start
  Got {attempt(function() return string.upper("a") end)} {attempt(function() return math.pi end)}.
end
`,
      ["Got false false."],
    ],
  ]);
});

describe("a call by the name of a builtin the script assigns", () => {
  passes([
    ["calls the new value later in the same function", `type = ${NEW}\nassert(type(1) == "new")`],
    [
      "calls the new value from a closure written above the assignment",
      `local f = function() return type(1) end
local before = f()
type = ${NEW}
assert(before == "number" and f() == "new")`,
    ],
    [
      "passes the arguments the new value takes",
      `local count = function(...) return type(...) end
type = function(...) return select("#", ...), 7 end
local function two() return 1, 2 end
local n, seven = count(two())
assert(n == 2 and seven == 7)`,
    ],
    [
      "calls a builtin that takes a function by its new value",
      `local call = function() return pcall(error) end
local before = call()
pcall = function() return "mine" end
assert(before == false and call() == "mine")`,
    ],
  ]);

  shows([
    [
      "calls the new value from another function",
      `function change()
  type = ${NEW}
end
function other() return type(1) end
scene start
  Got {other()}.
  & change()
  Got {other()}.
end
`,
      ["Got number.", "Got new."],
    ],
    [
      "calls the new value on the next line of a scene",
      `scene start\n  Got {type(1)}.\n  & type = ${NEW}\n  Got {type(1)}.\nend\n`,
      ["Got number.", "Got new."],
    ],
    [
      "calls the new value a scene stores in the globals table",
      `scene start\n  Got {type(1)}.\n  & _G.type = ${NEW}\n  Got {type(1)}.\nend\n`,
      ["Got number.", "Got new."],
    ],
    [
      "calls the new value a scene writes with rawset",
      `scene start\n  Got {type(1)}.\n  & rawset(_G, "type", ${NEW})\n  Got {type(1)}.\nend\n`,
      ["Got number.", "Got new."],
    ],
    [
      "calls the new value a scene stores through another name of the globals table",
      `scene start\n  Got {type(1)}.\n  & local G = _G\n  & G.type = ${NEW}\n  Got {type(1)}.\nend\n`,
      ["Got number.", "Got new."],
    ],
    [
      "calls the new value a scene stores under a computed key",
      `scene start\n  Got {type(1)}.\n  & local k = "type"\n  & _G[k] = ${NEW}\n  Got {type(1)}.\nend\n`,
      ["Got number.", "Got new."],
    ],
    [
      "calls the builtin when a store through another name writes something else",
      `scene start\n  & local G = _G\n  & G.other = ${NEW}\n  Got {type(1)} {math.floor(1.5)} {math.huge}.\nend\n`,
      ["Got number 1 inf."],
    ],
    [
      "calls the builtin again once a scene sets the name to nil",
      `scene start\n  & type = ${NEW}\n  Got {type(1)}.\n  & type = nil\n  Got {type(1)}.\nend\n`,
      ["Got new.", "Got number."],
    ],
  ]);
});

describe("a store in the globals table under a library constant's value", () => {
  const stores = (name: string, top: string, store: string) =>
    `${top}function ${name}() return "old" end\nscene start\n  & ${store}\n  Got {${name}()}.\nend\n`;

  shows([
    [
      "writes the name an assigned `_VERSION` holds",
      stores("f", "", `_VERSION = "f"\n  & _G[_VERSION] = ${NEW}`),
      ["Got new."],
    ],
    [
      "writes the name a declared `_VERSION` holds",
      stores("f", 'store _VERSION = "f"\n', `_G[_VERSION] = ${NEW}`),
      ["Got new."],
    ],
    [
      "writes the name with rawset",
      stores("f", "", `_VERSION = "f"\n  & rawset(_G, _VERSION, ${NEW})`),
      ["Got new."],
    ],
    [
      "writes a builtin's name",
      `scene start\n  & _VERSION = "type"\n  & _G[_VERSION] = ${NEW}\n  Got {type(1)}.\nend\n`,
      ["Got new."],
    ],
    [
      "writes the library's own value when nothing hides it",
      stores("Luau", "", `_G[_VERSION] = ${NEW}`),
      ["Got new."],
    ],
  ]);
});

describe("a builtin's name set to nil", () => {
  const f = "local f = function() return type(1) end\n";

  passes([
    ["is the builtin later in the same function", `type = nil\nassert(type(1) == "number")`],
    ["is the builtin after a store in the globals table", `_G.type = nil\nassert(type(1) == "number")`],
    [
      "is the builtin after a function held the name",
      `type = ${NEW}\nassert(type(1) == "new")\ntype = nil\nassert(type(1) == "number")`,
    ],
    [
      "is the builtin in a closure written above",
      `${f}type = ${NEW}\nlocal before = f()\ntype = nil\nassert(before == "new" and f() == "number")`,
    ],
    ["is the builtin in a closure after a store in the globals table", `${f}_G.type = nil\nassert(f() == "number")`],
    ["is the builtin after rawset", `${f}rawset(_G, "type", nil)\nassert(f() == "number")`],
    [
      "is the builtin after a store through another name of the globals table",
      `${f}local G = _G\nG.type = nil\nassert(f() == "number")`,
    ],
    ["is not the builtin when the value is false", `${f}type = false\nassert(pcall(f) == false)`],
    [
      "takes and gives as many values as the builtin does",
      `local two = function() return 5, 6 end
local count = function() return select("#", two()) end
local try = function() return pcall(two) end
select = nil
pcall = nil
local ok, first, second = try()
assert(count() == 2 and ok == true and first == 5 and second == 6)`,
    ],
    [
      "is the builtin in a call whose result is dropped",
      `local t = {}\nlocal set = function() rawset(t, "x", 1) end\nrawset = nil\nset()\nassert(t.x == 1)`,
    ],
    [
      "gives a library its constants and functions back",
      `local read = function() return math.pi, math.floor(1.5) end
math = { pi = 3, floor = function() return 9 end }
local pi, floor = read()
assert(pi == 3 and floor == 9)
math = nil
pi, floor = read()
assert(pi > 3.14 and floor == 1 and math.pi > 3.14 and math.floor(1.5) == 1)`,
    ],
  ]);
});
