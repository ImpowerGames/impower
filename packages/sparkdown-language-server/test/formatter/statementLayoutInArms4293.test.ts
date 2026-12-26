import { describe, expect, test } from "vitest";
import { diagnoseDetailed } from "@impower/sparkdown/test/luau-conformance/diagnosticTestHarness";
import { formatSource } from "./formatSource";

const inFunction = (...lines: string[]) => ["function f(x, o)", ...lines, "end", "", "scene start", "  Got {f(1, 2)}.", "end", ""].join("\n");

const found = (source: string) => diagnoseDetailed(source).map(({ code, message, range }) => ({ code, message, range }));

const HEADS = [
  ["queue", "| ", "| "],
  ["match x", "| 1 => ", "| other => "],
  ["queue", "|\n", "|\n"],
] as const;

describe("a statement on its arm's `|` line is measured against the `|`", { timeout: 600_000 }, () => {
  describe.each(HEADS)("in the arms of `%s`, written `%s`", (head, first, second) => {
    test.each([
      ["call arguments", "display(\n1\n)"],
      ["call arguments after the first", "display(1,\n2)"],
      ["nested calls", "display(\ndisplay(\n1\n)\n)"],
      ["a chained method call", "o:g(\n1\n):h(\n2\n)"],
      ["a binary operation in a declaration", "local a = (1 +\n2)\ndisplay(a)"],
      ["a call in a block", "if x then\ndisplay(\n1\n)\nend"],
      ["a call in a function", "local g = function()\ndisplay(\n1\n)\nend\ng()"],
    ])("the formatter's layout of %s gives no warning", (_name, statement) => {
      const formatted = formatSource(inFunction(head, `${first}${statement}`, `${second}display(3)`, "end"));
      expect(formatSource(formatted)).toBe(formatted);
      expect(found(formatted)).toEqual([]);
    });
  });

  test("a continuation at the `|` is warned", () => {
    expect(found(inFunction("  queue", "    | display(", "    1", "      )", "    | 2", "  end"))).toEqual([{
      code: "MultiLineStatement",
      message: "Statement spans multiple lines; use indentation to silence",
      range: { start: { line: 3, character: 4 }, end: { line: 3, character: 5 } },
    }]);
  });
});
