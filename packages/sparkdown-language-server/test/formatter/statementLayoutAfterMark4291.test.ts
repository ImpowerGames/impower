import { describe, expect, test } from "vitest";
import { diagnoseDetailed } from "@impower/sparkdown/test/luau-conformance/diagnosticTestHarness";
import { formatSource } from "./formatSource";

const inScene = (...lines: string[]) => ["scene main", ...lines, "end", ""].join("\n");

const errors = (source: string) =>
  diagnoseDetailed(source).filter((d) => d.severity === 1).map((d) => d.message);

const layoutWarnings = (source: string) =>
  diagnoseDetailed(source)
    .filter((d) => d.code === "MultiLineStatement")
    .map((d) => ({ message: d.message, range: d.range }));

describe("a continuation of an `&` statement is measured against its mark", { timeout: 600_000 }, () => {
  test("the formatter's layout of an alternator value is not warned", () => {
    const formatted = [
      "  & local x = (",
      "    queue",
      "      | 1",
      "      | known()",
      "    end",
      "  )",
    ];
    const source = inScene(...formatted);
    expect(formatSource(source)).toBe(source);
    expect(errors(source)).toEqual([]);
    expect(layoutWarnings(source)).toEqual([]);
  });

  test.each([
    ["call arguments", ["& local x = f(", "1,", "2", ")"]],
    ["call arguments after the first", ["& local x = f(1,", "2)"]],
    ["a parenthesised value", ["& local x = (", "1", ")"]],
    ["a binary operation", ["& local x = (1 +", "2)"]],
    ["a binary operation led by its operator", ["& local x = (", "a", "+ b", ")"]],
    ["a function", ["& local x = function()", "return f(", "1", ")", "end"]],
    ["a function argument", ["& f(", "function()", "return 1", "end", ")"]],
    ["a chained method call", ["& local x = o:g(", "1", "):h(", "2", ")"]],
    ["a chained method call led by its colon", ["& local x = (", "o", ":g(1)", ":h(2)", ")"]],
    ["an alternator", ["& local x = (", "queue", "| 1", "| f()", "end", ")"]],
    ["an alternator with a statement in an arm", ["& local x = (", "queue", "| local y = known()", "y", "| known()", "end", ")"]],
    ["an alternator argument", ["& f(", "queue", "| 1", "| 2", "end", ")"]],
    ["an assignment", ["& x = f(", "1", ")"]],
    ["a compound assignment", ["& x += (", "1", ")"]],
    ["a bare call", ["& f(", "1,", "2", ")"]],
    ["nested calls", ["& f(", "f(", "1", ")", ")"]],
  ])("formatting then linting %s gives no warning", (_name, lines) => {
    const formatted = formatSource(inScene(...lines));
    expect(formatSource(formatted)).toBe(formatted);
    expect(errors(formatted)).toEqual([]);
    expect(layoutWarnings(formatted)).toEqual([]);
  });

  test("a top-level store with a mark is not warned in the formatter's layout", () => {
    const source = "& store x = math.max(\n  1,\n  2\n)\n";
    expect(formatSource(source)).toBe(source);
    expect(errors(source)).toEqual([]);
    expect(layoutWarnings(source)).toEqual([]);
  });

  test.each([
    ["at the mark", "  ", 2],
    ["left of the mark", " ", 1],
  ])("a continuation %s is warned", (_name, indent, character) => {
    expect(layoutWarnings(inScene("  & f(", `${indent}1`, "  )"))).toEqual([{
      message: "Statement spans multiple lines; use indentation to silence",
      range: { start: { line: 2, character }, end: { line: 2, character: character + 1 } },
    }]);
  });

  test("a continuation one column right of the mark is not warned", () => {
    expect(layoutWarnings(inScene("  & f(", "   1", "  )"))).toEqual([]);
  });

  test("a second marked statement on the line is measured against its own mark, so the formatter's layout is warned", () => {
    const source = inScene("  & x = 1 & f(", "    1", "  )");
    expect(formatSource(source)).toBe(source);
    expect(layoutWarnings(source).map((d) => d.range?.start)).toEqual([{ line: 2, character: 4 }]);
    const ownLine = inScene("  & x = 1", "  & f(", "    1", "  )");
    expect(formatSource(ownLine)).toBe(ownLine);
    expect(layoutWarnings(ownLine)).toEqual([]);
  });

  test("a statement without a mark is measured against itself", () => {
    const unmarked = (indent: string) => inScene("  local x = f(", `${indent}1`, "  )");
    expect(layoutWarnings(unmarked("  ")).map((d) => d.range?.start)).toEqual([{ line: 2, character: 2 }]);
    expect(layoutWarnings(unmarked("   "))).toEqual([]);
  });

  test("a statement inside a marked function is measured against itself", () => {
    const source = inScene("  & local x = function()", "      f(", "    1", "      )", "  end");
    expect(layoutWarnings(source).map((d) => d.range?.start)).toEqual([{ line: 3, character: 4 }]);
  });
});
