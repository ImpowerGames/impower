import { SparkdownDocument } from "@impower/sparkdown/src/compiler/classes/SparkdownDocument";
import { describe, expect, it } from "vitest";
import { editedLines } from "../../../src/main/utils/editedLines";

const change = (from: [number, number], to: [number, number], text: string) => ({
  range: {
    start: { line: from[0], character: from[1] },
    end: { line: to[0], character: to[1] },
  },
  text,
});

const of = (changes: Parameters<typeof editedLines>[1]) => {
  const document = new SparkdownDocument("file:///a.sd", "sparkdown", 4, "zero\none\ntwo\nthree\nfour\n");
  const lines = editedLines(document, changes);
  expect(document.getText()).toBe("zero\none\ntwo\nthree\nfour\n");
  expect(document.version).toBe(4);
  return lines;
};

describe("editedLines (#3499)", () => {
  it("reads the whole line an edit inside it leaves", () => {
    expect(of([change([1, 1], [1, 2], "NN")])).toEqual(["oNNe"]);
  });

  it("reads every line an insertion writes, and the one line a removal joins", () => {
    expect(of([change([1, 3], [1, 3], "!\nnew\nx")])).toEqual(["one!", "new", "x"]);
    expect(of([change([1, 1], [3, 2], "")])).toEqual(["oree"]);
  });

  it("follows earlier lines through the changes after them", () => {
    expect(of([change([3, 0], [3, 5], "THREE"), change([0, 0], [0, 0], "a\nb\n")])).toEqual([
      "a",
      "b",
      "zero",
      "THREE",
    ]);
    expect(of([change([3, 0], [3, 5], "THREE"), change([2, 3], [3, 0], "")])).toEqual(["twoTHREE"]);
  });

  it("reads nothing from a change that replaces the whole document", () => {
    expect(of([{ text: "[[show portrait ava]]" }])).toEqual([]);
  });
});
