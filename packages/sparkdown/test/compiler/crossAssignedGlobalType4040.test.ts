import { describe, expect, test } from "vitest";
import { MAIN_URI, programCompiler } from "../program/programHarness";
import { compileTyped } from "../typecheck/compiledTypes";
import { coded, reportText } from "../reportText";

const OTHER_URI = "inmemory:///other.sd";

const STRICT = "---\ntypecheck: strict\n---\n";

const scene = (...lines: string[]) => `scene start\n${lines.map((line) => `  ${line}\n`).join("")}end\n`;

const reported = async (text: string, others: Record<string, string> = {}): Promise<string[]> => {
  const { compiler } = programCompiler({ [MAIN_URI]: text, ...others });
  const { program } = await compileTyped(compiler, MAIN_URI);
  return (program.diagnostics?.[MAIN_URI] ?? []).map(
    ({ code, data, range: { start, end }, message }) =>
      `${start.line}:${start.character}-${end.line}:${end.character} ${reportText({ code, message, data })}`,
  );
};

const undeclared = (line: number, from: number, name: string) =>
  `${line}:${from}-${line}:${from + name.length} ${coded("unresolved-variable", { name })}`;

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
      [`1:17-1:20 ${coded("unresolved-path", { path: "t.z" })}`],
    ],
    ["a name read by a function inside its own assignment", scene("& y = math.abs((function() return y end)())"), []],
  ])("%s", async (_name, text, expected) => {
    expect(await reported(text)).toEqual(expected);
  });

  test.each([
    ["calls", scene("& y = math.abs(z)", "& z = math.abs(y)"), [undeclared(4, 17, "z"), unassigned(4, 4, "y")]],
    ["copies", scene("& y = z", "& z = y"), [undeclared(4, 8, "z"), unassigned(4, 4, "y")]],
    ["methods", scene("& y = z:upper()", "& z = y:upper()"), [undeclared(4, 8, "z"), unassigned(4, 4, "y")]],
    [
      "a field's method",
      scene("& y = t.z:upper()", "& t = { z = y:upper() }"),
      [`4:8-4:11 ${coded("unresolved-path", { path: "t.z" })}`, unassigned(4, 4, "y")],
    ],
    [
      "a call of a field",
      scene("& y = t.f(1)", "& t = { f = y(1) }"),
      [undeclared(4, 8, "t"), unassigned(4, 4, "y")],
    ],
    [
      "a local's method",
      scene("local q = z", "& y = q:upper()", "& z = y:upper()"),
      [undeclared(4, 12, "z"), unassigned(5, 4, "y")],
    ],
  ])("in strict mode through %s", async (_name, text, expected) => {
    expect(await reported(STRICT + text)).toEqual(expected);
  });
});

describe("names assigned from each other keep the types their values have", () => {
  test("a later use of another type is reported", async () => {
    expect(await reported(scene("& y = math.abs(z)", "& z = math.abs(y)", "& string.upper(y)", "& string.upper(z)"))).toEqual([
      undeclared(1, 17, "z"),
      "3:17-3:18 the function 'string.upper' expects to get a string as its 1st argument, but is being given a number",
      "4:17-4:18 the function 'string.upper' expects to get a string as its 1st argument, but is being given a number",
    ]);
  });

  const needsString = (line: number, name: string) =>
    `${line}:17-${line}:${17 + name.length} the function 'string.upper' expects to get a string as its 1st argument, but is being given a number`;

  const NO_LENGTH = "Operator '#' could not be applied to operand of type number; there is no corresponding overload for __len";

  const y = "& y = math.abs(z)";
  const z = "& z = math.abs(y)";

  test.each([
    ["an if block", ["if true then", y, z, "end"], [undeclared(2, 17, "z")]],
    ["two branches", ["if true then", y, "else", z, "end"], [undeclared(2, 17, "z")]],
    ["a loop", ["while true do", y, z, "end"], [undeclared(2, 17, "z")]],
    ["a local that copies the name", ["local q = z", "& y = math.abs(q)", z], [undeclared(1, 12, "z")]],
    ["a local's field", ["local t = { a = z }", "& y = math.abs(t.a)", z], [undeclared(1, 18, "z")]],
    ["a local's item", ["local t = { z }", "& y = math.abs(t[1])", z], [undeclared(1, 14, "z")]],
    ["a guard", ["if z then", y, "end", z], [undeclared(2, 17, "z"), undeclared(1, 5, "z")]],
  ])("a later use of another type is reported after %s", async (_name, lines, expected) => {
    const from = lines.length + 1;
    expect(await reported(scene(...lines, "& string.upper(y)", "& string.upper(z)"))).toEqual([
      ...expected,
      needsString(from, "y"),
      needsString(from + 1, "z"),
    ]);
  });

  const functions = "function f()\n  y = math.abs(z)\nend\nfunction g()\n  z = math.abs(y)\nend\n";

  test("a later use of another type is reported after two functions", async () => {
    expect(await reported(functions + scene("& f()", "& g()", "& string.upper(y)", "& string.upper(z)"))).toEqual([
      undeclared(1, 15, "z"),
      needsString(9, "y"),
      needsString(10, "z"),
    ]);
  });

  test("a use of another type in a function above the assignments is reported", async () => {
    const text = `function h()\n  return string.upper(z)\nend\n${functions}${scene("& f()", "& g()", "& h()")}`;
    expect(await reported(text)).toEqual([
      undeclared(1, 22, "z"),
      undeclared(4, 15, "z"),
      "1:22-1:23 the function 'string.upper' expects to get a string as its 1st argument, but is being given a number",
    ]);
  });

  test("an operator that cannot take the type assigned later is reported in strict mode", async () => {
    expect(await reported(STRICT + scene("& y = #z", "& z = -y"))).toEqual([
      undeclared(4, 9, "z"),
      unassigned(4, 4, "y"),
      `4:8-4:10 ${NO_LENGTH}`,
      "4:8-4:10 Expected type table, got 'number' instead",
      `5:8-5:10 ${NO_LENGTH}`,
    ]);
  });

  test("a read before the assignment, outside the names that wait on each other, is reported", async () => {
    expect(
      await reported(scene("& string.upper(w)", "& y = math.abs(z)", "& z = math.abs(y)", "& w = math.abs(y)")),
    ).toEqual([
      undeclared(1, 17, "w"),
      undeclared(2, 17, "z"),
      "1:17-1:18 the function 'string.upper' expects to get a string as its 1st argument, but is being given a number",
    ]);
  });

  test("a name read before its only assignment has the type assigned later", async () => {
    expect(await reported(scene("& y = math.abs(z)", '& z = "a"'))).toEqual([
      undeclared(1, 17, "z"),
      "1:17-1:18 the function 'math.abs' expects to get a number as its 1st argument, but is being given a string",
    ]);
  });

  test("function values that call each other keep their result types", async () => {
    const functions = [
      "function init()",
      "  f = function(n) return g(n) end",
      "  g = function(n) if n > 3 then return 1 else return f(n + 1) end end",
      "end",
      "",
    ].join("\n");
    expect(await reported(functions + scene("& init()", "& f(1)", "& string.upper(g(1))"))).toEqual([
      "7:17-7:21 the function 'string.upper' expects to get a string as its 1st argument, but is being given a number",
    ]);
  });

  test.each([
    ["nonstrict", ""],
    ["strict", STRICT],
  ])("stores of another script (%s)", async (_mode, header) => {
    const text = header + scene("& a = math.abs(b)", "& b = math.abs(a)");
    expect(await reported(text, { [OTHER_URI]: "store a = 1\nstore b = 2\n" })).toEqual([]);
  });
});
