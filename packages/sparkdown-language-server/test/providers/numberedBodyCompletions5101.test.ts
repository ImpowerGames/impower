import { expect, test } from "vitest";
import { typedDocument } from "./typedCompletionHarness";

const KIND = `define tool {
  [1] { cost = 1, e { f = 1 } }
  b = 2
}

`;

const labelsIn = async (...body: string[]) => (await (await typedDocument(`${KIND}define tool.saw {\n${body.map((line) => `  ${line}\n`).join("")}}\n`)).at("1")).labels;

test.each<[string, string[], string[]]>([
  ["a block", ["[1] {", "  @1", "}"], ["cost", "e", "declare"]],
  ["a table", ["[1] = { @1 }"], ["cost", "e"]],
  ["a block inside it", ["[1] {", "  e {", "    @1", "  }", "}"], ["f", "declare"]],
])("the names of a numbered value in a definition's own body are the kind's under that number: %s (I-4856)", async (_, body, names) => {
  expect(await labelsIn(...body)).toEqual(names);
});
