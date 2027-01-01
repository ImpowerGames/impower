import { describe, expect, test } from "vitest";
import { textOf } from "../luau-conformance/flowBodies";
import { compileScript, placedErrorsOf, placeOf } from "../program/programHarness";

const DECLARED = ["store s = 0", "function alpha(a) return a end"];
const inFunction = (...body: string[]) => [...DECLARED, "function f()", "  local s = 0", ...body.map((line) => `  ${line}`), "end", "scene start", "  Shown.", "end"];
const inScene = (...body: string[]) => [...DECLARED, "scene start", ...body.map((line) => `  ${line}`), "  After.", "end"];
const atTop = (...body: string[]) => [...body, "scene start", "  Shown.", "end"];

const THEN = "Expected 'then' when parsing if statement";
const VALUE_THEN = "Expected 'then' when parsing if then else expression";
const VALUE_ELSE = "Expected 'else' when parsing if then else expression";
const closing = (closer: string, opener: string, column: number) => `Expected '${closer}' (to close '${opener}' at column ${column})`;

const PLACES: [string, string, (written: string) => string[]][] = [
  ["an `if` header", THEN, (x) => inFunction(`if alpha ${x} then s = 1 end`)],
  ["an `if` header after a number", THEN, (x) => inFunction(`if 1 ${x} then s = 1 end`)],
  ["an `if` header after a call", THEN, (x) => inFunction(`if alpha(1) ${x} then s = 1 end`)],
  ["an `if` header after an alternator", THEN, (x) => inFunction(`if queue | 1 | 2 end ${x} then s = 1 end`)],
  ["an `elseif` header", THEN, (x) => inFunction(`if false then s = 2 elseif alpha ${x} then s = 1 end`)],
  ["an `if` header in an option", THEN, (x) => inFunction(`queue | if alpha ${x} then s = 1 end | s = 2 end`)],
  ["a story `if`", THEN, (x) => inScene(`if alpha ${x} then`, "  Shown.", "end")],
  ["a story `elseif`", THEN, (x) => inScene("if false then", "  Shown.", `elseif alpha ${x} then`, "  Shown.", "end")],
  ["an `&` line's `if`", THEN, (x) => inScene(`& if alpha ${x} then s = 1 end`)],
  ["a story `if` in an option", THEN, (x) => inScene("queue", `  | if alpha ${x} then`, "      Shown.", "    end", "end")],
  ["a define's function", THEN, (x) => atTop("define item {", "  function go(self)", `    if self ${x} then return 1 end`, "  end", "}")],
  ["a layout's handler", THEN, (x) => ["store s = 0", "replace layout main {", "  button 'a' @click={", `    if s ${x} then s = 1 end`, "  }", "}", "scene start", "  Shown.", "end"]],
  ["an `if` value's condition", VALUE_THEN, (x) => inFunction(`s = if alpha ${x} then 1 else 2`)],
  ["an `if` value's `elseif`", VALUE_THEN, (x) => inFunction(`s = if s then 1 elseif alpha ${x} then 1 else 2`)],
  ["an `if` value's first value", VALUE_ELSE, (x) => inFunction(`s = if alpha then 1 ${x} else 2`)],
  ["an `if` value on an `&` line", VALUE_THEN, (x) => inScene(`& s = if alpha ${x} then 1 else 2`)],
  ["an `if` value in braces", VALUE_THEN, (x) => inScene(`A {if alpha ${x} then 1 else 2} b.`)],
  ["an `if` value in a store", VALUE_THEN, (x) => atTop("store alpha = 1", `store q = if alpha ${x} then 1 else 2`)],
  ["an `if` value in a define", VALUE_THEN, (x) => atTop("define item {", `  a = if 1 ${x} then 1 else 2`, "}")],
  ["a call", closing(")", "(", 8), (x) => inFunction(`alpha(s ${x})`)],
  ["a call on an `&` line", closing(")", "(", 10), (x) => inScene(`& alpha(s ${x})`)],
  ["a call in braces", closing(")", "(", 11), (x) => inScene(`A {alpha(s ${x})} b.`)],
  ["a table", closing("}", "{", 7), (x) => inFunction(`s = { alpha ${x} }`)],
  ["a table in a store", closing("}", "{", 11), (x) => atTop(`store q = { 1 ${x} }`)],
  ["a returned value", "Expected 'end' (to close 'function' at line 3)", (x) => inFunction(`return alpha ${x}`)],
  ["the line after a returned value", "Expected 'end' (to close 'function' at line 3)", (x) => inFunction("return alpha", x)],
  ["a value returned in an `if`", closing("end", "then", 8), (x) => inFunction(`if s then return s ${x} end`)],
  ["a value returned in an `else`", closing("end", "else", 19), (x) => inFunction(`if s then s = 1 else return s ${x} end`)],
  ["a value returned in a `repeat`", closing("until", "repeat", 3), (x) => inFunction(`repeat return s ${x} until s`)],
  ["a `break`", closing("end", "do", 11), (x) => inFunction(`while s do break ${x} end`)],
  ["a `continue`", closing("end", "do", 11), (x) => inFunction(`while s do continue ${x} end`)],
  ["a value returned by a store's function", closing("end", "function", 11), (x) => atTop(`store q = function() return 1 ${x} end`)],
  ["a value returned by a scene's function", closing("end", "function", 9), (x) => inScene(`& s = function() return s ${x} end`)],
  ["braces in a string", "Malformed interpolated string", (x) => inFunction(`s = "a {s ${x}} b"`)],
  ["a `match` value's subject", "Expected the end of the expression", (x) => inFunction(`s = match alpha ${x} | 0 => 1 end`)],
  ["an index", closing("]", "[", 8), (x) => inFunction(`s = s[s ${x}]`)],
  ["a `while` header", "Expected 'do' when parsing while loop", (x) => inFunction(`while alpha ${x} do s = 1 end`)],
];

const UNITS = [
  ["beta", "beta"],
  ["cycle", "cycle | 1 | 2 end"],
  ["match", "match s | 0 => 1 | 1 => 2 end"],
] as const;

const errorsIn = (lines: readonly string[]) => placedErrorsOf(compileScript(textOf(lines)).program);

function placeIn(lines: readonly string[], written: string, word: string): string {
  const line = lines.findIndex((text) => text.includes(written));
  return placeOf(line, lines[line]!.indexOf(written), word);
}

describe("a value right after another value is an error where it stands, an alternator as much as a name (I-4384)", () => {
  describe.each(PLACES)("in %s", (_, message, script) => {
    test.each(UNITS)("`%s`", (word, written) => {
      const lines = script(written);
      expect(errorsIn(lines)).toEqual([[placeIn(lines, written, word), `${message}, got '${word}'`]]);
    });
  });

  describe.each([
    ["a function", (line: string) => inFunction("local t = { m = function(self, x) return x end }", line)],
    ["a scene", (line: string) => inScene("& local t = { m = function(self, x) return x end }", `& ${line}`)],
  ])("in %s", (_, script) => {
    test.each(UNITS.slice(1))("a value that is no statement before `%s`", (_, written) => {
      const lines = script(`alpha ${written}`);
      expect(errorsIn(lines)).toEqual([[placeIn(lines, `alpha ${written}`, "alpha"), "Incomplete statement: expected assignment or a function call"]]);
    });

    test.each(UNITS.slice(1))("a method with no arguments before `%s`", (word, written) => {
      const lines = script(`s = t:m ${written}`);
      expect(errorsIn(lines)).toEqual([[placeIn(lines, `t:m ${written}`, "t:m "), `Expected '(', '{' or <string> when parsing function call, got '${word}'`]]);
    });
  });

  test.each(UNITS.slice(1))("`%s` where a `local` needs its name", (word, written) => {
    for (const lines of [inFunction(`local ${written}`), inScene(`local ${written}`), atTop(`store ${written}`)]) {
      expect(errorsIn(lines)).toEqual([[placeIn(lines, written, word), `Expected identifier when parsing variable name, got '${word}'`]]);
    }
  });

  test("an alternator as an assignment's target gives one error at it", () => {
    for (const written of ["cycle | 1 | 2 end", "match s | 0 => 1 | 1 => 2 end"]) {
      const lines = inFunction(`s, ${written} = 1, 2`);
      const word = written.split(" ")[0]!;
      expect(errorsIn(lines)).toEqual([[placeIn(lines, written, word), `Expected identifier when parsing expression, got '${word}'`]]);
    }
  });

  test("a missing `)` in an `if` header does not report the `then` at the same word", () => {
    const [name, alternator] = ["beta", "cycle | 1 | 2 end"].map((written) => errorsIn(inFunction(`if (alpha ${written}) then s = 1 end`)));
    expect(alternator!.map(([, message]) => message)).toEqual(name!.map(([, message]) => message.replace("beta", "cycle")));
    expect(alternator![0]).toEqual(["4:12-4:17", "Expected ')' (to close '(' at column 6), got 'cycle'"]);
  });
});

test.each([
  ["alone in an `if` header", inFunction("if cycle | true | false end then s = 1 end")],
  ["after an operator", inFunction("if alpha and cycle | true | false end then s = 1 end")],
  ["before an operator", inFunction("if cycle | 1 | 2 end == 1 then s = 1 end")],
  ["in brackets", inFunction("if (cycle | true | false end) then s = 1 end")],
  ["alone in a story `if`", inScene("if cycle | true | false end then", "  Shown.", "end")],
  ["alone in an `if` value", inFunction("s = if cycle | true | false end then cycle | 1 | 2 end else 2")],
  ["as an argument", inFunction("alpha(cycle | 1 | 2 end)")],
  ["returned", inFunction("return cycle | 1 | 2 end")],
  ["in a string's braces", inFunction("s = \"a {cycle | 1 | 2 end} b\"")],
  ["word as a type", inFunction("local q: cycle | number = 1").concat("type cycle = string")],
  ["word as a name", inFunction("local cycle = 1", "s = cycle")],
  ["after a marked divert", inScene("if s > 0 then", "  & -> other", "end", "A {cycle | 1 | 2 end} b.").concat("scene other", "  Shown.", "end")],
  ["as a statement after a value", inFunction("s = s cycle | alpha(1) | alpha(2) end")],
])("an alternator %s is no error", (_, lines) => {
  expect(errorsIn(lines)).toEqual([]);
});
