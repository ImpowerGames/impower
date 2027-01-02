import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, runToEnd, type RecordingContext } from "./runtimeRecordingHarness";

const run = (lines: readonly string[], context: RecordingContext) => {
  const { story, errorMessages } = makeRuntimeStoryFromSource([...lines, ""].join("\n"), context);
  return { errors: errorMessages, output: runToEnd(story) };
};

const shows = (output: string) => ({ errors: [], output });

const inFunction = (body: string) => ["function f()", `  ${body}`, "end", "scene start", "  Value {f()} {f()}.", "end"];
const onStatementLine = (value: string) => ["scene start", `  & local y = ${value}`, "  Value {y}.", "end"];
const inBraces = (value: string) => ["scene start", "  for i = 1, 2 do", `    Value {${value}}.`, "  end", "end"];

type Read = [option: string, first: string, second: string];

const inValues = (cases: Read[]) => {
  test.for(cases)("in a function: %s", ([value, first, second], context) => {
    expect(run(inFunction(`return ${value}`), context)).toEqual(shows(`Value ${first} ${second}.\n`));
  });
  test.for(cases)("on an `&` line: %s", ([value, first], context) => {
    expect(run(onStatementLine(value), context)).toEqual(shows(`Value ${first}.\n`));
  });
};

const everyPlace = (cases: Read[]) => {
  inValues(cases);
  test.for(cases)("in braces: %s", ([value, first, second], context) => {
    expect(run(inBraces(value), context)).toEqual(shows(`Value ${first}.\nValue ${second}.\n`));
  });
};

describe("an `if` expression is an option's value, and the options after it stay options (I-1465)", () => {
  everyPlace([
    ["cycle | if true then 1 else 'ok' | 2 end", "1", "2"],
    ["cycle | 2 | if true then 1 else 'ok' end", "2", "1"],
    ["cycle | if false then 1 elseif true then 2 else 3 | 4 end", "2", "4"],
    ["match 1 | 1 => if true then 1 else 2 | other => 3 end", "1", "1"],
    ["cycle | if true then tostring(1) else tostring(2) | 3 end", "1", "3"],
    ["cycle | 3 | if true then tostring(1) else tostring(2) end", "3", "1"],
    ["cycle | if true then if false then 1 else 2 else 3 | 4 end", "2", "4"],
    ["cycle | if true then (cycle | 5 | 6 end) else 3 | 4 end", "5", "4"],
    ["cycle | local n = 2 if n == 2 then 'a|b' else 'end' | 4 end", "a|b", "4"],
    ["cycle | if true then --[[ | ]] tostring(1) --[[ end ]] else tostring(2) | 4 end", "1", "4"],
    ["cycle | 3 | if true then tostring(1) else tostring(2) end --[[ | ]]", "3", "1"],
    ["cycle | if true --[[ | ]] then 1 else 2 | 4 end", "1", "4"],
    ["cycle | 3 | local n = 2; if n == 2 then tostring(1) else tostring(2) end", "3", "1"],
    ["cycle | 3 | local n = 2 if n == 2 then tostring(1) else tostring(2) end", "3", "1"],
    ["(cycle | cycle | 1 | 2 end | if true then tostring(1) else tostring(2) end)", "1", "1"],
    ["match 1 | 1 => local n = 7 if n > 1 then n \\ 2 else n end", "3", "3"],
  ]);

  test.for([
    "; return v",
    " return v",
    " local w = v return w",
    "; v = v .. ''; return v",
    " v = tostring(v) return v",
    " tostring(v) return v",
    "; local w = cycle | 8 | 9 end; if v then v = v end return v",
    "; local w = if v then v else 9 local g = function() return w end; return g()",
  ])("before the next statement on the line: %s", (rest, context) => {
    expect(run(inFunction(`local v = cycle | 3 | if true then tostring(1) else tostring(2) end${rest}`), context)).toEqual(shows("Value 3 1.\n"));
  });

  test.for<Read>([
    ["return cycle | 'a' | if true then tostring(1) else tostring(2) end .. '!'", "a!", "1!"],
    ["return 0 + cycle | 5 | if true then math.abs(1) else math.abs(2) end * 2 == 10", "true", "false"],
    ["return tostring(cycle | 5 | if true then math.abs(1) else math.abs(2) end + 2)", "7", "3"],
  ])("before an operator: %s", ([statement, first, second], context) => {
    expect(run(inFunction(statement), context)).toEqual(shows(`Value ${first} ${second}.\n`));
  });

  test("with each option on a line of its own", (context) => {
    const lines = ["return (cycle | 0", "    | if true then 1 else 2", "    | if true then tostring(3) else tostring(4)", "    | if true then tostring(5) else 6 end)"];
    const source = ["function f()", `  ${lines[0]}`, ...lines.slice(1), "end", "scene start", "  Value {f()} {f()} {f()} {f()}.", "end"];
    expect(run(source, context)).toEqual(shows("Value 0 1 3 5.\n"));
  });
});

describe("an `if` with its own `end` stays a statement of the option (I-1465)", () => {
  const counted = (options: string) => inFunction(`local n = 1 local function add() n += 1 end cycle ${options} end return n`);

  test.for<Read>([
    ["| if n == 2 then n = 5 else n = 6 end | n = 9", "6", "9"],
    ["| n = 9 | if n == 2 then n = 5 elseif n == 1 then n = 8 else n = 6 end", "9", "8"],
    ["| if n == 1 then add() add() else add() end | add()", "3", "2"],
    ["| add() | if n == 1 then add() add() else add() end", "2", "3"],
    ["| if n == 1 then local a: number | string = 5 n = a end | n = 9", "5", "9"],
    ["| if n == 1 then cycle | n = 2 | n = 3 end end | n = 9", "2", "9"],
    ["| if n == 1 then n = if n == 2 then 1 else 8 end | n = 9", "8", "9"],
    ["| if n == 1 then add() else add() --[[ | ]] end | n = 9", "2", "9"],
    ["| n = 7 | if n == 1 then n \\= 2 elseif n == 2 then n %= 2 else n -= 1 end", "7", "0"],
    ["| if n == 2 then add() else n, add = 6, add end | n = 9", "6", "9"],
    ["| n = 9 | if n == 2 then add() else add() n --[[c]] , add = 6, add end", "9", "6"],
  ])("%s", ([options, first, second], context) => {
    expect(run(counted(options), context)).toEqual(shows(`Value ${first} ${second}.\n`));
  });

  test("with each option on a line of its own", (context) => {
    const source = [
      "function f()",
      "  local n = 1",
      "  cycle",
      "    | if n == 1 then n = 2 else n = 3 end",
      "    | if n == 1 then tostring(1) else tostring(2) end",
      "    |",
      "      if n == 2 then",
      "        n = 4",
      "      else",
      "        n = 5",
      "      end",
      "  end",
      "  return n",
      "end",
      "scene start",
      "  Value {f()} {f()} {f()}.",
      "end",
    ];
    expect(run(source, context)).toEqual(shows("Value 2 1 5.\n"));
  });
});

describe("an `if` with its own `end` stays a statement of an alternator that begins its line and goes on over more (I-1465)", () => {
  test.for<[name: string, lines: string[], first: string, second: string]>([
    ["as the alternator's first line", ["cycle | if n == 1 then add() else add() end", "  | n = 9", "end"], "2", "9"],
    ["as the last option of that line", ["shuffle cycle | n = 1 | if n == 1 then n = 1 else add() end", "  | n = 1", "end"], "1", "1"],
    ["after another option of that line", ["cycle | n = 9 | if n == 1 then add() else add() end", "  | n = 7", "end"], "9", "2"],
    [
      "after an alternator that has ended on an option's line",
      ["cycle", "  | local v = cycle | 1 | 4 end if v == 1 then add() else add() end", "  | n = cycle | 5 | 4 end | if n == 1 then add() else add() end", "end"],
      "2",
      "5",
    ],
    [
      "before a value, in an alternator that is a value",
      ["n = cycle | if n == 1 then add() else add() end 7", "  | 8", "end"],
      "7",
      "8",
    ],
    [
      "before other statements and the alternator's `end`",
      ["local v = cycle | if n == 1 then add() else add() end add() n += 1 if n then add() end 7 | 8 end"],
      "5",
      "1",
    ],
    [
      "with a comment to the line's end that holds a `|` or an `else`",
      ["cycle", "  | if n == 1 then -- add | add", "      n = 5", "    end", "  | if n == 1 then add() -- else 1", "      add()", "    end", "end"],
      "5",
      "3",
    ],
    [
      "with an assignment to a list after its `else` that goes on over a line break",
      ["cycle", "  | if n == 2 then add() else n,", "      add = 6, add end", "  | if n == 2 then add() else n, add = 9,", "      add", "    end", "end"],
      "6",
      "9",
    ],
  ])("%s", ([, lines, first, second], context) => {
    const source = ["function f()", "  local n = 1", "  local function add() n += 1 end", ...lines.map((line) => `  ${line}`), "  return n", "end", "scene start", "  Value {f()} {f()}.", "end"];
    expect(run(source, context)).toEqual(shows(`Value ${first} ${second}.\n`));
  });
});

describe("an `if` in an option of an alternator that stands after other text on its line, with a comma at that line's end (I-5202)", () => {
  const before = ["function f()", "  local n = 1", "  local function add() n += 1 end"];
  const after = ["end", "scene start", "  Value {f()} {f()}.", "end"];

  test.for<[statement: string, first: string, second: string]>([
    ["local v = cycle | if n == 2 then add() else n,\n    add = 6, add end | 3 end\n  return n", "6", "1"],
    ["n = 1 cycle | if n == 2 then add() else n,\n    add = 6, add end | 3 end\n  return n", "6", "1"],
    ["return cycle | if n == 2 then add() else n,\n    add = 6, add end | 3 end", "nil", "3"],
    ["local v = cycle | 3 | if n == 2 then add() else n, -- {\n    add = 6, add end end\n  return n", "1", "6"],
    ["local v = #{ 1, '{' } + cycle | 3 | if n == 2 then add() else n,\n    add = 6, add end 2 end\n  return n", "1", "6"],
    ["n = 1; cycle | if n == 2 then add() else n,\n    add = 6, add end | 3 end\n  return n", "6", "1"],
    ["if n then cycle | if n == 2 then add() else n,\n    add = 6, add end | 3 end end\n  return n", "6", "1"],
    ["local v = {}\n  v.x = cycle | if n == 2 then add() else n,\n    add = 6, add end | 3 end\n  return n", "6", "1"],
  ])("with its own `end`, assigns to the list of targets: %s", ([statement, first, second], context) => {
    expect(run([...before, `  ${statement}`, ...after], context)).toEqual(shows(`Value ${first} ${second}.\n`));
  });

  test.for<[statement: string, first: string, second: string]>([
    ["return #({ n and cycle | if n == 2 then type(n) else n,\n    3 })", "2", "2"],
    ["return #({ 1; cycle | local a = 1; if n == 2 then type(n) else a,\n    3 })", "3", "3"],
    ["return ({ x = cycle | if n == 2 then type(n) else n,\n    y = 3 }).y", "3", "3"],
    ["local t = {\n    x = cycle | if n == 2 then type(n) else n,\n    y = 3,\n  }\n  return t.y", "3", "3"],
    ["return select('#',\n    1, cycle | if n == 2 then type(n) else n,\n    3)", "3", "3"],
  ])("with no `end`, is a value in the bracket around the alternator: %s", ([statement, first, second], context) => {
    expect(run([...before, `  ${statement}`, ...after], context)).toEqual(shows(`Value ${first} ${second}.\n`));
  });
});

describe("a `;` separates the statements of an option and ends neither the option nor the alternator (I-4301)", () => {
  everyPlace([
    ["cycle | local a = 1; a | 2 end", "1", "2"],
    ["cycle | local a = 1; a = 4; a | 2; end", "4", "2"],
    ["cycle | 5; | 2 end", "5", "2"],
    ["match 2 | 1 => 'one' | 2 => local a = 5; a end", "5", "5"],
    ["(cycle | local a = 1; a | 2 end)", "1", "2"],
  ]);
  inValues([
    ["cycle | tostring(1); 5 | 2 end", "5", "2"],
    ["cycle | tostring(1); (function() return 8 end)() | 2 end", "8", "2"],
  ]);

  test.for<Read>([
    ["match s | 0 => tostring(1); s = 3 end", "3", "3"],
    ["match s | 0 => tostring(1); | other => s = 9 end", "0", "0"],
    ["queue | tostring(1); s = 3 | s = 4 end", "3", "4"],
    ["queue", "3", "4"],
  ])("in a statement: %s", ([statement, first, second], context) => {
    const written = statement === "queue" ? "queue\n    | s = 1; s = s + 1;\n      s = 3;\n    | s = 4;\n  end" : statement;
    expect(run(inFunction(`local s = 0 ${statement === "queue" ? "\n  " : ""}${written} return s`), context)).toEqual(shows(`Value ${first} ${second}.\n`));
  });

  test("after the alternator's `end` it ends the statement around the alternator", (context) => {
    expect(run(inFunction("local v = cycle | 1 | 2 end; return v"), context)).toEqual(shows("Value 1 2.\n"));
  });
});

describe("a `return` in an option ends at the next `|` (I-4599)", () => {
  test.for<Read>([
    ["match (n) | 0 => return 5| 1 => return 6 end", "6", "6"],
    ["match (n) | 1 => return n| 0 => return 6 end", "1", "1"],
    ["match (n) | 0 => return | 1 => n = 6 end", "6", "6"],
    ["match (n) | 0 => return| 1 => n = 6 end", "6", "6"],
    ["cycle | return 'a|b'| return ({ 3 })[1]| return 4 end", "a|b", "3"],
    ["cycle | return n == 2 or n| return 4 end", "1", "4"],
  ])("%s", ([statement, first, second], context) => {
    expect(run(inFunction(`local n = 1 ${statement} return n`), context)).toEqual(shows(`Value ${first} ${second}.\n`));
  });
});

describe("a `|` that touches an option's text ends it (I-1465, I-5078)", () => {
  everyPlace([
    ["cycle|if 1 == 2 then 3 else 4|0 end", "4", "0"],
    ["cycle|if 1 == 1 then 3 elseif 1 == 2 then 5 else 'a'|0 end", "3", "0"],
    ["match 1|1=>if 1 == 2 then 3 else tostring(4)|other=>0 end", "4", "4"],
    ["cycle|local a = if 1 == 2 then 3 else 4 a|0 end", "4", "0"],
  ]);

  test.for(["2", "'a|b'", "math.abs(-2)", "{ 1 }", "1 + 2", "(2)", "if r then 1 else 2"])("after a local's value: %s", (value, context) => {
    const source = inFunction(`local r = nil cycle|local a = 1 r = a + 4 local b = ${value}|r = 0 end return r`);
    expect(run(source, context)).toEqual(shows("Value 5 0.\n"));
  });

  test.for<Read>([
    ["cycle|r = 5 local b: number = 2|r = 0 end", "5", "0"],
    ["cycle|r = 5 const b = 2|r = 0 end", "5", "0"],
    ["match 1|1 => r = 5 local b = 2|other => r = 0 end", "5", "5"],
  ])("%s", ([statement, first, second], context) => {
    expect(run(inFunction(`local r = nil ${statement} return r`), context)).toEqual(shows(`Value ${first} ${second}.\n`));
  });

  test("after a local on a scene's `&` line", (context) => {
    expect(run(onStatementLine("cycle|local b = 2|0 end"), context)).toEqual(shows("Value nil.\n"));
  });
});

describe("a `break` or `continue` in an option on a scene's `&` line leaves the loop (I-4303)", () => {
  const looped = (line: string, shown: string) => ["scene start", "  for i = 1, 3 do", `    & ${line}`, `    ${shown}`, "  end", "  After.", "end"];

  test.for<[line: string, shown: string, output: string]>([
    ["local y = cycle | continue 1 | 2 end", "Row {i} {y}.", "Row 2 2.\nAfter.\n"],
    ["local y = cycle | break 1 | 2 end", "Row {i} {y}.", "After.\n"],
    ["local y = cycle | 1 | break end", "Row {i} {y}.", "Row 1 1.\nAfter.\n"],
    ["cycle | continue end", "Row {i}.", "After.\n"],
    ["cycle | break end", "Row {i}.", "After.\n"],
    ["queue | continue | break end", "Row {i}.", "After.\n"],
    ["chain | tostring(1) | continue end", "Row {i}.", "Row 1.\nAfter.\n"],
  ])("%s", ([line, shown, output], context) => {
    expect(run(looped(line, shown), context)).toEqual(shows(output));
  });

  test("in a `while` loop", (context) => {
    const source = ["store n = 0", "scene start", "  while n < 4 do", "    & n = n + 1", "    & cycle | continue | tostring(1) end", "    Row {n}.", "  end", "  After.", "end"];
    expect(run(source, context)).toEqual(shows("Row 2.\nRow 4.\nAfter.\n"));
  });
});

describe("a closer that closes the bracket around an alternator ends it, with or without its `end` (I-1470)", () => {
  test.for<Read>([
    ["return tostring(cycle | 1 | 3 end)", "1", "3"],
    ["return tostring(cycle | 1 | 3)", "1", "3"],
    ["return (cycle | ':)' | (3))", ":)", "3"],
    ["return ({ a = cycle | 1 | 3 }).a", "1", "3"],
    ["return ({ 4, 5 })[cycle | 1 | 2 end]", "4", "5"],
    ["return tostring(cycle | [[)]] | 2)", ")", "2"],
    ["return tostring(cycle | [=[)]]=] | ({ 2 })[1])", ")]", "2"],
    ["return tostring(cycle | --[[ ) ]] 1 | 2)", "1", "2"],
    ["return ({ cycle | [[}]] | '}' })[1]", "}", "}"],
    ["return ({ 4, 5 })[cycle | #[[x]] | 2]", "4", "5"],
    ["return tostring(\n    cycle | 1 | 3)", "1", "3"],
    ["return tostring(\n    cycle\n      | 1\n      | 3\n  )", "1", "3"],
    ["return tostring(\n    cycle\n      | 1\n      | 3)", "1", "3"],
    ["return tostring(\n    1 + cycle | 1 | 2)", "2", "3"],
    ["return tostring(\n    '' .. cycle | --[[ a) ]] 2 | 3)", "2", "3"],
    ["return tostring(cycle | tostring(\n    cycle | 5 | 6) | 3)", "5", "3"],
    ["local store = 1\n  return tostring(\n    store + cycle | 1 | 2)", "2", "3"],
    ["return ({\n    const = cycle | 1 | 2}).const", "1", "2"],
    ["local const = 0\n  return ({ 4, 5 })[\n    const + cycle | 1 | 2]", "4", "5"],
    ["local store = 1\n  return `{\n    store + cycle | 1 | 2}`", "2", "3"],
    ["return tostring(--[[\n    { ]] cycle | 1 | 2)", "1", "2"],
    ["return ({ 4, 5 })[--[[\n    return ( ]] cycle | 1 | 2]", "4", "5"],
    ["return tostring(#[[\n{ ]] + cycle | 1 | 2)", "3", "4"],
    ["return ({ 4, 5 })[#'a \\\n( \\' ' - 7 + cycle | 1 | 2]", "4", "5"],
    ['return tostring(cycle | "[" | "\\"")', "[", '"'],
    ["return tostring(cycle | '(' | '\\'')", "(", "'"],
    ["return ({ 4, 5 })[cycle | #'(' | #'\\'\\'']", "4", "5"],
    ["return #({ cycle | ({})[{ [[}]] }] | 3 })", "0", "1"],
    ["return #({ cycle | ({})[{ 'a', --[[}]] 1 }] | 3 })", "0", "1"],
    ["local n = 1 return #({ cycle | if n == 2 then type(n) else n, x = 3 })", "1", "1"],
    ["local n = 1 return #({ cycle | if n == 2 then type(n) else n,\n    3 })", "2", "2"],
  ])("%s", ([statement, first, second], context) => {
    expect(run(inFunction(statement), context)).toEqual(shows(`Value ${first} ${second}.\n`));
  });

  test("in story braces after text that holds an open bracket and an apostrophe", (context) => {
    expect(run(["scene start", "  It's (see {cycle | 1 | 2}) and [{cycle | '}' | 'b'}].", "end"], context)).toEqual(shows("It's (see 1) and [}].\n"));
  });

  test("in story braces after a lone quote, with a long string that holds another", (context) => {
    expect(run(["scene start", "  Say \"hi {cycle | [[\"]] | 2} and {cycle | ({ [[}]] })[1] | 2}.", "end"], context)).toEqual(shows("Say \"hi \" and }.\n"));
  });
});

describe("an option's value and its lists of values end where they do anywhere in an option (I-1470, I-4503)", () => {
  everyPlace([
    ["cycle | local a, b = 1, if true then 2 else 3; b | 4 end", "2", "4"],
  ]);
  inValues([
    ["cycle | if false then type(1) else type(2) 'x' | 3 end", "x", "3"],
    ["cycle | if true then 1 else type(2) { 5 }; 'y' | 3 end", "y", "3"],
    ["cycle | local a, b = 1 , if false then 2 else 3| 4 end", "nil", "4"],
  ]);

  test.for<Read>([
    ["cycle | return if false then 1 else 2 , 3 | return 4 end", "2", "4"],
    ["cycle | return 1, if true then 2 else 3| return 4 end", "1", "4"],
  ])("%s", ([statement, first, second], context) => {
    expect(run(inFunction(statement), context)).toEqual(shows(`Value ${first} ${second}.\n`));
  });
});
