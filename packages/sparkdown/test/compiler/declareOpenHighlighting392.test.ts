import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { parseSource } from "./grammarSnapshot";
import { tokenize } from "./vscodeGrammarSnapshot";

const STRUCT_DIR = join(dirname(fileURLToPath(import.meta.url)), "__snapshots__/grammar/struct");

const DECLARE = "storage.modifier.declare.sd";
const OPEN = "storage.modifier.open.sd";

const fixture = (name: string) => readFileSync(join(STRUCT_DIR, `${name}.sd`), "utf8");

const vscodeSpans = async (source: string, scope: string) => {
  let lineFrom = 0;
  return (await tokenize(source)).flatMap(({ lineText, tokens }) => {
    const from = lineFrom;
    lineFrom += lineText.length + 1;
    return tokens
      .filter((token) => token.scopes.at(-1) === scope)
      .map((token): [number, string] => [from + token.startIndex, token.text]);
  });
};

const parsedSpans = (source: string, rule: string) => {
  const spans: [number, string][] = [];
  parseSource(source).iterate({
    enter: (node) => {
      if (node.name === rule) spans.push([node.from, source.slice(node.from, node.to)]);
    },
  });
  return spans;
};

const written = (source: string, word: RegExp): [number, string][] =>
  [...source.matchAll(word)].map((match) => [match.index, match[0]]);

describe("`declare` and `...` in a define", () => {
  const marked = fixture("define-declare-open-392");
  const named = fixture("define-declare-as-name-392");

  test("every `declare` before a property is a modifier in both parsers", async () => {
    const words = written(marked, /declare/g);
    expect(words).toHaveLength(5);
    expect(parsedSpans(marked, "LuauDeclareModifier")).toEqual(words);
    expect(await vscodeSpans(marked, DECLARE)).toEqual(words);
  });

  test("every `...` that opens a level is a modifier in both parsers", async () => {
    const marks = written(marked, /[.]{3}/g);
    expect(marks).toHaveLength(3);
    expect(parsedSpans(marked, "LuauDefineOpenMark")).toEqual(marks);
    expect(await vscodeSpans(marked, OPEN)).toEqual(marks);
  });

  test("a property, a method and a value named `declare` keep their own reading", async () => {
    expect(parsedSpans(named, "LuauDeclareModifier")).toEqual([]);
    expect(await vscodeSpans(named, DECLARE)).toEqual([]);
  });

  test("a function's `...` stays a vararg", async () => {
    expect(parsedSpans(named, "LuauDefineOpenMark")).toEqual([]);
    expect(await vscodeSpans(named, OPEN)).toEqual([]);
  });
});
