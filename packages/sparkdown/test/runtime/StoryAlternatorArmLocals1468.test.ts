import { describe, expect, test } from "vitest";
import { compileScript } from "../program/programHarness";
import { programListing } from "../programListing";
import { play, playPicking, textOf } from "../luau-conformance/flowBodies";

const indented = (lines: readonly string[], by = 2) => lines.map((line) => " ".repeat(by) + line);

const scene = (body: readonly string[], top: readonly string[] = ["store f = nil"]) => [
  ...top,
  "scene start",
  ...indented(body),
  "end",
];

const KINDS: [kind: string, head: string, first: string, second: string][] = [
  ["cycle", "cycle", "|", "|"],
  ["queue", "queue", "|", "|"],
  ["chain", "chain", "|", "|"],
  ["match", "match 1", "| 1 =>", "| other =>"],
];

const running = (declared = "local a = 1", [, head, first, second] = KINDS[0]!) => [
  head,
  `${first} ${declared}`,
  "  In.",
  `${second} Other.`,
  "end",
];

const passedOver = (declared: string) => ["cycle", "| Other.", `| ${declared}`, "  In.", "end"];

const closure = "& f = function() return a end";
const after = "After {tostring(f())} and {tostring(a)}.";
const plays = (...texts: string[]) => ({ texts, errors: [] });

describe("a closure after a story alternator does not take its arm's local (I-4242)", () => {
  test.for(KINDS)("after a `%s`", (kind, context) => {
    expect(play(scene([...running(undefined, kind), closure, after]), context)).toEqual(plays("In.", "After nil and nil."));
  });

  const PLACES: [name: string, body: string[], expected: string[]][] = [
    ["in an `if` after it", [...running(), "if true then", `  ${closure}`, "end", after], ["In.", "After nil and nil."]],
    ["in the `if` around it", ["if true then", ...indented([...running(), closure, after]), "end"], ["In.", "After nil and nil."]],
    ["in a branch below it", [...running(), "-> b", "branch b", ...indented([closure, after]), "end"], ["In.", "After nil and nil."]],
    ["that assigns it", [...running(), "& f = function() a = 9 return a end", after], ["In.", "After 9 and 9."]],
    ["in another closure", [...running(), "& f = function() return (function() return a end)() end", after], ["In.", "After nil and nil."]],
    ["after a second alternator that declares it again", [...running(), ...running("local a = 2"), closure, after], ["In.", "In.", "After nil and nil."]],
    ["below a local of the flow", ["local a = 3", ...running(), closure, after], ["In.", "After 3 and 3."]],
    ["below a local of the flow, where the arm did not run", ["local a = 3", ...passedOver("local a = 1"), closure, after], ["Other.", "After 3 and 3."]],
  ];

  test.for(PLACES)("%s", ([, body, expected], context) => {
    expect(play(scene(body), context)).toEqual(plays(...expected));
  });

  test("in the condition of the loop around it", (context) => {
    const until = "until (function() return a ~= nil end)() or passes >= 3";
    const loop = ["repeat", ...indented(["& passes = passes + 1", ...running()]), until, "Done after {passes}."];
    expect(play(scene(loop, ["store passes = 0"]), context)).toEqual(plays("In.", "Other.", "In.", "Done after 3."));
  });

  test("but the store of the name, as a plain read there does", (context) => {
    const body = ["& a = 5", ...running(), closure, after];
    expect(play(scene(body, ["store f = nil", "store a = 0"]), context)).toEqual(plays("In.", "After 5 and 5."));
  });
});

describe("a closure outside the block a story alternator is in does not take its arm's local (I-1468)", () => {
  const BLOCKS: [name: string, open: string, close: string][] = [
    ["an `if`", "if true then", "end"],
    ["a `do` block", "do", "end"],
    ["a `for`", "for i = 1, 1 do", "end"],
    ["a `repeat`", "repeat", "until true"],
  ];

  test.for(BLOCKS)("but the store of the name, after %s", ([, open, close], context) => {
    const body = ["& a = 5", open, ...indented(running()), close, closure, after];
    const script = scene(body, ["store f = nil", "store a = 0"]);
    expect(play(script, context)).toEqual(plays("In.", "After 5 and 5."));
    const listing = JSON.stringify(programListing(compileScript(textOf(script)).program.chunks!));
    expect(listing).not.toContain("VarPtr a");
  });

  test("in the choice after the one it is in", (context) => {
    const body = ["choose", "  + One", ...indented(running(), 4), "  + Two", ...indented([closure, after], 4), "end"];
    expect(playPicking(scene(body), [1], context)).toEqual(plays("Two", "After nil and nil."));
  });
});

describe("a builtin's name an arm that did not run declares (I-1468)", () => {
  const CASES: [declared: string, use: string, expected: string][] = [
    ["local math = 1", "math.abs(-3)", "3"],
    ['local type = function() return "mine" end', "type(1)", "number"],
    ['local tostring = function() return "mine" end', "tostring(3)", "3"],
  ];

  test.for(CASES)("still calls the builtin after `%s`", ([declared, use, expected], context) => {
    const body = [...passedOver(declared), `& f = function() return ${use} end`, `After {f()} and {${use}}.`];
    expect(play(scene(body), context)).toEqual(plays("Other.", `After ${expected} and ${expected}.`));
  });
});

describe("a top-level function's name an arm declares, called in a closure after the alternator (I-4242)", () => {
  const FUNCTION = ["store f = nil", "function g()", '  return "global"', "end"];
  const calls = ["& f = function() return g() end", "After {f()} and {g()}."];
  const own = 'local g = function() return "own" end';

  test("calls the function where the arm ran, as a plain call there does", (context) => {
    expect(play(scene([...running(own), ...calls], FUNCTION), context)).toEqual(plays("In.", "After global and global."));
  });

  test("calls the function where the arm did not run", (context) => {
    expect(play(scene([...passedOver(own), ...calls], FUNCTION), context)).toEqual(plays("Other.", "After global and global."));
  });

  test("calls the function outside the block the alternator is in", (context) => {
    const body = ["if true then", ...indented(running(own)), "end", ...calls];
    expect(play(scene(body, FUNCTION), context)).toEqual(plays("In.", "After global and global."));
  });
});

const FOUR_PLACES: [name: string, place: (lines: readonly string[]) => string[], lead: string[]][] = [
  ["a scene", (lines) => [...lines], []],
  ["a choice", (lines) => ["choose", "  + One", ...indented(lines, 4), "  + Two", "end"], ["One"]],
  ["an `if`", (lines) => ["if true then", ...indented(lines), "end"], []],
  ["a story alternator's arm", (lines) => ["cycle", "| Lead.", ...indented(lines), "| Second.", "end"], ["Lead."]],
];

const TAKEN: [name: string, top: string[], declared: string, use: string, own: string, below: string][] = [
  ["nothing else has the name", [], "local a = 1", "a", "1", "nil"],
  ["a store has the name", ["store a = 5"], "local a = 1", "a", "1", "5"],
  ["a const has the name", ["const a = 5"], "local a = 1", "a", "1", "5"],
  ["a top-level function has the name", ["function g()", '  return "global"', "end"], 'local g = function() return "own" end', "g()", "own", "global"],
  ["a library has the name", [], 'local math = { abs = function() return "own" end }', "math.abs(-3)", "own", "3"],
];

const BRACED = FOUR_PLACES.flatMap(([place, build, lead]) =>
  TAKEN.map(([name, top, declared, use, own, below]) => ({ title: `${place}, where ${name}`, top, build, lead, declared, use, own, below })),
);

describe("a local declared in an alternator in braces on a dialogue line ends with its arm (I-4024)", () => {
  test.for(BRACED)("by a closure after the alternator, in $title", ({ top, build, lead, declared, use, below }, context) => {
    const body = build([`Shown {cycle | ${declared} 1 | 2 end} here.`, `& f = function() return ${use} end`, "After {tostring(f())}."]);
    expect(playPicking(scene(body, ["store f = nil", ...top]), [0], context)).toEqual(plays(...lead, "Shown 1 here.", `After ${below}.`));
  });

  test.for(BRACED)("by a closure in the arm that declares it, in $title", ({ top, build, lead, declared, use, own }, context) => {
    const body = build([`Shown {cycle | ${declared} (function() return ${use} end)() | 2 end} here.`]);
    expect(playPicking(scene(body, ["store f = nil", ...top]), [0], context)).toEqual(plays(...lead, `Shown ${own} here.`));
  });

  const OWN_MATH = 'local math = { abs = function() return "own" end }';

  test.for(FOUR_PLACES)("by a direct call after the alternator, which reaches the library, in %s", ([, build, lead], context) => {
    const body = build([`Shown {cycle | ${OWN_MATH} 1 | 2 end} here.`, "After {math.abs(-3)} and {math.pi > 3}."]);
    expect(playPicking(scene(body), [0], context)).toEqual(plays(...lead, "Shown 1 here.", "After 3 and true."));
  });

  test.for(FOUR_PLACES)("by a direct call in the arm that declares it, which reaches the local, in %s", ([, build, lead], context) => {
    const body = build([`Shown {cycle | ${OWN_MATH} math.abs(-3) | 2 end} here.`]);
    expect(playPicking(scene(body), [0], context)).toEqual(plays(...lead, "Shown own here."));
  });
});

describe("an alternator that gives a statement its value ends its arms' locals (I-1468)", () => {
  test.for(FOUR_PLACES)("in %s", ([, build, lead], context) => {
    const body = build(["& local v = cycle | local a = 1 (function() return a end)() | 2 end", closure, "After {v} and {f()}."]);
    expect(playPicking(scene(body, ["store f = nil", "store a = 5"]), [0], context)).toEqual(plays(...lead, "After 1 and 5."));
  });
});
