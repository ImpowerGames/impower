import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expandGrammarVariants } from "../../../../definitions/src/grammarVariants";
import { findUp } from "./grammarSource";

const swapIncludes = (value: unknown, replace: Record<string, string>): unknown =>
  JSON.parse(
    JSON.stringify(value).replace(/"include":"#([^"]+)"/g, (whole, name: string) =>
      Object.hasOwn(replace, name) ? `"include":"#${replace[name]}"` : whole,
    ),
  );

const COPIES: [name: string, original: string, replace: Record<string, string>, own: string[]][] = [
  [
    "LuauSparkleSlotElement",
    "LuauSparkleElement",
    { LuauSparkleElementBlock: "LuauSparkleSlotList" },
    ["begin", "beginCaptures"],
  ],
  ["LuauSparkleFillElement", "LuauSparkleElement", {}, ["begin", "beginCaptures"]],
  ["LuauSparkleEventValueCallee", "LuauSparkleValueCallee", {}, ["match"]],
];

const sample = () => ({
  Body: {
    begin: "a",
    end: "b",
    beginCaptures: { 1: { patterns: [{ include: "#Member" }] } },
    patterns: [{ include: "#Member" }, { include: "#Shared" }],
  },
  Member: { match: "m" },
  Shared: { match: "s" },
  MemberVariant: { match: "v" },
});

describe("a grammar variant is its original with the includes it replaces swapped (I-3630)", () => {
  test("the expansion equals the original apart from the replaced includes, its overrides and its node name", () => {
    const repository: Record<string, any> = {
      ...sample(),
      BodyVariant: { variantOf: "Body", begin: "c", replace: { Member: "MemberVariant" } },
    };
    const original = structuredClone(repository['Body']);
    expandGrammarVariants(repository);
    expect(repository['Body']).toEqual(original);
    expect(repository['BodyVariant']).toEqual({
      ...(swapIncludes(original, { Member: "MemberVariant" }) as object),
      begin: "c",
      node: "Body",
    });
    expect(repository['BodyVariant'].patterns).not.toBe(original.patterns);
  });

  test("a variant with only keys of its own keeps every include of the original", () => {
    const repository: Record<string, any> = { ...sample(), BodyVariant: { variantOf: "Body", begin: "c" } };
    expandGrammarVariants(repository);
    expect(repository['BodyVariant']).toEqual({ ...sample().Body, begin: "c", node: "Body" });
  });

  test.each([
    ["an original that is no rule", { variantOf: "Missing", replace: { Member: "MemberVariant" } }, /names no rule/],
    ["a replacement the original does not include", { variantOf: "Body", replace: { Shared2: "MemberVariant" } }, /does not include/],
    ["a replacement that is no rule", { variantOf: "Body", replace: { Member: "Missing" } }, /no rule of the repository/],
    ["an empty replace map", { variantOf: "Body", replace: {} }, /needs a replace map/],
    ["neither a replace map nor a key of its own", { variantOf: "Body" }, /needs a replace map/],
    ["a node name of its own", { variantOf: "Body", node: "Other", replace: { Member: "MemberVariant" } }, /node name/],
    ["an override of a key the original lacks", { variantOf: "Body", match: "x", replace: { Member: "MemberVariant" } }, /does not have/],
  ])("the build refuses a variant with %s", (_, variant, message) => {
    expect(() => expandGrammarVariants({ ...sample(), BodyVariant: variant })).toThrow(message);
  });

  test("the build refuses a variant of a variant", () => {
    const repository = {
      ...sample(),
      BodyVariant: { variantOf: "Body", replace: { Member: "MemberVariant" } },
      Again: { variantOf: "BodyVariant", replace: { Shared: "Member" } },
    };
    expect(() => expandGrammarVariants(repository)).toThrow(/a variant itself/);
  });

  test("every generated variant equals its generated original apart from its replacements and overrides, in both copies", () => {
    for (const rel of [
      join("packages", "sparkdown", "language", "sparkdown.language-grammar.json"),
      join("vscode-sparkdown", "language", "sparkdown.language-grammar.json"),
    ]) {
      const generated = JSON.parse(readFileSync(findUp(rel), "utf8")).repository;
      for (const [name, original, replace, own] of COPIES) {
        const { node, ...rest } = generated[name];
        expect(node, `${rel} ${name}`).toBe(original);
        const expected = swapIncludes(generated[original], replace) as Record<string, unknown>;
        for (const key of own) {
          expect(rest[key], `${rel} ${name}.${key}`).not.toEqual(expected[key]);
          delete expected[key];
          delete rest[key];
        }
        expect(rest, `${rel} ${name}`).toEqual(expected);
      }
    }
  });
});
