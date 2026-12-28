import { RegExpMatcher } from "@impower/textmate-grammar-tree/src/grammar/classes/RegExpMatcher";
import { writeOutCalls, writeOutEveryGroup } from "@impower/textmate-grammar-tree/src/grammar/utils/selfCallingGroups";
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
    expect(new RegExpMatcher(pattern).match(String.raw`x\g<P>(())y`, 0)?.slice(1)).toEqual(["x", "y"]);
  });

  test("a pattern is written out to as many levels as it holds groups, so each group's text is in it", () => {
    const one = String.raw`\g<P>(?<P>[(]\g<P>?[)]){0}`;
    const two = String.raw`\g<P>(?<P>[(]\g<Q>?\g<P>?[)]){0}(?<Q><\g<Q>?>){0}`;
    expect(writeOutEveryGroup(one)).toBe(writeOutCalls(one, 1));
    expect(writeOutEveryGroup(two)).toBe(writeOutCalls(two, 2));
    expect(writeOutEveryGroup(two)).toContain("(?:<");
    expect(writeOutEveryGroup(one, 3)).toBe(writeOutCalls(one, 3));
    expect(writeOutEveryGroup("a(b)")).toBe("a(b)");
  });

  test("an escaped backslash before `g<` in a pattern without a group is text", () => {
    expect(new RegExpMatcher(String.raw`a\\g<P>`).test(String.raw`a\g<P>`, 0)).toBe(true);
  });

  test("a call of a group the pattern does not hold is an invalid pattern, beside a call that is written out too", () => {
    for (const pattern of [String.raw`a\g<NONE>`, String.raw`a\g<P>\g<NONE>(?<P>[(]\g<P>?[)]){0}`]) {
      expect(() => new RegExpMatcher(pattern).test("a()", 0), pattern).toThrow("Invalid RegExp: ");
    }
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

  test("a second group that only the first one calls refers back and holds the place the match starts at", () => {
    const refersBack = new RegExpMatcher(String.raw`x\g<A>(?<A>[(]\g<B>?[)]){0}(?<B>\1[\[]\g<A>?[\]]){0}`);
    expect(refersBack.backReferenceIndices).toEqual([1]);
    refersBack.backReferences = ["", "=="];
    expect(refersBack.test("x(==[(==[])])", 0)).toBe(true);
    expect(refersBack.test("x(=[])", 0)).toBe(false);
    const anchored = new RegExpMatcher(String.raw`\g<A>(?<A>\g<B>[)]){0}(?<B>\G[(]\g<A>?){0}`);
    expect(anchored.hasAnchor).toBe(true);
    expect([anchored.test("a()", 1, true), anchored.test("a()", 1)]).toEqual([true, false]);
  });

  test("a second group that may take nothing lets the pattern take nothing", () => {
    expect(new RegExpMatcher(String.raw`\g<A>(?<A>\g<B>){0}(?<B>[(]?){0}`).needsInput).toBe(false);
    expect(new RegExpMatcher(String.raw`\g<A>(?<A>\g<B>){0}(?<B>[(]){0}`).needsInput).toBe(true);
  });

  test.each([
    ["any character but whitespace", String.raw`\S`, "a"],
    ["a word character outside ASCII", String.raw`[\w]`, "é"],
    ["an emoji", "😀", "😀"],
    ["an escaped bracket", String.raw`\[`, "["],
  ])("a group that opens with %s is read at every depth", async (_, opener, open) => {
    const grammar = grammarOf({ match: String.raw`x\g<A>(?<A>${opener}\g<A>?;){0}` });
    for (const levels of [1, 5, 9, 20, 21]) {
      expect((await readBoth(grammar, `x${nested(levels, open, ";", "")}`))[0], `${levels} levels`).toBe(levels <= 20 ? "r" : "");
    }
  });

  test("the matcher's flags hold for the group's opener too", () => {
    const ignoringCase = new RegExpMatcher(String.raw`x\g<A>(?<A>a\g<A>?;){0}`, "muyi");
    const withoutUnicode = new RegExpMatcher(String.raw`x\g<A>(?<A>\<\g<A>?;){0}`, "my");
    for (const levels of [1, 5, 9, 20, 21]) {
      expect(ignoringCase.test(`x${nested(levels, "A", ";", "")}`, 0), `${levels} levels`).toBe(levels <= 20);
      expect(withoutUnicode.test(`x${nested(levels, "<", ";", "")}`, 0), `${levels} levels`).toBe(levels <= 20);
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
    expect(compiledFor(["", "yes", `y${nested(4)}`, `y${nested(5)}`, `y${nested(3)}`, `y${nested(30)}`])).toEqual([4, 0, 0, 8, 0, 20]);
  });
});

describe("`{…}` in story text is skipped to 20 levels of nesting in both engines (I-4059)", () => {
  test.each([1, 8, 9, 20, 21])("%i levels", async (levels) => {
    const text = `scene start\n  *a ${nested(levels, "{", "}", "x* y")} b*\nend\n`;
    const scopes = treeScopes(GRAMMAR, text);
    expect(scopes).toEqual(await vscodeScopes(GRAMMAR, text));
    expect(scopes[text.indexOf("a ")]!.includes("bold")).toBe(levels <= 20);
  });
});
