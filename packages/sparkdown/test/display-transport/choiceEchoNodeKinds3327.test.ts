import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { continueShowedSomething } from "../runtime/runtimeTestHarness";
import { testCompiler, testStory } from "../engineUnderTest";
import { ObjectValue, StringValue } from "../../src/runtime/Value";
import { writtenText } from "../../src/display/displayStyle";
import { isExplicitRuleName } from "../../src/compiler/utils/explicitRuleNames";
import { parseSource } from "../compiler/grammarSnapshot";

const __dirname = dirname(fileURLToPath(import.meta.url));
const grammar = JSON.parse(
  readFileSync(join(__dirname, "../../language/sparkdown.language-grammar.json"), "utf8"),
) as { repository: Record<string, GrammarRule> };

interface GrammarRule {
  match?: string;
  begin?: string;
  include?: string;
  patterns?: GrammarRule[];
  captures?: Record<string, GrammarRule>;
  beginCaptures?: Record<string, GrammarRule>;
  endCaptures?: Record<string, GrammarRule>;
  whileCaptures?: Record<string, GrammarRule>;
}

const OPTION_TEXT_ROOTS = ["ChoiceStartText", "ChoiceSuppression", "ChoiceDivertWhitespace", "Divert", "ExtraWhitespace"];

const SEALED_KINDS = new Set([
  "AudioCommand",
  "ImageCommand",
  "TextCommand",
  "Carry",
  "Divert",
  "Thread",
  "Tags",
  "SparkdownInlineComment",
  "SparkdownBlockComment",
  "LuauInterpolatedStringExpression",
  "LuauFunctionCallShorthand",
  "LuauSparkdownInlineGluedSequentialAlternatorBlock",
  "LuauSparkdownInlineGluedConditionalAlternatorBlock",
]);

function optionTextNodeKinds(): string[] {
  const reached = new Set<string>();
  const includes = (rule: GrammarRule): string[] => {
    const out: string[] = [];
    const visit = (r: GrammarRule | undefined): void => {
      if (!r) return;
      for (const p of r.patterns ?? []) {
        if (p.include) out.push(p.include.replace(/^#/, ""));
        else visit(p);
      }
      for (const group of [r.captures, r.beginCaptures, r.endCaptures, r.whileCaptures]) {
        for (const capture of Object.values(group ?? {})) visit(capture);
      }
    };
    visit(rule);
    return out;
  };
  const walk = (name: string): void => {
    if (reached.has(name)) return;
    reached.add(name);
    const rule = grammar.repository[name];
    if (!rule || SEALED_KINDS.has(name)) return;
    for (const next of includes(rule)) walk(next);
  };
  for (const root of OPTION_TEXT_ROOTS) walk(root);
  return [...reached].filter((name) => grammar.repository[name]?.match || grammar.repository[name]?.begin).sort();
}

type Routing = "speaker" | "narration";

const KINDS: Record<string, { option: string; routing: Routing }> = {
  AudioCommand: { option: "[Say nothing] ((play chime)) -> next", routing: "narration" },
  ImageCommand: { option: "[Say nothing] [[show bg]] -> next", routing: "narration" },
  TextCommand: { option: "[Say nothing] <wait=1> -> next", routing: "narration" },
  Carry: { option: "[Say nothing] >>", routing: "narration" },
  Divert: { option: "[Say nothing] -> next", routing: "narration" },
  Tags: { option: "[Say nothing] # quiet", routing: "narration" },
  SparkdownInlineComment: { option: "[Say nothing] // note", routing: "narration" },
  SparkdownBlockComment: { option: "[Say nothing] /* note */ -> next", routing: "narration" },
  ChoiceDivertWhitespace: { option: "[Say nothing]   -> next", routing: "narration" },
  RequiredWhitespace: { option: "[Say nothing] -> next", routing: "narration" },
  ExtraWhitespace: { option: "[Say nothing] ((play chime))   ", routing: "narration" },
  Space: { option: "[Say nothing] -> next", routing: "narration" },
  ChoiceSuppression: { option: "[Say nothing] -> next", routing: "narration" },
  ChoiceOnlyText: { option: "[Say nothing] -> next", routing: "narration" },
  ChoiceOnlyTextContent: { option: "[Say nothing] -> next", routing: "narration" },
  ChoiceOnlyBold: { option: "[Say *nothing*] -> next", routing: "narration" },
  ChoiceOnlyItalic: { option: "[Say /nothing/] -> next", routing: "narration" },
  ChoiceOnlyStrikethrough: { option: "[Say -nothing-] -> next", routing: "narration" },
  ChoiceOnlyUnderline: { option: "[Say _nothing_] -> next", routing: "narration" },
  ChoiceOnlyCentered: { option: "[Say ^nothing^] -> next", routing: "narration" },
  ChoiceOnlyEmphasisTilde: { option: "[Say ~~nothing~~] -> next", routing: "narration" },
  ChoiceOnlyEmphasisColon: { option: "[Say ::nothing::] -> next", routing: "narration" },
  ChoiceOnlyRaw: { option: "[Say `nothing`] -> next", routing: "narration" },
  ChoiceOnlySpanText: { option: "[Say *nothing*] -> next", routing: "narration" },
  ChoiceInnerText: { option: "[Say nothing] ((play chime)) -> next", routing: "narration" },
  ChoiceInnerTextContent: { option: "[Say nothing] <wait=1> -> next", routing: "narration" },

  ChoiceStartText: { option: "Pick", routing: "speaker" },
  ChoiceStartTextContent: { option: "Pick", routing: "speaker" },
  Word: { option: "[Say nothing] now -> next", routing: "speaker" },
  Punctuation: { option: "[Say nothing] ... -> next", routing: "speaker" },
  Escape: { option: "[Say nothing] \\: -> next", routing: "speaker" },
  Glue: { option: "[Say nothing] .. -> next", routing: "speaker" },
  Whitespace: { option: "[Say nothing] .. -> next", routing: "speaker" },
  LiteralDirectiveOpener: { option: "[Say nothing] (( -> next", routing: "speaker" },
  ChoiceSpanMarkText: { option: "[Say nothing] * -> next", routing: "speaker" },
  ChoiceTextDots: { option: "Go .. *on*", routing: "speaker" },
  SpanOpenMark: { option: "[Say nothing] *now* -> next", routing: "speaker" },
  SpanCloseMark: { option: "[Say nothing] *now* -> next", routing: "speaker" },
  ChoiceStartBold: { option: "*Pick*", routing: "speaker" },
  ChoiceStartItalic: { option: "/Pick/", routing: "speaker" },
  ChoiceStartStrikethrough: { option: "-Pick-", routing: "speaker" },
  ChoiceStartUnderline: { option: "_Pick_", routing: "speaker" },
  ChoiceStartCentered: { option: "^Pick^", routing: "speaker" },
  ChoiceStartEmphasisTilde: { option: "~~Pick~~", routing: "speaker" },
  ChoiceStartEmphasisColon: { option: "::Pick::", routing: "speaker" },
  ChoiceStartRaw: { option: "`Pick`", routing: "speaker" },
  ChoiceStartSpanText: { option: "*Pick*", routing: "speaker" },
  ChoiceInnerBold: { option: "[Say nothing] *now* -> next", routing: "speaker" },
  ChoiceInnerItalic: { option: "[Say nothing] /now/ -> next", routing: "speaker" },
  ChoiceInnerStrikethrough: { option: "[Say nothing] -now- -> next", routing: "speaker" },
  ChoiceInnerUnderline: { option: "[Say nothing] _now_ -> next", routing: "speaker" },
  ChoiceInnerCentered: { option: "[Say nothing] ^now^ -> next", routing: "speaker" },
  ChoiceInnerEmphasisTilde: { option: "[Say nothing] ~~now~~ -> next", routing: "speaker" },
  ChoiceInnerEmphasisColon: { option: "[Say nothing] ::now:: -> next", routing: "speaker" },
  ChoiceInnerRaw: { option: "[Say nothing] `now` -> next", routing: "speaker" },
  ChoiceInnerSpanText: { option: "[Say nothing] *now* -> next", routing: "speaker" },
  LuauInterpolatedStringExpression: { option: "[Say nothing] {\"\"} -> next", routing: "speaker" },
  LuauFunctionCallShorthand: { option: "[Say nothing] {{tostring(1)}} -> next", routing: "speaker" },
  LuauSparkdownInlineGluedSequentialAlternatorBlock: { option: "[Say nothing] .. queue | a | b .. -> next", routing: "speaker" },
  LuauSparkdownInlineGluedConditionalAlternatorBlock: { option: "[Say nothing] .. plural(1) | one | many .. -> next", routing: "speaker" },
};

const READ_AS_ANOTHER_KIND: Record<string, { option: string; readAs: string }> = {
  Thread: { option: "[Say nothing] <- aside", readAs: "ChoiceSpanMarkText" },
  Bold: { option: "*Pick*", readAs: "ChoiceStartBold" },
  Italic: { option: "/Pick/", readAs: "ChoiceStartItalic" },
  Strikethrough: { option: "-Pick-", readAs: "ChoiceStartStrikethrough" },
  Underline: { option: "_Pick_", readAs: "ChoiceStartUnderline" },
  Centered: { option: "^Pick^", readAs: "ChoiceStartCentered" },
  EmphasisTilde: { option: "~~Pick~~", readAs: "ChoiceStartEmphasisTilde" },
  EmphasisColon: { option: "::Pick::", readAs: "ChoiceStartEmphasisColon" },
  Raw: { option: "`Pick`", readAs: "ChoiceStartRaw" },
  SparkdownBlockCommentOnLine: { option: "*Pick /* a */ now*", readAs: "SparkdownBlockComment" },
  Newline: { option: "Pick", readAs: "ChoiceStartTextContent" },
};

const CUE = "BUNNY [send]: ";

const script = (option: string) =>
  `scene start\n  choose\n    * ${option}\n  end\n  Done.\n  done\nend\n\nscene next\n  RAFFLES: Later.\n  done\nend\n`;

const kindsIn = (option: string): Set<string> => {
  const source = script(`${CUE}${option}`);
  const from = source.indexOf(CUE) + CUE.length;
  const to = from + option.length;
  const names = new Set<string>();
  parseSource(source).iterate({
    enter: (node: { name: string; from: number; to: number }) => {
      if (node.from >= from && node.to <= to && node.from < node.to) names.add(node.name);
    },
  });
  return names;
};

const holds = (names: Set<string>, kind: string) => [...names].some((name) => isExplicitRuleName(name, kind));

function play(source: string) {
  const compiler = testCompiler();
  compiler.configure({
    files: [{ uri: "inmemory:///main.sd", type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" }],
  });
  const result = compiler.compile({ textDocument: { uri: "inmemory:///main.sd" } });
  if (!result.program.chunks) throw new Error("echo fixture failed to compile");
  const story = testStory(result.program.chunks);
  const errors: string[] = [];
  story.onError = (m) => errors.push(m);
  const played = { menus: [] as string[][], shown: [] as Record<string, unknown>[][] };
  for (let guard = 0; guard < 50; guard++) {
    if (story.canContinue) {
      story.Continue();
      if (!continueShowedSomething(story)) continue;
      const tables = story.currentDisplayInstructions.map((t: ObjectValue) =>
        Object.fromEntries(
          [...(t.value?.entries() ?? [])]
            .filter(([k]) => k !== "parts")
            .map(([k, v]) => [k, v instanceof StringValue ? writtenText(v.value ?? "") : (v as { value?: unknown }).value]),
        ),
      );
      if (tables.length > 0) played.shown.push(tables);
    } else if (story.currentChoices.length > 0) {
      played.menus.push(story.currentChoices.map((choice) => choice.text));
      story.ChooseChoiceIndex(0);
    } else {
      break;
    }
  }
  expect(errors).toEqual([]);
  return played;
}

describe("the echo of a cued option, over every node kind an option's text can hold (I-3327)", () => {
  test("every node kind the grammar can match in an option's text has a pinned sample, or a sample showing an option reads it as another kind", () => {
    const classified = new Set([...Object.keys(KINDS), ...Object.keys(READ_AS_ANOTHER_KIND)]);
    expect(optionTextNodeKinds().filter((kind) => !classified.has(kind))).toEqual([]);
  });

  test.each(Object.entries(READ_AS_ANOTHER_KIND))("an option's text reads %s's syntax as another kind", (kind, { option, readAs }) => {
    const names = kindsIn(option);
    expect(holds(names, kind), [...names].join(",")).toBe(false);
    expect(holds(names, readAs), [...names].join(",")).toBe(true);
  });

  test.each(Object.entries(KINDS))("%s: the cued echo's routing is pinned", (kind, { option, routing }) => {
    const names = kindsIn(option);
    expect(holds(names, kind), [...names].join(",")).toBe(true);
    const cued = play(script(`${CUE}${option}`));
    const plain = play(script(option));
    expect(cued.menus).toEqual(plain.menus);
    if (routing === "narration") {
      expect(cued.shown).toEqual(plain.shown);
      return;
    }
    const echo = cued.shown[0]![0]!;
    const { target: _target, character: _character, ...rest } = echo;
    expect(echo["target"]).toBe("dialogue");
    expect(echo["character"]).toBe("BUNNY [send]");
    expect(rest).toEqual(plain.shown[0]![0]);
    expect(cued.shown.slice(1)).toEqual(plain.shown.slice(1));
  });
});
