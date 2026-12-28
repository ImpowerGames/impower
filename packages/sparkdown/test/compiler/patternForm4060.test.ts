import { describe, expect, test } from "vitest";
import { patternForm } from "../../../../definitions/scripts/compare-grammar/patternForm";

describe("compare-grammar.mjs compares patterns without the brackets that change nothing (I-4060)", () => {
  test.each([
    [String.raw`(?:[*])[/]`, String.raw`\*[/]`],
    [String.raw`(?:a|(?:b|c))`, String.raw`(?:a|b|c)`],
    [String.raw`(?:ab)c`, `abc`],
    [String.raw`(?:(?:[a-z]))+`, `[a-z]+`],
    [String.raw`(?=(?:a|b))`, `(?=a|b)`],
  ])("%s and %s are one pattern", (one, other) => {
    expect(patternForm(one)).toBe(patternForm(other));
  });

  test.each([
    [`(?:ab)?`, `ab?`],
    [String.raw`(?<![a-z])(?:queue|cycle)(?![a-z])?`, String.raw`(?:(?<![a-z])(?:queue|cycle)(?![a-z]))?`],
    [`(?:a|b)c`, `a|bc`],
    [`(a)b`, `ab`],
    [`(a)(b)`, `(a(b))`],
    [`[.]`, `.`],
    [`[$]`, `$`],
    [`[^a]`, `[a]`],
    [`(?=a)`, `(?!a)`],
    [`a*`, `a*?`],
    [`[n]`, String.raw`\n`],
  ])("%s and %s are two patterns", (one, other) => {
    expect(patternForm(one)).not.toBe(patternForm(other));
  });

  test("a pattern the reader cannot read is compared as it is written", () => {
    expect(patternForm("(a")).toBe("(a");
  });
});
