import { describe, expect, test } from "vitest";
import { MAIN_URI, programCompiler } from "../program/programHarness";

const OTHER_URI = "inmemory:///other.sd";

const STRICT = "---\ntypecheck: strict\n---\n";

const scene = (...lines: string[]) => `scene start\n${lines.map((line) => `  ${line}\n`).join("")}end\n`;

const reported = (text: string, others: Record<string, string> = {}): string[] =>
  (programCompiler({ [MAIN_URI]: text, ...others }).compile().program.diagnostics?.[MAIN_URI] ?? []).map(
    ({ range: { start, end }, message }) =>
      `${start.line}:${start.character}-${end.line}:${end.character} ${typeof message === "string" ? message : message.value}`,
  );

const undeclared = (line: number, from: number, name: string) =>
  `${line}:${from}-${line}:${from + name.length} Cannot find variable named \`${name}\``;

const unassigned = (line: number, from: number, name: string) =>
  `${line}:${from}-${line}:${from + name.length} Unknown global '${name}'; consider assigning to it first`;

describe("undeclared names assigned from each other are only reported as undeclared", () => {
  test.each([
    ["two names", scene("& y = math.abs(z)", "& z = math.abs(y)"), [undeclared(1, 17, "z")]],
    [
      "three names",
      scene("& a = math.abs(b)", "& b = math.abs(c)", "& c = math.abs(a)"),
      [undeclared(1, 17, "b"), undeclared(2, 17, "c")],
    ],
    [
      "two pairs of names",
      scene("& y = math.abs(z)", "& z = math.abs(y)", "& p = math.abs(q)", "& q = math.abs(p)"),
      [undeclared(1, 17, "z"), undeclared(3, 17, "q")],
    ],
    ["in a loop", scene("while true do", "  & y = math.abs(z)", "  & z = math.abs(y)", "end"), [undeclared(2, 19, "z")]],
    [
      "in two functions",
      `function f()\n  y = math.abs(z)\nend\nfunction g()\n  z = math.abs(y)\nend\n${scene("& f()", "& g()")}`,
      [undeclared(1, 15, "z")],
    ],
    [
      "as arguments of a nested call",
      scene("& y = math.abs(math.max(z, y))", "& z = math.max(y, z)"),
      [undeclared(1, 26, "z"), undeclared(1, 29, "y"), undeclared(2, 20, "z")],
    ],
    [
      "through a field",
      scene("& y = math.abs(t.z)", "& t = { z = math.abs(y) }"),
      ["1:17-1:20 Cannot find item or path named `t.z`"],
    ],
    ["a name read by a function inside its own assignment", scene("& y = math.abs((function() return y end)())"), []],
  ])("%s", (_name, text, expected) => {
    expect(reported(text)).toEqual(expected);
  });

  test.each([
    ["calls", scene("& y = math.abs(z)", "& z = math.abs(y)"), [undeclared(4, 17, "z"), unassigned(4, 4, "y")]],
    ["copies", scene("& y = z", "& z = y"), [undeclared(4, 8, "z"), unassigned(4, 4, "y")]],
    ["methods", scene("& y = z:upper()", "& z = y:upper()"), [undeclared(4, 8, "z"), unassigned(4, 4, "y")]],
    ["operators", scene("& y = #z", "& z = -y"), [undeclared(4, 9, "z"), unassigned(4, 4, "y")]],
  ])("in strict mode through %s", (_name, text, expected) => {
    expect(reported(STRICT + text)).toEqual(expected);
  });
});

describe("names assigned from each other keep the types their values have", () => {
  test("a later use of another type is reported", () => {
    expect(reported(scene("& y = math.abs(z)", "& z = math.abs(y)", "& string.upper(y)", "& string.upper(z)"))).toEqual([
      undeclared(1, 17, "z"),
      "3:17-3:18 the function 'string.upper' expects to get a string as its 1st argument, but is being given a number",
      "4:17-4:18 the function 'string.upper' expects to get a string as its 1st argument, but is being given a number",
    ]);
  });

  test("a read before the assignment, outside the names that wait on each other, is reported", () => {
    expect(
      reported(scene("& string.upper(w)", "& y = math.abs(z)", "& z = math.abs(y)", "& w = math.abs(y)")),
    ).toEqual([
      undeclared(1, 17, "w"),
      undeclared(2, 17, "z"),
      "1:17-1:18 the function 'string.upper' expects to get a string as its 1st argument, but is being given a number",
    ]);
  });

  test("a name read before its only assignment has the type assigned later", () => {
    expect(reported(scene("& y = math.abs(z)", '& z = "a"'))).toEqual([
      undeclared(1, 17, "z"),
      "1:17-1:18 the function 'math.abs' expects to get a number as its 1st argument, but is being given a string",
    ]);
  });

  test("function values that call each other keep their result types", () => {
    const functions = [
      "function init()",
      "  f = function(n) return g(n) end",
      "  g = function(n) if n > 3 then return 1 else return f(n + 1) end end",
      "end",
      "",
    ].join("\n");
    expect(reported(functions + scene("& init()", "& f(1)", "& string.upper(g(1))"))).toEqual([
      "7:17-7:21 the function 'string.upper' expects to get a string as its 1st argument, but is being given a number",
    ]);
  });

  test.each([
    ["nonstrict", ""],
    ["strict", STRICT],
  ])("stores of another script (%s)", (_mode, header) => {
    const text = header + scene("& a = math.abs(b)", "& b = math.abs(a)");
    expect(reported(text, { [OTHER_URI]: "store a = 1\nstore b = 2\n" })).toEqual([]);
  });
});
