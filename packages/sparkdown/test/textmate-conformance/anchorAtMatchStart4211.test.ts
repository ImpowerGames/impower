import { RegExpMatcher } from "@impower/textmate-grammar-tree/src/grammar/classes/RegExpMatcher";
import { anchorsAtMatchStart } from "@impower/textmate-grammar-tree/src/grammar/utils/anchorsAtMatchStart";
import { describe, expect, test } from "vitest";

const TEXT = "aab";

const PREFIXES: [string, string][] = [
  ["the line's start", ""],
  ["ASCII text", "xy "],
  ["text outside the BMP", "\u{1F600}x\u{10400} "],
];

type Reading = [pattern: string, anchored: string | null, unanchored: string | null];

const TESTED_AT_THE_MATCH: Reading[] = [
  ["\\Ga", "a", null],
  ["(?!\\G)a", null, "a"],
  ["(?=\\G)a", "a", null],
  ["x|(?!\\G)a", null, "a"],
  ["ab|\\Ga", "a", null],
  ["(?:b|\\Ga)", "a", null],
  ["(?:\\G|b)a", "a", null],
  ["(?:(?!\\G)a|b)", null, "a"],
  ["(?!b)\\Ga", "a", null],
  ["(?=a)\\Ga", "a", null],
  ["(?<!b)\\Ga", "a", null],
  ["(?:\\G)?a", "a", "a"],
  ["(?:\\G){2}a", "a", null],
  ["(?:\\Ga)?", "a", ""],
  ["(?:\\Ga){1}", "a", null],
  ["(?:\\Ga){0,1}", "a", ""],
  ["(\\G)(a)", "a", null],
  ["(?!(?:\\G(?=a)))a", null, "a"],
];

const TESTED_ELSEWHERE: Reading[] = [
  ["a\\G", null, null],
  ["a(?!\\G)a", "aa", "aa"],
  ["a*(?!\\G)b", "aab", "aab"],
  ["b?\\Ga", "a", null],
  ["(?=a\\G)a", null, null],
  ["(?:a|b)\\G|a", "a", "a"],
  ["(?:\\Ga)+", "a", null],
  ["(?:\\Ga|b)+", "a", null],
  ["(?:\\Ga|b){1,3}", "a", null],
  ["(?:\\Ga|b){1,}", "a", null],
  ["(?:\\Ga|a(?!\\G)){2}", "aa", "aa"],
  ["(?=(a))\\1\\G", null, null],
  ["(?=(?<name>a))\\k<name>\\G", null, null],
  ["(?<=\\G)a", "a", null],
  ["(?<=\\Ga)a", null, null],
  ["(?<!\\Ga)aa", "aa", "aa"],
];

const positionRegexes = (matcher: RegExpMatcher) => {
  const { anchoredByPosition } = matcher as unknown as { anchoredByPosition: Map<number, RegExp> };
  return anchoredByPosition.size;
};

describe("a `\\G` tested where the match begins needs no regex for that position (I-4211)", () => {
  describe.each(PREFIXES)("after %s", (_where, prefix) => {
    const text = prefix + TEXT;
    const at = prefix.length;

    test.each(TESTED_AT_THE_MATCH)("%s", (pattern, anchored, unanchored) => {
      const matcher = new RegExpMatcher(pattern);
      expect(matcher.match(text, at, true)?.[0] ?? null, "at the anchor").toBe(anchored);
      expect(matcher.match(text, at, false)?.[0] ?? null, "away from the anchor").toBe(unanchored);
      expect(matcher.test(text, at, true)).toBe(anchored !== null);
      expect(positionRegexes(matcher)).toBe(0);
    });

    test.each(TESTED_ELSEWHERE)("%s keeps one, since it may be tested elsewhere", (pattern, anchored, unanchored) => {
      const matcher = new RegExpMatcher(pattern);
      expect(matcher.match(text, at, true)?.[0] ?? null, "at the anchor").toBe(anchored);
      expect(matcher.match(text, at, false)?.[0] ?? null, "away from the anchor").toBe(unanchored);
      expect(matcher.test(text, at, true)).toBe(anchored !== null);
      expect(positionRegexes(matcher)).toBe(1);
    });
  });

  test("a word boundary beside it reads letters outside the BMP as words", () => {
    const matcher = new RegExpMatcher("(?!\\G)\\w|\\G\\b\\w\\w");
    const text = "\u{1F600} \u{10400}b";
    expect(matcher.match(text, 3, true)?.[0]).toBe("\u{10400}b");
    expect(matcher.match(text, 3, false)?.[0]).toBe("\u{10400}");
  });

  test("a captured text written in place of a back reference decides it, not the reference", () => {
    const empty = new RegExpMatcher("\\1\\Ga");
    empty.backReferences = ["", ""];
    expect(empty.match(`x${TEXT}`, 1, true)?.[0]).toBe("a");
    expect(positionRegexes(empty)).toBe(0);
    const taken = new RegExpMatcher("\\1\\Ga|\\1");
    taken.backReferences = ["", "a"];
    expect(taken.match(`x${TEXT}`, 1, true)?.[0]).toBe("a");
    expect(positionRegexes(taken)).toBe(1);
  });

  test.each([
    ["no anchor", "a", "muy"],
    ["a pattern that may match past its position", "(?!\\G)a", "mu"],
    ["a pattern without Unicode escapes", "(?!\\G)a", "my"],
    ["a class it cannot read", "(?!\\G)[[]a", "muy"],
    ["an unclosed group", "(?!\\G", "muy"],
  ])("%s is not decided at the match's start", (_why, pattern, flags) => {
    expect(anchorsAtMatchStart(pattern, flags)).toBe(false);
  });
});
