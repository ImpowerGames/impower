import { describe, expect, test } from "vitest";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import { compileScript } from "../program/programHarness";
import { coded, reportText } from "../reportText";

const errorsOf = (...lines: string[]): string[] => {
  const { program } = compileScript([...lines, ""].join("\n"));
  return Object.values(program.diagnostics ?? {})
    .flat()
    .filter(({ severity }) => severity === DiagnosticSeverity.Error)
    .map((diagnostic) => `${diagnostic.range.start.line}:${diagnostic.range.start.character}-${diagnostic.range.end.character} ${reportText(diagnostic)}`)
    .sort();
};

const inFunction = (...body: string[]) => ["function f(x)", ...body.map((line) => `  ${line}`), "end", "scene start", "  Value {f(1)}.", "end"];

describe("a closer that closes nothing gets one error at its own place (I-1474)", () => {
  test.each([
    ["store s = cycle | x) | 3 end", 19, ")"],
    ["store s = cycle | ) | 3 end", 18, ")"],
    ["store s = cycle | x] | 3 end", 19, "]"],
    ["store s = cycle | x} | 3 end", 19, "}"],
    ["store s = cycle | 3 | x) end", 23, ")"],
    ["store s = cycle | x) | 3", 19, ")"],
    ["store s = cycle | x)", 19, ")"],
  ])("%s", (line, column, closer) => {
    expect(errorsOf("store x = 1", line, "scene start", "  After.", "end")).toEqual([`1:${column}-${column + 1} Expected identifier when parsing expression, got '${closer}'`]);
  });

  test.each<[line: string, closers: [column: number, closer: string][]]>([
    ["store s = cycle | x] | 3} | 4 end", [[19, "]"], [24, "}"]]],
    ["store s = cycle | x} | {3} | 4} | 5 end", [[19, "}"], [30, "}"]]],
    ["store s = cycle | (x)} | 3) | 4] | 5 end", [[21, "}"], [26, ")"], [31, "]"]]],
  ])("each on a line that holds several: %s", (line, closers) => {
    expect(errorsOf("store x = 1", line, "scene start", "  After.", "end")).toEqual(
      closers.map(([column, closer]) => `1:${column}-${column + 1} Expected identifier when parsing expression, got '${closer}'`),
    );
  });

  test.each([
    ["return cycle | 1) | 3 end", 18, ")"],
    ["return tostring(cycle | 1] | 3 end)", 27, "]"],
    ["return ({ cycle | 1) | 3 end })[1]", 21, ")"],
    ["return tostring(cycle | 1] | 3)", 27, "]"],
    ["return tostring(cycle | 1} | 3)", 27, "}"],
    ["return (cycle | x} | 3)", 19, "}"],
    ["return (cycle | 1]] | 3)", 19, "]"],
    ["return { cycle | 1]] | 3 end }", 20, "]"],
    ["return { cycle | x) | 3 }", 20, ")"],
    ["return cycle | x[(1)] | x) | 3 end", 27, ")"],
    ["return cycle | x[(1)] | x] | 3 end", 27, "]"],
    ["return cycle | x[{1}] | x} | 3 end", 27, "}"],
    ["local y = x[(1)] + cycle | x) | 3 end", 30, ")"],
    ['return cycle | x[{"a"}] | x} | 3 end', 29, "}"],
    ['return cycle | x[{k = "v"}] | x} | 3 end', 33, "}"],
    ["return tostring(cycle | tostring({ a = 1 }) | x] | 3)", 49, "]"],
    ["return cycle | ')' | 1) | 3 end", 24, ")"],
    ["const y = cycle | 1) | 3 end", 21, ")"],
    ["return { cycle | 1]) | 3 }", 20, "]"],
  ])("in a function: %s", (line, column, closer) => {
    expect(errorsOf(...inFunction(line))).toEqual([`1:${column}-${column + 1} Expected the end of the expression, got '${closer}'`]);
  });

  test.each([
    ["an opening bracket in a string before it", ["return cycle | '(' | 1) | 3 end"]],
    ["the close of a long string before it", ["return cycle | [[a]] | 1) | 3 end"]],
    ["an escaped quote before it", ["return cycle | '\\'' | 1) | 3 end"]],
    ["an alternator that begins its line", ["cycle | tostring(1)) | tostring(2) end"]],
  ])("is reported at its place where the line doesn't prove that it closes nothing: %s", (_, body) => {
    const line = body[0]!;
    const column = line.indexOf(") |") + 2;
    expect(errorsOf(...inFunction(...body))[0]).toMatch(new RegExp(`^1:${column}-${column + 1} .* got '\\)'$`));
  });

  test("on a scene's `&` line and in braces", () => {
    expect(errorsOf("scene start", "  & local y = cycle | 1) | 3 end", "  Value {y}.", "end")).toEqual(["1:23-24 Expected identifier when parsing expression, got ')'"]);
    expect(errorsOf("scene start", "  Value {cycle | 1) | 3 end}.", "end")).toEqual(["1:18-19 Expected the end of the expression, got ')'"]);
  });
});

describe("a mistake in an option's `if` expression is reported alone (I-1465)", () => {
  test("a missing condition", () => {
    expect(errorsOf("scene start", "  Hello {cycle | if then 1 else 2 | 3 end}.", "end")).toEqual(["1:20-24 Expected identifier when parsing expression, got 'then'"]);
  });

  test("a missing `else`", () => {
    expect(errorsOf(...inFunction("return cycle | if x then 1 | 2 end"))).toEqual(["1:29-30 Expected 'else' when parsing if then else expression, got '|'"]);
  });
});

test("a `;` that separates nothing is Luau's error, in an option as outside one (I-4301)", () => {
  const message = "Expected identifier when parsing expression, got ';'";
  expect(errorsOf(...inFunction("return cycle | ; 5 | 2 end"))).toEqual([`1:17-18 ${message}`]);
  expect(errorsOf(...inFunction("return cycle | 5;; | 2 end"))).toEqual([`1:19-20 ${message}`]);
  expect(errorsOf(...inFunction("; return 5"))).toEqual([`1:2-3 ${message}`]);
});

describe("a `break` or `continue` in an option on a scene's `&` line is checked as in a function (I-4303)", () => {
  const outside = (keyword: string) => `${keyword} statement must be inside a loop`;

  test("outside any loop", () => {
    expect(errorsOf("scene start", "  & cycle | break | continue end", "  After.", "end")).toEqual([`1:12-17 ${outside("break")}`, `1:20-28 ${outside("continue")}`]);
    expect(errorsOf("scene start", "  & local y = cycle | continue 1 | 2 end", "  Value {y}.", "end")).toEqual([`1:22-30 ${outside("continue")}`]);
  });

  test("in an alternator that is part of a value", () => {
    expect(errorsOf("scene start", "  for i = 1, 3 do", '    & local y = "p" .. (cycle | break end)', "  end", "end")).toEqual([
      `2:32-37 ${coded("exit-from-valued-arm", { keyword: "break" })}`,
    ]);
  });

  test("`continue` that is assigned or read as a member is a name", () => {
    expect(errorsOf("store continue = 1", "scene start", "  & cycle | continue = 2 | continue.x = 3 end", "  After.", "end")).toEqual([]);
  });
});
