import { RegExpMatcher } from "@impower/textmate-grammar-tree/src/grammar/classes/RegExpMatcher";
import { TextmateGrammarParser } from "@impower/textmate-grammar-tree/src/tree/classes/TextmateGrammarParser";
import { describe, expect, test } from "vitest";
import grammar from "../../language/sparkdown.language-grammar.json";

const compiled = (matcher: RegExpMatcher) => (matcher as unknown as { compiled: RegExp }).compiled;

describe("matchers of the same pattern share its compiled regex (I-3630)", () => {
  test("two matchers of one pattern run one regex, and each still matches on its own", () => {
    const first = new RegExpMatcher("([a-z]+)(?=[0-9])");
    const second = new RegExpMatcher("([a-z]+)(?=[0-9])");
    expect(first.match("ab1", 0)?.[1]).toBe("ab");
    expect(second.match("xy cd2", 3)?.[1]).toBe("cd");
    expect(first.match("ab1", 0)?.[1]).toBe("ab");
    expect(compiled(second)).toBe(compiled(first));
  });

  test("an end pattern whose back-references hold captured text compiles a regex of its own", () => {
    const plain = new RegExpMatcher("(=+)\\]");
    const resolved = new RegExpMatcher("\\1\\]");
    resolved.backReferences = ["", "=="];
    expect(resolved.match("x==]", 1)?.[0]).toBe("==]");
    expect(plain.match("x==]", 1)?.[0]).toBe("==]");
    expect(compiled(resolved)).not.toBe(compiled(plain));
  });

  test("the line-end form of an end pattern whose back-references hold captured text compiles a regex of its own", () => {
    const lineEndOf = (matcher: RegExpMatcher) =>
      (matcher as unknown as { atLineEnd(): RegExpMatcher }).atLineEnd();
    const resolved = new RegExpMatcher("^(?!\\1)|x");
    resolved.backReferences = ["", "  "];
    const lineEnd = lineEndOf(resolved);
    expect(lineEnd).not.toBe(resolved);
    const plainTwin = new RegExpMatcher((lineEnd as unknown as { _pattern: string })._pattern);
    lineEnd.match("ab\n", 0);
    plainTwin.match("ab\n", 0);
    expect(compiled(lineEnd)).toBeDefined();
    expect(compiled(lineEnd)).not.toBe(compiled(plainTwin));
    const shared = new RegExpMatcher("^(?=y)|x");
    const sharedLineEnd = lineEndOf(shared);
    const sharedTwin = new RegExpMatcher((sharedLineEnd as unknown as { _pattern: string })._pattern);
    sharedLineEnd.match("ab\n", 0);
    sharedTwin.match("ab\n", 0);
    expect(compiled(sharedLineEnd)).toBe(compiled(sharedTwin));
  });

  test("the variant rules of a config body and of any other body run one compiled regex", () => {
    const parser = new TextmateGrammarParser(structuredClone(grammar) as never);
    parser.parse('override style.card {\n  corner = "12px"\n}\ndefine character.hero {\n  name = "Hero"\n}\nfunction corners()\n  local corner = 1\nend\n');
    const rules = (parser.grammar as unknown as { repositories: Map<unknown, { map: Map<string, any> }> }).repositories;
    const byId = new Map<string, any>();
    for (const repository of rules.values()) for (const [id, rule] of repository.map) byId.set(id, rule);
    const pairs: [string, string][] = [
      ["LuauConfigPropertyDefinition_begin", "LuauPropertyDefinition_begin"],
      ["LuauConfigPropertyDefinition_end", "LuauPropertyDefinition_end"],
      ["LuauConfigVariableAssignment_begin", "LuauDefineVariableAssignment_begin"],
      ["LuauConfigAssignmentOperation_end", "LuauDefineAssignmentOperation_end"],
    ];
    for (const [variant, other] of pairs) {
      const a = byId.get(variant)?.matcher;
      const b = byId.get(other)?.matcher;
      expect(a, variant).toBeDefined();
      expect(b, other).toBeDefined();
      expect(compiled(a), variant).toBeDefined();
      expect(compiled(a), variant).toBe(compiled(b));
    }
  });
});
