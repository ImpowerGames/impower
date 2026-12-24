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

describe.each([
  ["nonstrict", ""],
  ["strict", STRICT],
])("a store assigned from its own value in a scene has the store's type (%s)", (_mode, header) => {
  test.each([
    ["a number", "store x = -2\n", ["& x = math.abs(x)"]],
    ["a string", 'store s = "a"\n', ["& s = string.upper(s)"]],
    ["an annotated store", "store x: number = -2\n", ["& x = math.abs(x)"]],
    ["twice", "store x = -2\n", ["& x = math.abs(x)", "& x = math.max(x, 2)"]],
    ["in an if block", "store x = -2\n", ["if x < 0 then", "  & x = math.abs(x)", "end"]],
    ["two stores read by each other", "store a = 1\nstore b = 2\n", ["& a = math.abs(b)", "& b = math.abs(a)"]],
  ])("%s", (_name, stores, lines) => {
    expect(reported(header + stores + scene(...lines))).toEqual([]);
  });

  test("a store of another script", () => {
    expect(reported(header + scene("& x = math.abs(x)"), { [OTHER_URI]: "store x = -2\n" })).toEqual([]);
  });
});

test("a store whose value is no number is still reported as an argument that needs one", () => {
  expect(reported(`store s = "a"\n${scene("& s = math.abs(s)")}`)).toEqual([
    "2:17-2:18 the function 'math.abs' expects to get a number as its 1st argument, but is being given a string",
  ]);
});

test("a name nothing declares, assigned from its own value, is reported once", () => {
  expect(reported(scene("& y = math.abs(y)"))).toEqual(["1:17-1:18 Cannot find variable named `y`"]);
});

describe.each([
  ["nonstrict", "", 0],
  ["strict", STRICT, 3],
])("a builtin global assigned a value of another type is only reported as overwritten (%s)", (_mode, header, line) => {
  test.each([
    ["math", "math = {}"],
    ["print", "print = 5"],
  ])("%s", (name, assignment) => {
    const warning = (at: number, from: number) =>
      `${at}:${from}-${at}:${from + name.length} Built-in global '${name}' is overwritten here; consider using a local or changing the name`;
    expect(reported(header + scene(`& ${assignment}`))).toEqual([warning(line + 1, 4)]);
    expect(reported(`${header}function f()\n  ${assignment}\nend\n${scene("& f()")}`)).toEqual([warning(line + 1, 2)]);
  });
});
