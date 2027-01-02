import { expect, test } from "vitest";
import { resolveFormattingConflicts } from "../../src/utils/providers/formatting/settleEdits";
import { getDocumentFormattingEdits } from "../../src/utils/providers/getDocumentFormattingEdits";
import { keptEdit, overlapDocument, overlappingMarks } from "./overlapHarness";

test("two overlapping edits that no rule settles fail", () => {
  const edits = [
    { ...keptEdit, type: "choice_mark" },
    { range: overlapDocument.range(4, 9), newText: " - ", type: "choice_mark" },
  ];
  expect(() => resolveFormattingConflicts(edits, overlapDocument)).toThrow(/overlap/);
});

test("a format that reaches an unsettled overlap fails", () => {
  expect(() =>
    getDocumentFormattingEdits(overlapDocument, undefined, overlappingMarks(), { tabSize: 2, insertSpaces: true }),
  ).toThrow(/overlap/);
});
