import { RegExpMatcher } from "@impower/textmate-grammar-tree/src/grammar/classes/RegExpMatcher";
import { writeOutCalls } from "@impower/textmate-grammar-tree/src/grammar/utils/selfCallingGroups";
import { describe, expect, test, vi } from "vitest";
import GRAMMAR from "../../language/sparkdown.language-grammar.json";
import { treeScopes, vscodeScopes } from "./engineScopes";

const PARENS = String.raw`(?<PARENS>[(](?:[^()]|\g<PARENS>)*[)]){0}`;

const nested = (levels: number, open = "(", close = ")", inner = "a") => open.repeat(levels) + inner + close.repeat(levels);

const grammarOf = (rule: Record<string, unknown>) => ({ scopeName: "text.t", patterns: [{ name: "r", ...rule }] });

const readBoth = async (grammar: any, text: string) => {
  const ours = treeScopes(grammar, text);
  expect(ours, text.slice(0, 80)).toEqual(await vscodeScopes(grammar, text));
  return ours.map((scopes) => scopes.replace(/^text\.t ?/, ""));
};

describe("a group that calls itself is written out for the parser (I-4059)", () => {
  test("each level is the group's text with the next level in the place of the call, and the last one never matches", () => {
    expect(writeOutCalls(String.raw`x\g<P>(?<P>[(]\g<P>?[)]){0}`, 2)).toBe("x(?:[(](?:[(](?:(?!))?[)])?[)])");
    expect(writeOutCalls("a(b)", 2)).toBe("a(b)");
  });

  test("the group's own capturing number is gone, and an escaped backslash before `g` calls nothing", () => {
    const pattern = String.raw`(x)\\g<P>\g<P>(y)(?<P>[(]\g<P>?[)]){0}`;
    expect(writeOutCalls(pattern, 1)).toBe(String.raw`(x)\\g<P>(?:[(](?:(?!))?[)])(y)`);
  });
});

describe("a group that calls itself reads 20 levels in both engines and 21 in neither (I-4059)", () => {
  test.each([0, 1, 2, 3, 4, 5, 8, 9, 16, 17, 19, 20, 21, 25])("%i levels", async (levels) => {
    const grammar = grammarOf({ match: String.raw`x\g<PARENS>${PARENS}` });
    const reads = levels > 0 && levels <= 20;
    expect((await readBoth(grammar, `x${nested(levels)}`))[0]).toBe(reads ? "r" : "");
    expect((await readBoth(grammar, `é x${nested(levels)}`))[2]).toBe(reads ? "r" : "");
    expect((await readBoth(grammar, `😀 x${nested(levels)}`))[3]).toBe(reads ? "r" : "");
  });

  test("openers that are closed, unclosed or escaped before the group do not change how deep it reads", async () => {
    const grammar = grammarOf({ match: String.raw`x\g<PARENS>${PARENS}` });
    for (const before of ["(".repeat(30), "()".repeat(30), "x(".repeat(5)]) {
      for (const levels of [1, 20, 21]) {
        const text = `${before} x${nested(levels)}`;
        expect((await readBoth(grammar, text))[before.length + 1], text).toBe(levels <= 20 ? "r" : "");
      }
    }
  });

  test("in a `begin`, in an `end` that refers back to it, and in a look-behind's neighbour", async () => {
    const grammar = grammarOf({
      begin: String.raw`(=+)\g<PARENS>${PARENS}`,
      end: String.raw`\1\g<PARENS>${PARENS}`,
    });
    for (const levels of [1, 3, 20, 21]) {
      const text = `==${nested(levels)}b=${nested(levels)}==${nested(levels)}c`;
      const scopes = await readBoth(grammar, text);
      expect(scopes.at(-1), text).toBe("");
      expect(scopes[text.indexOf("b")], text).toBe(levels <= 20 ? "r" : "");
    }
  });

  test("beside a group of its own that the pattern refers back to", async () => {
    const grammar = grammarOf({ match: String.raw`([*_])\g<PARENS>\1${PARENS}` });
    const scopes = await readBoth(grammar, "*((a))* _((a))*");
    expect(scopes).toEqual([...Array(7).fill("r"), ...Array(8).fill("")]);
  });

  test("two groups that call each other", async () => {
    const both = String.raw`(?<A>[(]\g<B>?[)]){0}(?<B>[\[]\g<A>?[\]]){0}`;
    const grammar = grammarOf({ match: String.raw`x\g<A>${both}` });
    const alternating = (levels: number): string => (levels === 0 ? "" : `(${levels > 1 ? `[${alternating(levels - 2)}]` : ""})`);
    for (const levels of [1, 2, 3, 19, 20, 21, 22]) {
      expect((await readBoth(grammar, `x${alternating(levels)}`))[0], `${levels} levels`).toBe(levels <= 20 ? "r" : "");
    }
  });

  test("a group whose first character the parser cannot tell is read at every depth", async () => {
    const grammar = grammarOf({ match: String.raw`x\g<A>(?<A>\S\g<A>?;){0}` });
    for (const levels of [1, 5, 20, 21]) {
      expect((await readBoth(grammar, `x${nested(levels, "a", ";", "")}`))[0]).toBe(levels <= 20 ? "r" : "");
    }
  });
});

describe("the parser compiles only the levels a text can nest (I-4059)", () => {
  const compiledFor = (texts: string[]) => {
    const matcher = new RegExpMatcher(String.raw`y\g<P>(?<P>[(](?:[^()]|\g<P>)*[)]){0}`);
    const constructors = vi.spyOn(globalThis, "RegExp");
    try {
      return texts.map((text) => {
        matcher.test(text, 0);
        const lengths = constructors.mock.calls.map(([pattern]) => String(pattern).split("[^()]").length - 1);
        constructors.mockClear();
        return Math.max(0, ...lengths);
      });
    } finally {
      constructors.mockRestore();
    }
  };

  test("a text with no opener, with a few and with many", () => {
    expect(compiledFor(["yes", `y${nested(4)}`, `y${nested(5)}`, `y${nested(3)}`, `y${nested(30)}`])).toEqual([4, 0, 8, 0, 20]);
  });
});

describe("`{…}` in story text is skipped to 20 levels of nesting in both engines (I-4059)", () => {
  test.each([1, 8, 9, 20, 21])("%i levels", async (levels) => {
    const text = `scene start\n  *a ${nested(levels, "{", "}", "x* y")} b\nend\n`;
    const scopes = treeScopes(GRAMMAR, text);
    expect(scopes).toEqual(await vscodeScopes(GRAMMAR, text));
    expect(scopes[text.indexOf("a ")]).not.toContain("bold");
  });
});
