import { describe, expect, test } from "vitest";
import { parseSource } from "./grammarSnapshot";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";
import { measureGrowth } from "./timingGrowth";
import { tokenize } from "./vscodeGrammarSnapshot";

const display = (text: string) => `scene start\n  A ${text}\nend\n`;

const define = (text: string) => `define hero {\n  ${text}\n}\n`;

const LINES: [what: string, source: (text: string) => string, open: string, unit: string][] = [
  ["a span open over braces four deep with an unclosed quote", display, "*a", ' {{{{1}} "'],
  ["a span open over braces eight deep", display, "*a", " {{{{{{{{1}}}}}}}}"],
  ["a span open over braces nine deep", display, "*a", " {{{{{{{{{1}}}}}}}}}"],
  ["a span open over quoted braces", display, "*a", ' {"}"} {'],
  ["a span open over long brackets in one brace", display, "*a {", "[[ "],
  ["a span open over long brackets of level 2 in one brace", display, "*a {", "[==[ "],
  ["a span open over closers of level 2 in one brace", display, "*a {[==[", " ]=="],
  ["a bracketed direction over unclosed braces", display, "(a", " {"],
  ["a bracketed direction over quoted brackets", display, "(a", ' {")"}'],
  ["a bracketed direction over long brackets in one brace", display, "(a {", "[[ "],
  ["a define key over closing brackets", define, "(a", ")"],
  ["a define key over closed brackets", define, "(", "(a)"],
];

const CASES = LINES.map(
  ([what, source, open, unit]) => [what, (n: number) => source(open + unit.repeat(Math.floor(n / unit.length)))] as const,
);

const growth = async (read: (source: string) => unknown, line: (n: number) => string, shortLength: number) => {
  await read(line(40));
  const shortInput = line(shortLength);
  const longInput = line(shortLength * 4);
  return measureGrowth(
    () => read(shortInput),
    () => read(longInput),
    { shortRuns: 4, maxRatio: 8, slackMs: 40 },
  );
};

describe("a line of braces, quotes or brackets is skipped in time linear in its length (I-4058)", () => {
  test.each(CASES)("%s, in the tree parser, grows less than eightfold from 4,000 characters to 16,000", async (_what, line) => {
    const result = await growth(parseSource, line, 4000);
    expect(result.ok, result.summary).toBe(true);
  });

  test.each(CASES.slice(0, 3))("%s, in vscode-textmate, finishes for 4,000 characters", async (_what, line) => {
    expect((await tokenize(line(4000))).length).toBeGreaterThan(0);
  });
});

describe("a bracketed direction skips the braces it holds by their quotes (I-4058)", () => {
  const READINGS: [line: string, direction: string][] = [
    ...['{f(")")}', "{f(')')}", "{f(`)`)}", '{{")"}}', '{{{")"}}}', '{"}" .. ")"}', "{`a {` .. \")\"}", "{`a {`)`} b`}", "{[[ ) ]]}", "{[====[ ) ]====]}", "{t:match(@/)/)}"].map(
      (braces): [string, string] => [`(a ${braces} b)`, `(a ${braces} b)`],
    ),
    ["(a {[[ } ) ]]} b)", "(a {[[ } )"],
    ["(a {t:match(@/}) /)} b)", "(a {t:match(@/})"],
  ];

  test.each(READINGS)("%s", async (line, direction) => {
    const source = `scene start\n  ${line}\nend\n`;
    const read: string[] = [];
    parseSource(source).iterate({
      enter: (node) => {
        if (node.name === "TextDirective") read.push(source.slice(node.from, node.to).trim());
      },
    });
    expect(read).toEqual([direction]);
    const result = await compareEnginesFull(source);
    expect(result.divergences, formatDivergences(source, result.divergences)).toEqual([]);
  });
});
