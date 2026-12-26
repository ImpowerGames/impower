import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { measureGrowth } from "./timingGrowth";
import { tokenize } from "./vscodeGrammarSnapshot";

const __dirname = dirname(fileURLToPath(import.meta.url));
const grammar = JSON.parse(
  readFileSync(join(__dirname, "../../language/sparkdown.language-grammar.json"), "utf8"),
);

const CUE_TEXTS: [string, (n: number) => string][] = [
  ["spaces before a bracket, with no colon", (n) => `a${" ".repeat(n / 2)}[${"x".repeat(n / 2)}]`],
  ["words before a bracket, with no colon", (n) => `${"a ".repeat(n / 4)}[${"x".repeat(n / 2)}]`],
  ["one long word, with no colon", (n) => "a".repeat(n)],
];

const option = (text: string) => `scene start\n  choose\n    * ${text}\n  end\nend\n`;

const growth = async (read: (input: string) => unknown, warm: string, text: (n: number) => string) => {
  await read(warm);
  const shortInput = text(4000);
  const longInput = text(16000);
  return measureGrowth(
    () => read(shortInput),
    () => read(longInput),
    { shortRuns: 4, maxRatio: 8, slackMs: 40 },
  );
};

describe("a choice option's cue is looked for in time linear in the line's length (I-3327)", () => {
  const cue = new RegExp(String(grammar.repository.ChoiceCue.match).replace(/^\\G/, "^"), "u");

  test("ChoiceCue reads a cue at the start of an option's text", () => {
    expect(cue.exec("BUNNY (O.S.) [send]: Pick the lock")?.[2]).toBe("BUNNY (O.S.) [send]");
  });

  test.each(CUE_TEXTS)("%s, matched against ChoiceCue, grows less than eightfold from 4,000 characters to 16,000", async (_what, text) => {
    const result = await growth((input) => cue.exec(input), "BUNNY: Hi", text);
    expect(
      result.ok,
      `fastest of each: 4,000 characters took ${result.fastest.short.toFixed(1)}ms, 16,000 took ${result.fastest.long.toFixed(1)}ms`,
    ).toBe(true);
  });

  test.each(CUE_TEXTS)("%s, in vscode-textmate, grows less than eightfold from 4,000 characters to 16,000", async (_what, text) => {
    const result = await growth(tokenize, option("BUNNY [send]: Pick the lock"), (n) => option(text(n)));
    expect(
      result.ok,
      `fastest of each: 4,000 characters took ${result.fastest.short.toFixed(1)}ms, 16,000 took ${result.fastest.long.toFixed(1)}ms`,
    ).toBe(true);
  });
});
