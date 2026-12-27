import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import { TreeFragment } from "@lezer/common";
import { describe, expect, test } from "vitest";
import { SparkdownDocument } from "../../src/compiler/documents/SparkdownDocument";
import { getParser } from "../compiler/grammarSnapshot";
import { parityEditor } from "../program/coldParity";
import { READ_PAST_LINE_CASES } from "./editCases";
import { applyEdit, type Edit } from "./incremental";

const change = (edit: Edit) => ({
  fromA: edit.from,
  toA: edit.to,
  fromB: edit.from,
  toB: edit.from + edit.insert.length,
});

const editInTurn = (
  read: (text: string) => string | SparkdownDocument,
  source: string,
  edits: readonly ((text: string) => Edit)[],
) => {
  const parser = getParser();
  let text = source;
  let tree = parser.parse(read(text));
  for (const makeEdit of edits) {
    const edit = makeEdit(text);
    text = applyEdit(text, edit);
    tree = parser.parse(read(text), TreeFragment.applyChanges(TreeFragment.addTree(tree), [change(edit)]));
  }
  return { text, tree, cold: parser.parse(read(text)) };
};

const fromString = (text: string) => text;
const fromDocument = (text: string) => new SparkdownDocument("inmemory:///main.sd", "sparkdown", 1, text);

describe("incremental reparse of a pattern that reads on past its line", () => {
  describe.each([
    ["a string", fromString],
    ["the compiler's document", fromDocument],
  ] as const)("parsed from %s", (_input, read) => {
    test.each(READ_PAST_LINE_CASES)("$name", ({ source, steps }) => {
      const { text, tree, cold } = editInTurn(read, source, steps);
      expect(printTree(tree, text)).toBe(printTree(cold, text));
    });
  });

  test.each(READ_PAST_LINE_CASES)("compiles as a cold compile does: $name", ({ source, steps }) => {
    const editor = parityEditor(source);
    for (const step of steps) editor.edit([step(editor.text)]);
  });
});
