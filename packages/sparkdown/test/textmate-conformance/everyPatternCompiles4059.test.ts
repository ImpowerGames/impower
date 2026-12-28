import { RegExpMatcher } from "@impower/textmate-grammar-tree/src/grammar/classes/RegExpMatcher";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, test } from "vitest";
import onig from "vscode-oniguruma";
import luauFileGrammar from "../../language/sparkdown-luau.language-grammar.json";
import grammar from "../../language/sparkdown.language-grammar.json";

type Rule = Record<string, any>;

interface TestedGrammar {
  scopeName: string;
  patterns: Rule[];
  repository?: Record<string, Rule>;
}

const GRAMMARS = [grammar, luauFileGrammar] as unknown as TestedGrammar[];

const PATTERN_KEYS = ["match", "begin", "end", "while"];

const NESTED_TEXT = "{".repeat(20) + "}".repeat(20);

const TEXTS = ["x", "é", "😀", NESTED_TEXT, `é${NESTED_TEXT}`, `😀${NESTED_TEXT}`];

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const vscodeProblem = (key: string, pattern: string): string | undefined => {
  const source = key === "end" ? pattern.replace(/\\\d+/g, "x") : pattern;
  try {
    new onig.OnigScanner([source]).dispose();
    return undefined;
  } catch (error) {
    return `VS Code's engine: ${reasonOf(error)}`;
  }
};

const parserProblem = (key: string, pattern: string): string | undefined => {
  try {
    const matcher = new RegExpMatcher(pattern);
    if (key === "end") matcher.backReferences = new Array(10).fill("x");
    for (const text of TEXTS) matcher.test(text, 0);
    return undefined;
  } catch (error) {
    return `our parser: ${reasonOf(error)}`;
  }
};

const problemsIn = (grammars: TestedGrammar[]): string[] => {
  const problems: string[] = [];
  const read = new Map<string, (string | undefined)[]>();
  const includeProblem = (home: TestedGrammar, include: string): string | undefined => {
    if (include === "$self" || include === "$base") return undefined;
    const [scopeName, rule] = include.split("#") as [string, string | undefined];
    const target = scopeName === "" ? home : grammars.find((each) => each.scopeName === scopeName);
    if (!target) return `includes \`${include}\`, a grammar nothing declares`;
    return rule === undefined || Object.hasOwn(target.repository ?? {}, rule)
      ? undefined
      : `includes \`${include}\`, a rule nothing declares`;
  };
  const walk = (home: TestedGrammar, where: string, value: unknown) => {
    if (Array.isArray(value)) value.forEach((item, i) => walk(home, `${where}[${i}]`, item));
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    for (const [key, item] of Object.entries(value)) {
      if (typeof item !== "string") walk(home, `${where}.${key}`, item);
      else if (key === "include") problems.push(...[includeProblem(home, item)].flatMap((found) => (found ? [`${where} ${found}`] : [])));
      else if (PATTERN_KEYS.includes(key)) {
        const id = `${key === "end"}/${item}`;
        if (!read.has(id)) read.set(id, [vscodeProblem(key, item), parserProblem(key, item)]);
        for (const problem of read.get(id)!) if (problem) problems.push(`${where}.${key} does not compile in ${problem}`);
      }
    }
  };
  for (const each of grammars) {
    walk(each, `${each.scopeName} patterns`, each.patterns);
    for (const [name, rule] of Object.entries(each.repository ?? {})) walk(each, name, rule);
  }
  return problems;
};

beforeAll(async () => {
  await onig.loadWASM(readFileSync(createRequire(import.meta.url).resolve("vscode-oniguruma/release/onig.wasm")));
});

describe("every pattern of the built grammars compiles in both engines and every included rule exists (I-4059)", () => {
  test("in the grammars as they are built", () => {
    expect(Object.keys(GRAMMARS[0]!.repository!).length).toBeGreaterThan(1000);
    expect(problemsIn(GRAMMARS)).toEqual([]);
  });

  const broken = (change: (repository: Record<string, Rule>) => void) => {
    const [story, luau] = structuredClone(GRAMMARS) as [TestedGrammar, TestedGrammar];
    const names = ["ExtraWhitespace", "SelectorAtRule", "SelectorScopeAtRule", "LuauFile"];
    story.patterns = [];
    story.repository = Object.fromEntries(names.map((name) => [name, story.repository![name]!]));
    for (const rule of Object.values(story.repository)) {
      for (const key of ["patterns", "captures", "beginCaptures", "endCaptures"]) delete rule[key];
    }
    expect(problemsIn([story, luau])).toEqual([]);
    change(story.repository);
    return problemsIn([story, luau]);
  };

  test("a pattern neither engine compiles is named for both", () => {
    expect(broken((rules) => (rules["ExtraWhitespace"]!["match"] += "("))).toEqual([
      expect.stringMatching(/^ExtraWhitespace\.match does not compile in VS Code's engine: /),
      expect.stringMatching(/^ExtraWhitespace\.match does not compile in our parser: Invalid RegExp: /),
    ]);
  });

  test("a pattern only one engine compiles is named for the other", () => {
    expect(broken((rules) => (rules["ExtraWhitespace"]!["match"] = "(?>a)"))).toEqual([
      expect.stringMatching(/^ExtraWhitespace\.match does not compile in our parser: /),
    ]);
    expect(broken((rules) => (rules["ExtraWhitespace"]!["match"] = "[^]a"))).toEqual([
      expect.stringMatching(/^ExtraWhitespace\.match does not compile in VS Code's engine: /),
    ]);
  });

  test("a call of a group the pattern does not hold is named", () => {
    const [vscode, parser] = broken((rules) => (rules["ExtraWhitespace"]!["match"] = String.raw`a\g<NONE>`));
    expect(vscode).toMatch(/^ExtraWhitespace\.match does not compile in VS Code's engine: /);
    expect(parser).toMatch(/^ExtraWhitespace\.match does not compile in our parser: Invalid RegExp: /);
  });

  test("an `end` that refers back to `begin` compiles, and a broken one is named", () => {
    expect(broken((rules) => (rules["SelectorScopeAtRule"]!["end"] = String.raw`\1`))).toEqual([]);
    expect(broken((rules) => (rules["SelectorScopeAtRule"]!["end"] = String.raw`(\1`))).toHaveLength(2);
  });

  test("an include of a rule or a grammar nothing declares is named, inside a capture too", () => {
    expect(
      broken((rules) => {
        rules["SelectorScopeAtRule"]!["patterns"] = [{ include: "#ExtraWhitespac" }, { include: "#ExtraWhitespace" }];
        rules["ExtraWhitespace"]!["captures"] = { 1: { patterns: [{ include: "source.other#LuauFile" }] } };
        delete rules["LuauFile"];
      }),
    ).toEqual([
      "ExtraWhitespace.captures.1.patterns[0] includes `source.other#LuauFile`, a grammar nothing declares",
      "SelectorScopeAtRule.patterns[0] includes `#ExtraWhitespac`, a rule nothing declares",
      "source.sparkdown.luau patterns[0] includes `text.source.sparkdown#LuauFile`, a rule nothing declares",
    ]);
  });
});
