import { describe, expect, test } from "vitest";
import { programCompiler } from "../program/programHarness";
import { reportText } from "../reportText";

const MAIN = "inmemory:///main.sd";

const OPTIONALS = { typewriter: { $optional: { $type: "typewriter", $name: "$optional", start_after: "resize" } } };

const WARNING =
  "`start_after` should be `resize`, where the text waits for its box to have its size, `motion`, where it waits until nothing in its box is moving, or `nothing`, where it starts with the line";

const compile = (text: string) => {
  const { program } = programCompiler({ [MAIN]: `${text}\nscene start\n  Hello.\nend\n` }, { definitions: { optionals: OPTIONALS } }).compile(MAIN);
  const found = Object.values(program.diagnostics ?? {})
    .flat()
    .map(({ code, data, message, severity, range }) => ({ message: reportText({ code, message, data }), severity, line: range.start.line }));
  return { program, found };
};

describe("start_after in a typewriter (I-3801)", () => {
  test.each(["resize", "motion", "nothing"])("takes %s and keeps it", (value) => {
    const { program, found } = compile(`define typewriter.left {\n  start_after = "${value}"\n}\n`);
    expect(found).toEqual([]);
    expect(program.context?.["typewriter"]?.["left"]).toMatchObject({ start_after: value });
  });

  test.each([
    ["define typewriter.left {\n  start_after = \"later\"\n}\n", 1],
    ["define typewriter.left { letter_pause = 0, start_after = \"later\" }\n", 0],
    ["override typewriter.dialogue {\n  start_after = \"Motion\"\n}\n", 1],
    ["override typewriter {\n  start_after = \"later\"\n}\n", 1],
  ])("warns about another value in %j", (text, line) => {
    expect(compile(text).found).toEqual([{ message: WARNING, severity: 2, line }]);
  });

  test.each(['""', "0"])("warns about %s", (value) => {
    expect(compile(`define typewriter.left {\n  start_after = ${value}\n}\n`).found).toContainEqual({ message: WARNING, severity: 2, line: 1 });
  });

  test("says nothing about a constant that holds one of its values", () => {
    expect(compile('const MODE = "motion"\n\ndefine typewriter.left {\n  start_after = MODE\n}\n').found).toEqual([]);
  });

  test("reports a value without its quotes once, as the unknown variable it reads as", () => {
    const { found } = compile("define typewriter.left {\n  start_after = motion\n}\n");
    expect(found).toEqual([expect.objectContaining({ message: expect.stringMatching(/^unresolved-variable /), line: 1 })]);
  });

  test("the same field of another kind is left alone", () => {
    expect(compile('define gauge {\n  start_after = "later"\n}\n').found).toEqual([]);
  });
});
