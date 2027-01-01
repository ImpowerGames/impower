import { describe, expect, test } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { MAIN_URI, programCompiler, programSession } from "../program/programHarness";
import { coded, reportText } from "../reportText";
import { duplicateIdentifierMessage } from "../../src/inkjs/compiler/Parser/ParsedHierarchy/DuplicateIdentifier";

const reports = (program: SparkProgram, severity: number): string[] =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .filter((d) => d.severity === severity)
    .map((d) => {
      const { start, end } = d.range;
      const message = reportText(d);
      return `${start.line}:${start.character}-${end.line}:${end.character} ${message}`;
    })
    .sort();

const errors = (program: SparkProgram): string[] => reports(program, 1);

const duplicate = (line: number, column: number, name: string, kind: string, firstLine: number) =>
  `${line}:${column}-${line}:${column + name.length} ${duplicateIdentifierMessage(name, kind, `line ${firstLine} of 'main'`)}`;

const TYPED = 'define color.x {\n  value = "#aa3322"\n}\n';
const PLAIN = "define x {\n  prop = 3\n}\n";
const STORE = "store x = 5\n";
const CONST = "const x = 7\n";
const SCENE = "scene x\n  Hi.\nend\n";
const FUNCTION = "function x()\n  return 1\nend\n";
const START = "scene start\n  Hi.\nend\n";
const BRANCH = "scene start\n  -> x\n  branch x\n    Hi.\n  end\nend\n";
const LABEL = "scene start\n  label x\n  Hi.\nend\n";
const CHOICE = "scene start\n  choose\n    + label x\n      Pick\n      Hi.\n  end\nend\n";
const LOCAL = "scene start\n  & local x = 4\n  Hi {x}.\nend\n";
const PARAMETER = `function f(x)\n  return x\nend\n${START}`;

describe.each([
  ["an unseeded", false],
  ["a seeded", true],
])("in %s compile", (_mode, seeded) => {
  const cold = (text: string) =>
    errors(
      programCompiler({ [MAIN_URI]: text }, { seedBuiltinsIntoStory: seeded }).compile().program,
    );

  const expectReports = (first: string, second: string, expected: string[]) => {
    const text = `${first}${second}`;
    expect(cold(text)).toEqual([...expected].sort());

    const session = programSession(first, (compiler) =>
      compiler.configure({ seedBuiltinsIntoStory: seeded }),
    );
    session.edit(first, text);
    expect(errors(session.program)).toEqual([...expected].sort());
    session.edit(text, `store above = 1\n${text}`);
    expect(errors(session.program)).toEqual(cold(session.text));
    expect(errors(session.program)).toHaveLength(expected.length);
    session.edit(second, "");
    expect(errors(session.program)).toEqual(cold(session.text));
    session.edit(first, `${first}${second}`);
    expect(errors(session.program)).toEqual(cold(session.text));
    expect(errors(session.program)).toHaveLength(expected.length);
  };

  test.each([
    ["store", `${STORE}${START}`],
    ["const", `${CONST}${START}`],
    ["branch", BRANCH],
    ["label", LABEL],
    ["choice label", CHOICE],
    ["local", LOCAL],
    ["parameter", PARAMETER],
  ])("a typed define and a %s of its bare name report nothing, in either order", (_kind, text) => {
    expectReports(TYPED, text, []);
    expectReports(text, TYPED, []);
  });

  test.each([
    ["branch", BRANCH, 2, 9],
    ["label", LABEL, 1, 8],
    ["choice", CHOICE, 2, 12],
  ])("a plain define and a %s of its name report once, on the second", (kind, text, line, column) => {
    expectReports(PLAIN, text, [duplicate(line + 3, column, "x", "define", 1)]);
    expectReports(text, PLAIN, [
      duplicate(text.split("\n").length - 1, 7, "x", kind, line + 1),
    ]);
  });

  test.each([
    ["two stores", STORE, `${STORE}${START}`, duplicate(1, 6, "x", "store", 1)],
    ["two consts", CONST, `${CONST}${START}`, duplicate(1, 6, "x", "const", 1)],
    ["a plain define and a store", PLAIN, `${STORE}${START}`, duplicate(3, 6, "x", "define", 1)],
    ["a plain define and a const", PLAIN, `${CONST}${START}`, duplicate(3, 6, "x", "define", 1)],
    ["a plain define and a scene", PLAIN, `${SCENE}${START}`, duplicate(3, 6, "x", "define", 1)],
    ["a plain define and a function", PLAIN, `${FUNCTION}${START}`, duplicate(3, 9, "x", "define", 1)],
  ])("%s report once, on the second", (_kinds, first, second, expected) => {
    expect(cold(`${first}${second}`)).toEqual([expected]);
  });

  test("two defines of one type report once, on the second", () => {
    expect(cold(`${TYPED}${TYPED}${START}`)).toEqual([
      `3:7-3:14 ${coded("redefinition", { definition: "color `x`", line: 1, form: "override color.x { … }" })}`,
    ]);
  });

  test("a typed define beside a plain define and a branch does not stand in for the plain one", () => {
    expect(cold(`${PLAIN}${TYPED}${BRANCH}`)).toEqual([duplicate(8, 9, "x", "define", 1)]);
    expect(cold(`${TYPED}${PLAIN}${BRANCH}`)).toEqual([duplicate(8, 9, "x", "define", 4)]);
  });

  test("a branch or a label and later declarations are each compared with the first", () => {
    expect(cold(`${PLAIN}${CONST}${LABEL}`)).toEqual([
      duplicate(3, 6, "x", "define", 1),
      duplicate(5, 8, "x", "define", 1),
    ]);
    expect(cold(`${BRANCH}${PLAIN}${STORE}`)).toEqual(
      [duplicate(6, 7, "x", "branch", 3), duplicate(9, 6, "x", "define", 7)].sort(),
    );
    expect(cold(`${PLAIN}${BRANCH}${SCENE}`)).toEqual([
      duplicate(5, 9, "x", "define", 1),
      duplicate(9, 6, "x", "define", 1),
    ]);
  });

  test("a define the script writes over a builtin type clashes with a label of its name", () => {
    const define = "define color {\n  prop = 3\n}\n";
    const label = "scene start\n  label color\n  Hi.\nend\n";
    const { program } = programCompiler({ [MAIN_URI]: define }, { seedBuiltinsIntoStory: seeded }).compile();
    expect(reports(program, 2)).toEqual([`0:7-0:12 ${coded("redefined-builtin", { definition: "`color`", form: "override color { … }" })}`]);
    expectReports(define, label, [duplicate(4, 8, "color", "define", 1)]);
    expectReports(label, define, [duplicate(4, 7, "color", "label", 2)]);
    expect(cold(label)).toEqual([]);
  });
});
