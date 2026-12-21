import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import { TreeFragment } from "@lezer/common";
import { describe, expect, test } from "vitest";
import { SparkdownDocument } from "../../src/compiler/documents/SparkdownDocument";
import { getParser } from "../compiler/grammarSnapshot";
import {
  FINISH_KEYWORD_PAST_A_SLICE,
  LATER_OPERAND_EDITS,
  SPLIT_KEYWORD_IN_FUNCTION,
} from "./editCases";
import { applyEdit, editAndReparse } from "./incremental";

describe("incremental reparse of an operator whose operand is read from a later line", () => {
  test.each(LATER_OPERAND_EDITS)("$name", ({ source, edit }) => {
    const r = editAndReparse(source, edit(source));
    expect(r.identical, r.diff).toBe(true);
  });

  test("split the keyword inside a function body", () => {
    const parser = getParser();
    const source = SPLIT_KEYWORD_IN_FUNCTION.source;
    const [typeAfterReturn, split] = SPLIT_KEYWORD_IN_FUNCTION.steps;
    const first = typeAfterReturn!(source);
    const edited = applyEdit(source, first);
    const tree = parser.parse(
      edited,
      TreeFragment.applyChanges(TreeFragment.addTree(parser.parse(source)), [
        { fromA: first.from, toA: first.to, fromB: first.from, toB: first.from + first.insert.length },
      ]),
    );
    const second = split!(edited);
    const final = applyEdit(edited, second);
    const incremental = parser.parse(
      final,
      TreeFragment.applyChanges(TreeFragment.addTree(tree), [
        { fromA: second.from, toA: second.to, fromB: second.from, toB: second.from + second.insert.length },
      ]),
    );
    expect(printTree(incremental, final)).toBe(printTree(parser.parse(final), final));
  });

  test("finish a keyword after the operator's line ends a slice of the document", () => {
    const parser = getParser();
    const before = FINISH_KEYWORD_PAST_A_SLICE.source;
    const edit = FINISH_KEYWORD_PAST_A_SLICE.steps[0]!(before);
    const after = applyEdit(before, edit);
    const document = (text: string) => new SparkdownDocument("inmemory:///main.sd", "sparkdown", 1, text);
    const incremental = parser.parse(
      document(after),
      TreeFragment.applyChanges(TreeFragment.addTree(parser.parse(document(before))), [
        { fromA: edit.from, toA: edit.to, fromB: edit.from, toB: edit.from + edit.insert.length },
      ]),
    );
    expect(printTree(incremental, after)).toBe(printTree(parser.parse(document(after)), after));
  });
});
