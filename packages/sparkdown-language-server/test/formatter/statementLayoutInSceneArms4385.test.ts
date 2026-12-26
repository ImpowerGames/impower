import { describe, expect, test } from "vitest";
import { diagnoseDetailed } from "@impower/sparkdown/test/luau-conformance/diagnosticTestHarness";
import { formatSource } from "./formatSource";

const inScene = (...lines: string[]) => ["scene start", ...lines, "end", ""].join("\n");

const layoutWarnings = (source: string) =>
  diagnoseDetailed(source)
    .filter(({ code }) => code === "MultiLineStatement" || code === "SameLineStatement")
    .map(({ code, range }) => ({ code, range }));

const HEADS = [
  ["queue", "| ", "| "],
  ["match 1", "| 1 => ", "| other => "],
  ["queue", "|\n", "|\n"],
] as const;

describe("a statement in an arm of a scene's alternator, as the formatter lays it out", { timeout: 600_000 }, () => {
  describe.each(HEADS)("in the arms of `%s`, written `%s`", (head, first, second) => {
    test.each([
      ["call arguments", "& print(\n1\n)"],
      ["call arguments after the first", "& print(1,\n2)"],
      ["nested calls", "& print(\nprint(\n1\n)\n)"],
      ["a binary operation in a declaration", "& local a = (1 +\n2)\nShown {a}."],
      ["a table", "& local t = {\na = 1,\nb = 2,\n}\nShown {t.a}."],
      ["an alternator as a value", "& local v = (\ncycle\n| 1\n| 2\nend\n)\nShown {v}."],
      ["a call in an `&` block", "& if true then\nprint(\n1\n)\nend"],
      ["a call in a story block", "if true then\n& print(\n1\n)\nend"],
      ["a call in a function", "& local g = function()\nprint(\n1\n)\nend\n& g()"],
      ["a statement after a line of story", "Shown.\n& print(\n1\n)\nShown."],
    ])("%s gets no layout warning", (_name, statement) => {
      const formatted = formatSource(inScene(head, `${first}${statement}`, `${second}Two.`, "end"));
      expect(formatSource(formatted)).toBe(formatted);
      expect(layoutWarnings(formatted)).toEqual([]);
    });
  });

  test("a continuation at the `|` is warned", () => {
    expect(layoutWarnings(inScene("  queue", "    | & print(", "    1", "      )", "    | Two.", "  end"))).toEqual([
      { code: "MultiLineStatement", range: { start: { line: 3, character: 4 }, end: { line: 3, character: 5 } } },
    ]);
  });
});
