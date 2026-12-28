import { describe, expect, test } from "vitest";
import { compareNodes } from "../../../../definitions/scripts/compare-readings/nodeDifferences";

const BEFORE = ["0-9 Escape", "0-1 Escape_c1", "1-9 Escape_c2", "1-9 Word"];

describe("compare-readings.mjs compares the nodes of two trees (I-4059)", () => {
  test("a rule's node where the other tree has a numbered group's is set aside, in both directions", () => {
    const after = ["0-9 Escape", "0-1 Escape_c1", "0-1 EscapeMark", "1-9 Word"];
    expect(compareNodes(BEFORE, after)).toEqual({ namedNow: ["EscapeMark"], namedBefore: [], first: null });
    expect(compareNodes(after, BEFORE)).toEqual({ namedNow: [], namedBefore: ["EscapeMark"], first: null });
  });

  test("a numbered group stands for one node only", () => {
    const after = [...BEFORE, "0-1 EscapeMark", "0-1 Other"];
    expect(compareNodes(BEFORE, after)).toEqual({ namedNow: ["EscapeMark"], namedBefore: [], first: { base: undefined, now: "0-1 Other" } });
  });

  test("a new name at a place without a numbered group, a renamed rule and a lost node are differences", () => {
    expect(compareNodes(BEFORE, [...BEFORE, "2-3 EscapeMark"]).first).toEqual({ base: undefined, now: "2-3 EscapeMark" });
    expect(compareNodes(["0-9 Escape"], ["0-9 Escapes"]).first).toEqual({ base: "0-9 Escape", now: "0-9 Escapes" });
    expect(compareNodes(["0-9 Escape", "1-9 Word"], ["0-9 Escape"]).first).toEqual({ base: "1-9 Word", now: undefined });
  });

  test("two nodes of one place that change their order are a difference, and numbered groups alone are none", () => {
    expect(compareNodes(["0-9 A", "0-9 B"], ["0-9 B", "0-9 A"]).first).toEqual({ base: "0-9 A", now: "0-9 B" });
    expect(compareNodes(BEFORE, ["0-9 Escape", "1-9 Word"]).first).toBeNull();
  });
});
