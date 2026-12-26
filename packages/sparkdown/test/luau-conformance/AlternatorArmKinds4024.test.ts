import { beforeAll, describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, runToEnd, type RecordingContext } from "../runtime/runtimeRecordingHarness";
import { quiet, textOf } from "./flowBodies";
import { loadOfficialLuauVm, type LuauVm } from "./officialLuauVm";

type Kind = [name: string, body: string, value: string];

const STATEMENTS: Kind[] = [
  ["local", "local a = 1", "a"],
  ["two locals", "local a, b = 1, 2", "a + b"],
  ["annotated local", "local a: number = 1", "a"],
  ["assignment", "local a = 1 a = 5", "a"],
  ["assignment of a sum", "local a = 1 a = 5 + 2", "a"],
  ["assignment of a call", "local a = 1 a = math.abs(-4)", "a"],
  ["assignment of a function", "local a = nil a = function() return 5 end", "a()"],
  ["assignment of a cast", "local a = 1 a = 2 :: number", "a"],
  ["assignment, then another", "local a = 1 a = 5 a = a + 1", "a"],
  ["assignment, then a comment", "local a = 1 a = 2 --[[ c ]]", "a"],
  ["compound assignment", "local a = 1 a += 5", "a"],
  ["two assignments at once", "local a, b = 1, 2 a, b = b, a", "a - b"],
  ["field assignment", "local t = {} t.x = 4", "t.x"],
  ["index assignment", 'local t = {} t["x"] = 4', "t.x"],
  ["call", "local t = {} table.insert(t, 4)", "t[1]"],
  ["method call", "local t = { n = 1, add = function(self, by) self.n = self.n + by end } t:add(3)", "t.n"],
  ["call with a bare string", 'local s = "" local function put(x) s = s .. x end put "q"', "s"],
  ["call with a bare table", "local s = 0 local function put(x) s = x.v end put { v = 6 }", "s"],
  ["do block", "local a = 1 do local a = 2 end", "a"],
  ["do block that assigns", "local a = 1 do a = 2 end", "a"],
  ["if", "local a = 1 if a == 1 then a = 7 end", "a"],
  ["if with else", "local a = 1 if a == 2 then a = 7 else a = 8 end", "a"],
  ["if with elseif", "local a = 1 if a == 2 then a = 7 elseif a == 1 then a = 9 end", "a"],
  ["while", "local a = 1 while a < 4 do a = a + 1 end", "a"],
  ["while with break", "local a = 1 while true do a = a + 1 if a == 3 then break end end", "a"],
  ["while with continue", "local a, b = 0, 0 while a < 4 do a = a + 1 if a == 2 then continue end b = b + a end", "b"],
  ["for", "local a = 0 for i = 6, 1, -2 do a = a + i end", "a"],
  ["for in", "local a = 0 for _, v in ipairs({ 1, 2, 3 }) do a = a + v end", "a"],
  ["for in a table", "local a = 0 for k, v in { 4, 5 } do a = a + k * v end", "a"],
  ["repeat", "local a = 0 repeat a = a + 1 until a == 2", "a + 1"],
  ["repeat whose condition reads its local", "local a = 0 repeat local b = a a = a + 1 until b == 2", "a"],
  ["repeat with break", "local a = 0 repeat a = a + 1 if a == 2 then break end until false", "a"],
  ["repeat in a loop", "local a = 0 for i = 1, 2 do repeat a = a + 1 until a >= i * 2 end", "a"],
  ["repeat that hides a library", "local a = 0 repeat local math = { pi = 7 } a = a + 1 until a == 2", "math.floor(2.5)"],
  [
    "repeat that hides a library, before a closure",
    "local a = 0 repeat local math = { pi = 7 } a = a + 1 until a == 2",
    "tostring((function() return math.floor(2.5) end)())",
  ],
  ["local function", "local function g() return 3 end", "g()"],
  ["recursive local function", "local function g(x) if x == 0 then return 0 end return 2 + g(x - 1) end", "g(3)"],
  ["local function with an attribute", "@native local function g() return 3 end", "g()"],
  ["local function with an attribute list", "@[native] local function g() return 3 end", "g()"],
  [
    "library name, called by a closure before its own local",
    'local math = { abs = function() return "own" end }',
    "tostring((function() local r = math.abs(-3) local math = {} return r end)())",
  ],
  [
    "library name, read by a closure before its own local",
    "local math = { pi = 7 }",
    "tostring((function() local r = math.pi local math = {} return r end)())",
  ],
  [
    "builtin name, called by a closure before its own local",
    'local type = function() return "own" end',
    "tostring((function() local r = type(1) local type = 2 return r end)())",
  ],
];

const DECLARATIONS: Kind[] = [
  ["const", "const a = 1", "a"],
  ["type", "type T = number local a: T = 1", "a"],
  ["function", "function g() return 3 end", "g()"],
  ["function with an attribute", "@native function g() return 3 end", "g()"],
  ["function with an attribute list", "@[native] function g() return 3 end", "g()"],
  ["function with both", "@native @[checked] function g() return 3 end", "g()"],
  ["function of a table", "local t = {} @[native] function t.g() return 3 end", "t.g()"],
  ["method of a table", "local t = { n = 3 } function t:g() return self.n end", "t:g()"],
];

const VALUES = [
  "12",
  "1.5",
  "1e3",
  "0x1F",
  "0b101",
  '"x"',
  "'x'",
  "[[x]]",
  "`x{1 + 1}`",
  "true",
  "-3",
  "#{ 1, 2 }",
  "1 + 2 * 3",
  "2 ^ 3 ^ 2",
  "7 // 2",
  "7 % 4",
  "1 < 2",
  "1 ~= 2",
  '"a" .. "b" .. 1',
  "false and 1 or 2",
  "(1 + 2) * 3",
  "({ 4, 5 })[2]",
  "({ a = 6 }).a",
  "math.huge",
  "math.abs(-3)",
  '("x"):upper()',
  "tostring(12):rep(2)",
  'type "x"',
  "type {}",
  "type [[x]]",
  "(if 1 == 2 then 3 else 4)",
  "(function() return 8 end)()",
  "(function(a, b) return a - b end)(5, 2)",
  "(function() return function() return 9 end end)()()",
];

const BEFORE_VALUES = ["", "local n = 2", "local n = 0 n = 2", "local n = 0 repeat n = n + 1 until n == 2"];

const VALUE_KINDS = BEFORE_VALUES.flatMap((body) =>
  VALUES.filter((value) => body === "" || !/^[-(]/.test(value)).map((value): Kind => [`${body} ## ${value}`, body, value]),
);

const INLINE = [...STATEMENTS, ...VALUE_KINDS];
const FUNCTION_KINDS = [...INLINE, ...DECLARATIONS];
const BATCH = 32;

type Place = readonly [name: string, kinds: Kind[], functionLines: (kind: Kind) => string[], sceneLines: (kind: Kind, i: number) => string[]];

const inFunction = (name: string, body: (kind: Kind) => string[]): Place => [name, FUNCTION_KINDS, body, () => []];
const inScene = (name: string, statement: (body: string, value: string) => string): Place => [
  name,
  INLINE,
  () => [],
  ([, body, value], i) => [`& local v${i} = nil`, statement(body, value).replaceAll("$v", `v${i}`), `V${i} {tostring(v${i})}.`],
];

const PLACES: Place[] = [
  inFunction("a function's body", ([, body, value]) => [body, `return ${value}`]),
  inFunction("an arm a function returns", ([, body, value]) => [`return cycle | ${body} ${value} | 0 end`]),
  inFunction("an arm written over several lines", ([, body, value]) => ["return cycle |", `  ${body}`, `  ${value}`, "end"]),
  inScene("an arm of `& local`", (body, value) => `& local $v = cycle | ${body} ${value} end`),
  inScene("an arm of `& local`, before another arm", (body, value) => `& local $v = cycle | ${body} ${value} | 0 end`),
  inScene("an arm of `& local`, in parentheses", (body, value) => `& local $v = (cycle | ${body} ${value} end)`),
  ["an arm in braces", INLINE, () => [], ([, body, value], i) => [`V${i} {cycle | ${body} ${value} | 0 end}.`]],
  ["an arm of an arm in braces", INLINE, () => [], ([, body, value], i) => [`V${i} {cycle | cycle | ${body} ${value} | 0 end | 0 end}.`]],
];

const answersOf = ([, , functionLines, sceneLines]: Place, kinds: Kind[], context: RecordingContext) => {
  const functions = kinds.map(functionLines);
  const { errorMessages, output } = quiet(() => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(
      textOf([
        ...functions.flatMap((lines, i) => (lines.length === 0 ? [] : [`function f${i}()`, ...lines.map((line) => `  ${line}`), "end"])),
        "scene start",
        ...kinds.flatMap((kind, i) => (functions[i]!.length > 0 ? [`V${i} {tostring(f${i}())}.`] : sceneLines(kind, i))).map((line) => `  ${line}`),
        "end",
      ]),
      context,
    );
    return { errorMessages, output: runToEnd(story) };
  });
  expect(errorMessages).toEqual([]);
  const shown = new Map([...output.matchAll(/^V(\d+)\s+(.*)\.$/gm)].map(([, i, answer]) => [Number(i), answer]));
  return kinds.map(([name], i) => `${name} => ${shown.get(i)}`);
};

describe("a statement or value of each kind gives Luau's answer in an alternator's arm (I-4024)", () => {
  let luau: LuauVm;
  beforeAll(async () => {
    luau = await loadOfficialLuauVm();
  }, 60_000);

  const batches = PLACES.flatMap((place) => {
    const [name, kinds] = place;
    return Array.from({ length: Math.ceil(kinds.length / BATCH) }, (_, i) => {
      const batch = kinds.slice(i * BATCH, (i + 1) * BATCH);
      return [`${name}, kinds ${i * BATCH + 1} to ${i * BATCH + batch.length}`, place, batch] as const;
    });
  });

  test.for(batches)("in %s", { timeout: 60_000 }, ([, place, kinds], context) => {
    const expected = kinds.map(([name, body, value]) => {
      const { prints, error } = luau(`local function f() ${body} return ${value} end print(tostring(f()))`);
      return `${name} => ${error ?? prints[0]}`;
    });
    expect(answersOf(place, kinds, context)).toEqual(expected);
  });
});
