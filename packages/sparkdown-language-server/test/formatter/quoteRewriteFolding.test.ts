import { expect, test } from "vitest";
import { applyTextEdits } from "../../src/utils/providers/getFormatDirtyRange";
import { editsOf, readSource } from "./formatSource";

function formatted(source: string): { text: string; starts: number[] } {
  const script = readSource(source);
  const edits = editsOf(script);
  return {
    text: applyTextEdits(script.document, edits),
    starts: edits.map(({ range }) => script.document.offsetAt(range.start)),
  };
}

test("the spaces between two strings in single quotes are settled with their new quotes", () => {
  expect(formatted("local s = 'x'  .. 'y'\n").text).toBe('local s = "x" .. "y"\n');
});

test("a string keeps its own spaces when its quotes change", () => {
  expect(formatted("local s = 'x  ,y'\n").text).toBe('local s = "x  ,y"\n');
});

test("the spaces away from a string are settled on their own, in order", () => {
  const { text, starts } = formatted("local  s = 'y'  \n");
  expect(text).toBe('local s = "y"\n');
  expect(starts).toEqual([5, 11]);
});
