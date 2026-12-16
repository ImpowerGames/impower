import { describe, expect, test } from "vitest";
import { diagnoseDetailed } from "./diagnosticTestHarness";

const malformed = (source: string) =>
  diagnoseDetailed(source).filter((d) => d.message.includes("malformed escape"));

describe("a malformed escape in a string is reported once", () => {
  test("in a define value, on the escape itself", () => {
    const found = malformed('define style.card with\n  padding = "a\\x"\nend\n');
    expect(found.map((d) => d.range)).toEqual([
      { start: { line: 1, character: 14 }, end: { line: 1, character: 16 } },
    ]);
  });

  test("in a function body", () => {
    expect(malformed('function run()\nreturn "a\\x"\nend\n')).toHaveLength(1);
  });

  test("two strings with bad escapes each keep their own report", () => {
    const found = malformed('define style.card with\n  padding = "a\\x"\n  margin = "\\u"\nend\n');
    expect(found.map((d) => d.range?.start.line)).toEqual([1, 2]);
  });
});
