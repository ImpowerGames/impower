import { RegExpMatcher } from "@impower/textmate-grammar-tree/src/grammar/classes/RegExpMatcher";
import { MatchRule } from "@impower/textmate-grammar-tree/src/grammar/classes/rules/MatchRule";
import { ScopedRule } from "@impower/textmate-grammar-tree/src/grammar/classes/rules/ScopedRule";
import { needsInput } from "@impower/textmate-grammar-tree/src/grammar/utils/needsInput";
import { type Tree } from "@lezer/common";
import { afterEach, describe, expect, test, vi } from "vitest";
import BUILTINS from "../../src/compiler/builtins/builtins.sd?raw";
import { createSparkdownParser } from "../../src/compiler/utils/createSparkdownParser";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("needsInput (I-3591)", () => {
  test.each([
    ["a", true],
    ["a?", false],
    ["a*b", true],
    ["(?=a)", true],
    ["(?!a)", false],
    ["(?<=a)", false],
    ["$", false],
    ["^", false],
    ["\\b", false],
    ["\\G", false],
    ["\\1", false],
    ["\\k<name>", false],
    ["(?<name>a)", true],
    ["(a)|", false],
    ["(a)|b", true],
    ["a{0}", false],
    ["a{0,3}", false],
    ["a{2}", true],
    ["[^]", true],
    ["[a-z]*", false],
    ["\\p{L}", true],
    ["\\u{1F600}?", false],
    ["\\x41", true],
    ["\u{1F600}?", false],
    ["\\uD83D\\uDE00", true],
    ["\\uD83D\\uDE00?", false],
    ["\\uD83D\\uDE00*", false],
    ["\\uD83D\\uDE00{0,1}", false],
    ["\\uD800\\uDC00?", false],
    ["\\ud83d\\ude00?", false],
    ["\\uD83D\\u0041?", true],
    ["((?:[^\\S\\n\\r])*)(?=[.])", true],
    ["((?:[^\\S\\n\\r])*)(?=$|[.])", false],
    ["(?:)", false],
    ["(?i:a)", true],
    ["(?i)a", false],
    ["a{", false],
  ])("%s needs input: %s", (pattern, expected) => {
    expect(needsInput(pattern, "muy")).toBe(expected);
    if (expected) {
      const regexp = new RegExp(pattern, "muy");
      regexp.lastIndex = 2;
      expect(regexp.exec("x\n")).toBeNull();
    }
  });

  test.each([
    ["\\x?|", "my"],
    ["\\c|", "my"],
    ["\\u0|a?", "my"],
    ["a", "my"],
    ["[\\q{}]", "mvy"],
    ["[\\q{|a}]", "mvy"],
    ["a", "mvy"],
  ])("%s with flags %s is tried at line ends", (pattern, flags) => {
    expect(needsInput(pattern, flags)).toBe(false);
  });

  test.each([
    ["\\x?|", "muy"],
    ["\\c|", "muy"],
    ["\\u0|a?", "muy"],
  ])("%s with flags %s does not compile and is tried at line ends", (pattern, flags) => {
    expect(new RegExpMatcher(pattern, flags).needsInput).toBe(false);
  });

  test("no sparkdown rule judged to need a character matches at the end of a line", () => {
    const parser = createSparkdownParser();
    const lines = ["\n", "  x = 1\n", "}\n", "define style.card {\n", "  -- note\n", "Hello there.\n", "@ MIA\n", "scene start\n"];
    const matchers = new Set<RegExpMatcher>();
    const grammar = parser.grammar as unknown as { repositories: Map<unknown, { map: Map<string, unknown> }> };
    for (const repository of grammar.repositories.values()) {
      for (const rule of repository.map.values()) {
        if (rule instanceof MatchRule && !rule.id.endsWith("_end")) matchers.add(rule.matcher);
        if (rule instanceof ScopedRule) matchers.add(rule.beginRule.matcher);
      }
    }
    let judged = 0;
    for (const matcher of matchers) {
      if (!matcher.needsInput) continue;
      judged++;
      for (const line of lines) {
        expect(matcher.match(line, line.length)).toBeNull();
        expect(matcher.match(line, line.length, true)).toBeNull();
      }
    }
    expect(judged).toBeGreaterThan(matchers.size / 2);
  });

  test("the parse of the builtins is the same when every rule is tried at line ends", () => {
    const shapes = (tree: Tree) => {
      const out: string[] = [];
      tree.iterate({ enter: (node) => void out.push(`${node.name} ${node.from} ${node.to}`) });
      return out;
    };
    const skipping = shapes(createSparkdownParser().parse(BUILTINS));
    vi.spyOn(RegExpMatcher.prototype, "needsInput", "get").mockReturnValue(false);
    const trying = shapes(createSparkdownParser().parse(BUILTINS));
    expect(skipping).toEqual(trying);
  });
});
