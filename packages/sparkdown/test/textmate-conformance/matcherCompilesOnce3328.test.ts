import { RegExpMatcher } from "@impower/textmate-grammar-tree/src/grammar/classes/RegExpMatcher";
import { describe, expect, test } from "vitest";

interface MatcherInternals {
  regexp: RegExp;
  indicesRegexps: WeakMap<RegExp, RegExp>;
  bmpMatcher: RegExpMatcher | undefined;
  astralMatcher: RegExpMatcher | undefined;
}

const internals = (matcher: RegExpMatcher) => matcher as unknown as MatcherInternals;

describe("a matcher compiles each regex it runs once (I-3328)", () => {
  test("a pattern whose capture groups nest compiles one regex that reports indices, for the test and the match alike", () => {
    const matcher = new RegExpMatcher("((?=([*]))[*]+)(?=(a+)[*])");
    const result = matcher.match("x **aa* y", 2);
    expect(result?.[0]).toBe("**");
    expect(result?.indices?.[1]).toEqual([2, 4]);
    expect(result?.indices?.[3]).toEqual([4, 6]);
    const { regexp, indicesRegexps } = internals(matcher);
    expect(regexp.hasIndices).toBe(true);
    expect(indicesRegexps.get(regexp)).toBe(regexp);
  });

  test("a pattern whose groups are flat compiles without indices", () => {
    const matcher = new RegExpMatcher("([*]+)([a-z]+)");
    expect(matcher.match("**ab", 0)?.slice()).toEqual(["**ab", "**", "ab"]);
    expect(internals(matcher).regexp.hasIndices).toBe(false);
  });

  test.each([
    ["a　b", true],
    ["a b", true],
    ["a\u0085b", true],
    ["a﻿b", false],
    ["a b", true],
    ["é b", false],
  ])("a pattern reading only \\s and \\S matches %j as Oniguruma does, with one regex for every text", (text, matches) => {
    const matcher = new RegExpMatcher("a\\s(?=\\S)");
    expect(matcher.match(text, 0) !== null).toBe(matches);
    const { bmpMatcher, astralMatcher } = internals(matcher);
    expect(bmpMatcher).toBeUndefined();
    expect(astralMatcher).toBeUndefined();
  });

  test("whitespace inside a class reads as Oniguruma's on any text", () => {
    const matcher = new RegExpMatcher("[^\\S\\n\\r]+x");
    expect(matcher.match("　 x é", 0)?.[0]).toBe("　 x");
    expect(matcher.match("﻿x é", 0)).toBeNull();
    expect(internals(matcher).bmpMatcher).toBeUndefined();
  });

  test("a pattern reading \\w still reads text beyond ASCII through its own variant", () => {
    const matcher = new RegExpMatcher("\\w+");
    expect(matcher.match("éa", 0)?.[0]).toBe("éa");
    expect(internals(matcher).bmpMatcher).toBeDefined();
  });
});
