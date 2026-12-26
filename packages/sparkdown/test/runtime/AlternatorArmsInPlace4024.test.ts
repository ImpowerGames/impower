import { describe, expect, test } from "vitest";
import { play, playPicking } from "../luau-conformance/flowBodies";

const indented = (lines: readonly string[], by = 2) => lines.map((line) => " ".repeat(by) + line);
const scene = (body: readonly string[], top: readonly string[] = []) => [...top, "scene start", ...indented(body), "end"];
const inFunction = (...body: string[]) => ["function f()", ...indented(body), "end", ...scene(["Value {f()}."])];
const plays = (...texts: string[]) => ({ texts, errors: [] });

describe("an arm's statements are read as Luau reads them (I-4024)", () => {
  test.for([
    ["a value after a `repeat`'s condition on its line", ["return cycle | local n = 0 repeat n = n + 1 until n == 2 n + 1 end"], "3"],
    ["a call after a `repeat`'s condition on its line", ["return cycle | local n = 0 repeat n = n + 1 until n == 2 tostring(n) end"], "2"],
    ["a statement after a `repeat`'s condition on its line", ["return cycle | local n = 0 repeat n = n + 1 until n == 2 local m = n + 5 m end"], "7"],
    ["a `repeat` whose condition ends its arm", ["return match 2 | 1 => local n = 0 repeat n = n + 1 until n == 2 | 2 => 3 end"], "3"],
    ["a condition on a line of its own that ends its arm", ["return match 2 | 1 =>", "  local n = 0", "  repeat", "    n = n + 1", "  until n == 2 | 2 => 3 end"], "3"],
    ["a value after the condition, before the next arm", ["return match 1 | 1 => local n = 0 repeat n = n + 1 until n == 2 n + 1 | 2 => 5 end"], "3"],
    ["a union in the condition, before the next arm", ["return match 2 | 1 => local n = 0 repeat n = n + 1 until (n :: number | nil) == 2 | 2 => 3 end"], "3"],
    ["a `|` in a string and in a comment of the condition, before the next arm", ['return match 2 | 1 => local n = 0 repeat n = n + 1 until n .. "|" --[[ a | b ]] == "2|" | 2 => 3 end'], "3"],
    ["an alternator in the condition, before the next arm", ["return match 2 | 1 => local n = 0 repeat n = n + 1 until n >= cycle | 2 | 3 end | 2 => 3 end"], "3"],
    ["a condition that reads the loop's own local", ["return cycle | local n = 0 repeat local z = n n = n + 1 until z == 2 n end"], "3"],
    ["a function under one attribute", ["return cycle | @native function g() return 3 end type(g) end"], "function"],
    ["a function under two attributes", ["return cycle | @native @checked function g() return 3 end type(g) end"], "function"],
    ["a function under attributes on lines of their own", ["return cycle |", "  @native", "  @checked", "  function g() return 3 end", "  g()", "end"], "3"],
    ["a local function under an attribute", ["return cycle | @native local function g() return 3 end g() end"], "3"],
    ["a stored function under an attribute", ["return cycle | @native store function g() return 3 end g() end"], "3"],
    ["a function of a table outside the arm", ["local t = {}", "return cycle | function t.g() return 3 end t.g() end"], "3"],
    ["a method of a table outside the arm", ["local t = { n = 3 }", "return cycle | function t:g() return self.n end t:g() end"], "3"],
    ["a function of a table under an attribute", ["local t = {}", "return cycle | @native function t.g() return 3 end t.g() end"], "3"],
    ["a function value under two attributes", ["local g = cycle | @native @checked function() return 3 end end", "return g()"], "3"],
  ] as const)("%s", ([, body, value], context) => {
    expect(play(inFunction(...body), context)).toEqual(plays(`Value ${value}.`));
  });
});

describe("a story line's block with its condition on the line (I-4024)", () => {
  test.for([
    ["a `repeat` on one line, above a line with a `|`", ["repeat x = true until x", "Shown | too."], ["Shown | too."]],
    ["a `repeat` with a `|` in its text", ["repeat", "  Shown | too.", "until x"], ["Shown | too."]],
    ["a `while` on one line, above a line with a `|`", ["while x do x = false end", "Shown | too."], ["Shown | too."]],
    ["a `while` with a `|` in its text", ["while x do", "  Shown | too.", "  & x = false", "end"], ["Shown | too."]],
    ["an `if` on one line, above a line with a `|`", ["if x then end", "Shown | too."], ["Shown | too."]],
    ["an `if` with a `|` in its text", ["if x then", "  Shown | too.", "end"], ["Shown | too."]],
    ["a `match` on one line, above a line with a `|`", ["match x | true => Shown. | false => No. end", "Then | this."], ["Shown.", "Then | this."]],
    ["a `match` with a `|` in its text", ["match x", "  | true => Shown | too.", "  | false => No.", "end"], ["Shown | too."]],
  ] as const)("%s", ([, block, texts], context) => {
    expect(play(scene([...block, "After."], ["store x = true"]), context)).toEqual(plays(...texts, "After."));
  });
});

describe("a call after an assignment's value runs, in an arm as on a story line (I-4024)", () => {
  const top = ["store s = 0", "store a = 1", "function f(x)", "  s = s + x", "end"];
  test.for([
    ["a story line", ["a = 5 f(a)"]],
    ["a story line, after a `;`", ["a = 5; f(a)"]],
    ["an `&` line", ["& a = 5 f(a)"]],
    ["an option", ["cycle", "  | a = 5 f(a)", "  | Two.", "end"]],
    ["an option, after a `;`", ["cycle", "  | a = 5; f(a)", "  | Two.", "end"]],
    ["an arm of an `&` line", ["& cycle | a = 5 f(a) | a = 2 end"]],
    ["an arm of a local's value", ["& local v = cycle | a = 5 f(a) | 2 end"]],
    ["an arm of an assignment's value, before a call of the line", ["local v = 0", "v = cycle | a = 5 f(a) | 2 end; f(0)"]],
  ] as const)("on %s", ([, lines], context) => {
    expect(play(scene([...lines, "Now {a} {s}."], top), context)).toEqual(plays("Now 5 5."));
  });

  test("in an arm in braces", (context) => {
    expect(play(scene(["Shown {cycle | a = 5 f(a) | 2 end}.", "Now {a} {s}."], top), context)).toEqual(plays("Shown .", "Now 5 5."));
  });
});

const PLACES: [name: string, place: (line: string) => string[], lead: string[]][] = [
  ["a scene's own line", (line) => [line], []],
  ["a dialogue block", (line) => ["HERO:", `  ${line}`], []],
  ["an `if`", (line) => ["if true then", `  ${line}`, "end"], []],
  ["a choice", (line) => ["choose", "  + One", `    ${line}`, "  + Two", "end"], ["One"]],
  ["a story alternator's arm", (line) => ["cycle", "| Lead.", `  ${line}`, "| Second.", "end"], ["Lead."]],
];

const OWN = 'function() return "own" end';
const READS: [name: string, top: string[], arm: string, shown: string][] = [
  ["a closure, not the store of the name", ["store a = 5"], "local a = 1 (function() return a end)()", "1"],
  ["a closure in a closure", ["store a = 5"], "local a = 1 (function() return (function() return a end)() end)()", "1"],
  ["a closure that assigns it", ["store a = 5"], "local a = 1 local b = (function() a = a + 1 return a end)() a + b", "4"],
  ["a closure that calls it, not the function of the name", ["function g()", '  return "global"', "end"], `local g = ${OWN} (function() return g() end)()`, "own"],
  ["a closure that calls it, not the builtin", [], `local type = ${OWN} (function() return type(1) end)()`, "own"],
  ["a closure in a closure that calls it, not the library", [], `local math = { abs = ${OWN} } (function() return (function() return math.abs(-3) end)() end)()`, "own"],
  ["a closure that reads its field, not the library's constant", [], "local math = { pi = 7 } (function() return math.pi end)()", "7"],
  ["a direct call, not the builtin", [], `local type = ${OWN} type(1)`, "own"],
  ["a direct call, not the library", [], `local math = { abs = ${OWN} } math.abs(-3)`, "own"],
  ["a field, not the library's constant", [], "local math = { pi = 7 } math.pi", "7"],
  ["a method call", [], `local t = { get = ${OWN} } t:get()`, "own"],
  ["a function it gives its table", [], 'local t = {} function t.g() return "own" end t.g()', "own"],
  ["a method it gives its table", [], 'local t = { name = "own" } function t:g() return self.name end t:g()', "own"],
];

describe("an arm of an alternator in braces reads its own local (I-4024)", () => {
  const cases = PLACES.flatMap(([place, build, lead]) => READS.map(([name, top, arm, shown]) => [`${name}, in ${place}`, { build, lead, top, arm, shown }] as const));

  test.for(cases)("in %s", ([, { build, lead, top, arm, shown }], context) => {
    expect(playPicking(scene(build(`Shown {cycle | ${arm} | 2 end}.`), top), [0], context)).toEqual(plays(...lead, `Shown ${shown}.`));
  });
});

describe("a local of an arm in braces ends with the arm (I-4024)", () => {
  test.for([
    ["nothing has the name", [], "nil"],
    ["a store has the name", ["store a = 5"], "5"],
  ] as const)("a line below reads what the name names there, where %s", ([, top, below], context) => {
    expect(play(scene(["Shown {cycle | local a = 1 a | 2 end} {tostring(a)}.", "After {tostring(a)}."], top), context)).toEqual(
      plays(`Shown 1 ${below}.`, `After ${below}.`),
    );
  });

  test("a line below reads the scene's local, which the arm's shadows", (context) => {
    expect(play(scene(["& local a = 3", "Shown {cycle | local a = 1 a | 2 end}.", "After {a}."]), context)).toEqual(plays("Shown 1.", "After 3."));
  });
});
