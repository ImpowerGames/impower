import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, runToEnd, type RecordingContext } from "../runtime/runtimeRecordingHarness";

const lines = (...parts: string[]) => parts.join("\n") + "\n";

const SETUP = [
  "store t = nil",
  "store x = 4",
  "store total = 0",
  "function make()",
  '  local made = { k = 7, g = { h = function() return "H" end } }',
  '  function made:name() return "T" end',
  "  function made.id(v) return v end",
  "  function made:add() total = total + 1 end",
  "  return made",
  "end",
];

const play = (context: RecordingContext, functions: string[], ...body: string[]) => {
  const source = lines(...SETUP, ...functions, "scene start", "  & t = make()", ...body.map((line) => `  ${line}`), "end");
  const { story, errorMessages } = makeRuntimeStoryFromSource(source, context);
  return { output: runToEnd(story), errors: errorMessages };
};

const VALUES: [string, string][] = [
  ["t:name()", "T"],
  ["t.name()", "T"],
  ["t.g.h()", "H"],
  ["t.id(3)", "3"],
  ['t.id "s"', "s"],
  ["t.id 's'", "s"],
  ["t.id [[s]]", "s"],
  ["t.id{ 4 }[1]", "4"],
  ["t.id({ k = 5 }).k", "5"],
  ['t["name"]()', "T"],
  ["(t.name)()", "T"],
  ["(t):name()", "T"],
  ["t:name():lower()", "t"],
  ['t:name() .. "x"', "Tx"],
  ["t.id(1) + 2", "3"],
  ["1 + t.id(2)", "3"],
  ["t.k", "7"],
  ["x + 1", "5"],
  ["x * 2 + 1", "9"],
  ["-x", "-4"],
  ["not x", "false"],
  ["#t:name()", "1"],
  ["x == 4", "true"],
  ["x and 7", "7"],
];

const HEADS = ["cycle |", "match(1) | other =>"];

describe("a value in an alternator's arm is the whole expression Luau reads (I-1513)", () => {
  test.for(HEADS.flatMap((head) => VALUES.map(([value, shown]) => ({ head, value, shown }))))(
    "$head $value, in story braces",
    ({ head, value, shown }, context) => {
      expect(play(context, [], `Value {${head} ${value} end}.`)).toEqual({ output: `Value ${shown}.\n`, errors: [] });
    },
  );

  test.for(HEADS.flatMap((head) => VALUES.map(([value, shown]) => ({ head, value, shown }))))(
    "$head $value, returned by a function",
    ({ head, value, shown }, context) => {
      expect(play(context, ["function f()", `  return ${head} ${value} end`, "end"], "Value {f()}.")).toEqual({
        output: `Value ${shown}.\n`,
        errors: [],
      });
    },
  );

  test.for([
    ["t.id(1)", "1"],
    ["t.id 's'", "s"],
    ["t:name()", "T"],
    ['string.upper("q")', "Q"],
    ['tostring("q")', "q"],
    ['tostring "q"', "q"],
  ] as const)("text after the finished call %s is the arm's next value, in both places", ([call, shown], context) => {
    expect(play(context, ["function f()", `  return cycle | ${call} "A" end`, "end"], `Value {cycle | ${call} "A" end} {f()}.`)).toEqual({
      output: `Value ${shown}A A.\n`,
      errors: [],
    });
  });

  test("a method call in a later arm", (context) => {
    expect(play(context, [], "for i = 1, 2 do", "  Value {cycle | 1 | t:name() end}.", "end")).toEqual({
      output: "Value 1.\nValue T.\n",
      errors: [],
    });
  });

  test("a method call run as an arm's statement", (context) => {
    expect(play(context, ["function f()", "  cycle | t:add() end", "end"], "& f()", "Total {total}.")).toEqual({ output: "Total 1.\n", errors: [] });
  });

  test.for([
    ["+ 1", "+"],
    ["// 2", "//"],
    ["== 2", "=="],
    ['.. "x"', ".."],
    ["and 1", "and"],
  ] as const)("a divert takes no operator: `-> done %s` still diverts, with an error at the operator", ([rest, operator], context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(
      lines("scene start", `  Value {cycle | -> done ${rest} | "b" end}.`, "  After.", "end", "scene done", "  Done.", "end"),
      context,
    );
    expect({ output: runToEnd(story), errors: errorMessages }).toEqual({
      output: "Value Done.\n",
      errors: [`Expected identifier when parsing expression, got '${operator}'`],
    });
  });

  test("a method name with no call is still Luau's error", (context) => {
    expect(play(context, [], "Value {cycle | t:name end}.").errors).toEqual([
      "Expected '(', '{' or <string> when parsing function call, got 'end'",
    ]);
  });
});
