import { describe, expect, test } from "vitest";
import GRAMMAR_DEFINITION from "../../language/sparkdown.language-grammar.json";
import { parseSource } from "./grammarSnapshot";
import { compareEngines, formatDivergences } from "./scopeEquality";
import { tokenize } from "./vscodeGrammarSnapshot";

const STORY = "string.display.text.chunk.sd";
const DIALOGUE = "string.display.dialogue.inline.sd";
const MENU = "string.choice.sd";
const OPTION = "entity.choice.sd";

const option = (text: string) => `scene start\n  choose\n    * ${text}\n  end\nend\n`;

const scopesOf = async (source: string, text: string): Promise<string[]> => {
  const lines = await tokenize(source);
  const token = lines.flatMap((line) => line.tokens).find((candidate) => candidate.text.includes(text));
  if (!token) throw new Error(`No token holds ${JSON.stringify(text)}`);
  return token.scopes;
};

const displayScopes = (scopes: string[]) => scopes.filter((scope) => scope.startsWith("string."));

describe("the text after an option's `]` is named as the line it plays as", () => {
  test("an option without a cue names it as a story line's text", async () => {
    const source = option("Wait here[] for a long while.\n      The rain does not stop.");
    const story = displayScopes(await scopesOf(source, "rain"));
    expect(story).toEqual([STORY]);
    expect(displayScopes(await scopesOf(source, "long"))).toEqual(story);
  });

  test("an option with a cue names it as a dialogue line's text", async () => {
    const source = option("BUNNY: Wait here[] for help.\n      BUNNY: Someone is coming.");
    const dialogue = displayScopes(await scopesOf(source, "coming"));
    expect(dialogue).toEqual([DIALOGUE, STORY]);
    expect(displayScopes(await scopesOf(source, "help"))).toEqual(dialogue);
  });

  test("a cue on the line after the mark names it as a dialogue line's text", async () => {
    const source = option("\n      BUNNY [send]: Wait here[] for help.");
    expect(displayScopes(await scopesOf(source, "help"))).toEqual([DIALOGUE, STORY]);
  });

  test.each([
    ["with only text in the brackets", "BUNNY: [Wait] for help."],
    ["with a label", "label lock\n      BUNNY: Wait[] for help."],
    ["with a comment that runs onto the next line", "BUNNY: Wait /* a\n b */ here[] for help."],
  ])("a cue %s names it as a dialogue line's text", async (_what, text) => {
    expect(displayScopes(await scopesOf(option(text), "help"))).toEqual([DIALOGUE, STORY]);
  });

  test("an option after one with a cue is not read as dialogue", async () => {
    const source = option("BUNNY: Wait[] for help.\n    * Leave[] without a word.\n      Nobody speaks.");
    expect(displayScopes(await scopesOf(source, "without"))).toEqual([STORY]);
    expect(displayScopes(await scopesOf(source, "Nobody"))).toEqual([STORY]);
  });

  test.each(["Wait here[ now] for help.", "BUNNY: Wait here[ now] for help."])(
    "the menu text and the brackets of `%s` keep their names",
    async (text) => {
      const source = option(text);
      expect(displayScopes(await scopesOf(source, "Wait"))).toEqual([MENU]);
      expect(displayScopes(await scopesOf(source, "now"))).toEqual([MENU]);
      expect((await scopesOf(source, "[")).slice(1)).toEqual([
        OPTION,
        "punctuation.definition.template-expression.begin.choice.suppression.sd",
      ]);
      expect((await scopesOf(source, "]")).slice(1)).toEqual([
        OPTION,
        "punctuation.definition.template-expression.end.choice.suppression.sd",
      ]);
    },
  );

  test.each([
    ["styled text", "a *bold* word"],
    ["code", "a `code` word"],
    ["an interpolation", "a {count + 1} word"],
    ["a text command", "a <wait=1> word"],
    ["a comment", "a word // note"],
    ["a block comment", "a /* note */ word"],
    ["an arrow", "a word -> next"],
    ["a tag", "a word # quiet"],
    ["a carry mark", "a word >>"],
  ])("%s in it keeps its own names, in both engines", async (_what, text) => {
    for (const cue of ["", "BUNNY: "]) {
      const source = option(`${cue}Wait[] ${text}`);
      const divergences = await compareEngines(source);
      expect(divergences, formatDivergences(source, divergences)).toEqual([]);
      const own = async (line: string) => {
        const tokens = (await tokenize(line)).flatMap((dump) =>
          dump.tokens.map((token) => ({ text: token.text, scope: token.scopes.at(-1), from: token.startIndex, line: dump.lineText })),
        );
        return tokens
          .filter((token) => token.line.includes(text) && token.from > token.line.indexOf(text) && token.text.trim())
          .map(({ text: written, scope }) => [written, scope]);
      };
      const names = await own(source);
      expect(names.length).toBeGreaterThan(0);
      expect(names).toEqual(await own(`scene start\n  ${cue}Wait ${text}\nend\n`));
    }
  });
});

describe("the editors that read tags paint the text after `]` as story text", () => {
  const { repository } = GRAMMAR_DEFINITION as unknown as { repository: Record<string, { tag?: string; contentTag?: string }> };

  test.each(["ChoiceInnerText", "ChoiceSpokenInnerText"])("%s gives its content a story line's tag", (rule) => {
    expect(repository[rule]?.contentTag).toBe(repository["TextChunk"]?.tag);
  });

  test.each(["Wait[] for help.", "BUNNY: Wait[] for help."])("the tree names the text after `]` of `%s` ChoiceInnerText", (text) => {
    const source = option(text);
    const names: string[] = [];
    for (let node = parseSource(source).resolveInner(source.indexOf("help"), 1); node.parent; node = node.parent) names.push(node.name);
    expect(names).toEqual(expect.arrayContaining(["ChoiceInnerText_content", "ChoiceInnerText", "ChoiceSuppression", "Choice"]));
  });
});
