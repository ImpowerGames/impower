import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, continueShowedSomething, type RecordingContext } from "../runtime/runtimeRecordingHarness";
import { cueText } from "../runtime/runtimeTestHarness";
import { compileScript, errorsOf, warningsOf } from "../program/programHarness";
import { vscodeScopeStacksPerChar } from "../compiler/scopeEquality";
import { parseSource } from "../compiler/grammarSnapshot";

const script = (option: string) =>
  [
    "define character.bunny {",
    '  name = "BUNNY"',
    "}",
    "define character.long {",
    '  name = "if has_pick BUNNY"',
    "}",
    "store gold = 1",
    "store you = false",
    "store has_pick = false",
    "scene start",
    "  choose",
    `    ${option}`,
    "    * Leave",
    "  end",
    "  done",
    "end",
    "",
  ].join("\n");

const play = (context: RecordingContext, source: string) => {
  const { program } = compileScript(source);
  expect(errorsOf(program)).toEqual([]);
  expect(warningsOf(program)).toEqual([]);
  const { story } = makeRuntimeStoryFromSource(source, context);
  const errors: string[] = [];
  story.onError = (message) => errors.push(message);
  while (story.canContinue) story.Continue();
  const menu = story.currentChoices.map((choice) => choice.text);
  story.ChooseChoiceIndex(0);
  const lines: { text: string; character?: string }[] = [];
  while (story.canContinue) {
    const text = (story.Continue() ?? "").trim();
    if (!continueShowedSomething(story)) continue;
    const cue = story.currentDisplayInstructions[0]?.value.get("cue");
    lines.push(cue ? { text, character: cueText(cue.value) } : { text });
  }
  expect(errors).toEqual([]);
  return { menu, lines };
};

const ROWS: { text: string; words: string; character?: string }[] = [
  { text: "if gold > 5 Buy a horse", words: "if gold > 5 Buy a horse" },
  { text: "if you dare", words: "if you dare" },
  { text: "if has_pick BUNNY: Pick the lock", words: "Pick the lock", character: "if has_pick BUNNY" },
  { text: "if (gold > 5) Buy a horse", words: "if (gold > 5) Buy a horse" },
  { text: "if allowed( First", words: "if allowed( First" },
];

describe("an `if` at the start of an option is text", () => {
  for (const mark of ["* ", "+ ", "* (label) "]) {
    for (const { text, words, character } of ROWS) {
      test(`${mark}${text}`, (context) => {
        const { menu, lines } = play(context, script(`${mark}${text}`));
        expect(menu).toEqual([words, "Leave"]);
        expect(lines).toEqual([character ? { text: words, character } : { text: words }]);
      });
    }
  }
});

test.each(["* if gold > 5 Buy a horse", "* (label) if you dare", "* if has_pick BUNNY: Pick the lock"])(
  "both engines read no code in %s",
  async (option) => {
    const source = script(option);
    const from = source.indexOf(option);
    const inOption = (node: { from: number; to: number }) => node.from >= from && node.to <= from + option.length;
    const names: string[] = [];
    parseSource(source).iterate({
      enter: (node) => {
        if (inOption(node)) names.push(node.name);
      },
    });
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((name) => name.startsWith("Luau"))).toEqual([]);
    const scopes = await vscodeScopeStacksPerChar(source);
    const word = source.indexOf("if ", from);
    expect(scopes.slice(word, word + 2).flat().filter((scope) => /keyword|luau/.test(scope))).toEqual([]);
  },
);

test("a line of only `{…}` under an empty mark is the option's text", (context) => {
  const { menu, lines } = play(context, script("*\n      {gold}"));
  expect(menu).toEqual(["1", "Leave"]);
  expect(lines).toEqual([{ text: "1" }]);
});

test("an option whose text stands on the next line still reads it, and a label before a cue still reads the cue", (context) => {
  expect(play(context, script("*\n      if you dare"))).toEqual({ menu: ["if you dare", "Leave"], lines: [{ text: "if you dare" }] });
  expect(play(context, script("* (label) BUNNY: Text"))).toEqual({
    menu: ["Text", "Leave"],
    lines: [{ text: "Text", character: "BUNNY" }],
  });
});
