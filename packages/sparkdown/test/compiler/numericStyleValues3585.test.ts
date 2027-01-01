import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { coded, reportText } from "../reportText";

const URI = "file:///project/main.sd";
const STORY = "scene start\n  A coin.\nend\n\n";

const DEFINITIONS = {
  schemas: {
    style: { $schema: { opacity: [1, 0, 1], text_align: ["left", "center"] } },
  },
  optionals: {
    style: { $optional: { opacity: 1, text_align: "left" } },
  },
};

function compile(source: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    definitions: DEFINITIONS,
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: STORY + source, version: 1, languageId: "sparkdown" },
    ],
  } as never);
  return compiler.compile({ textDocument: { uri: URI } } as never).program;
}

const typeErrors = (program: SparkProgram) =>
  (program.diagnostics?.[URI] ?? [])
    .map(({ code, data, message, range }) => ({
      message: reportText({ code, message, data }),
      line: range.start.line,
    }))
    .filter(({ message }) => message.startsWith("property-type"));

describe("a number property in a define style body accepts a number or a string holding one", () => {
  test.each([
    ["a number", "1"],
    ["a fraction", "0.5"],
    ["a string holding a number", '"1"'],
    ["a string holding a fraction", '"0.5"'],
  ])("%s reports nothing", (_, value) => {
    const program = compile(`define style.box {\n  opacity = ${value}\n}\n`);
    expect(typeErrors(program)).toEqual([]);
  });

  test.each([
    ["a word", '"high"'],
    ["an empty string", '""'],
    ["a number followed by a unit", '"1px"'],
  ])("%s still reports on its line", (_, value) => {
    const program = compile(`define style.box {\n  opacity = ${value}\n}\n`);
    expect(typeErrors(program)).toEqual([{ message: coded("property-type", { type: "string", type_expected: "number" }), line: 5 }]);
  });

  test("a string property given a word reports nothing", () => {
    const program = compile(`define style.box {\n  text_align = "center"\n}\n`);
    expect(typeErrors(program)).toEqual([]);
  });
});
