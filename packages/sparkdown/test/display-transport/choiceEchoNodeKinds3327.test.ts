import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { continueShowedSomething, makeRuntimeStoryFromSource, type RecordingContext } from "../runtime/runtimeRecordingHarness";
import { cueText, shownParts } from "../runtime/runtimeTestHarness";
import type { StoryPart } from "../../src/display/storyParts";
import { isExplicitRuleName } from "../../src/compiler/syntax/ruleNames";
import { parseSource } from "../compiler/grammarSnapshot";

const __dirname = dirname(fileURLToPath(import.meta.url));
const grammar = JSON.parse(
  readFileSync(join(__dirname, "../../language/sparkdown.language-grammar.json"), "utf8"),
) as { repository: Record<string, GrammarRule> };

interface GrammarRule {
  match?: string;
  begin?: string;
  node?: string;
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
  const walked = new Set<string>();
  const walk = (name: string): void => {
    if (walked.has(name)) return;
    walked.add(name);
    const rule = grammar.repository[name];
    if (!rule) return;
    const kind = rule.node ?? name;
    if (rule.match || rule.begin) reached.add(kind);
    if (SEALED_KINDS.has(kind)) return;
    for (const next of includes(rule)) walk(next);
  };
  for (const root of OPTION_TEXT_ROOTS) walk(root);
  return [...reached].sort();
}

type Routing = "speaker" | "narration";

interface Sample {
  option: string;
  routing: Routing;
}

const speaker = (option: string): Sample => ({ option, routing: "speaker" });
const narration = (option: string): Sample => ({ option, routing: "narration" });

const startSpan = (open: string, close = open): Sample[] => [
  speaker(`${open}Pick${close}`),
  narration(`${open}<wait=1>${close} [Say nothing] -> next`),
];

const innerSpan = (open: string, close = open): Sample[] => [
  speaker(`[Say nothing] ${open}now${close} -> next`),
  narration(`[Say nothing] ${open}<wait=1>${close} -> next`),
];

const KINDS: Record<string, Sample[]> = {
  AudioCommand: [narration("[Say nothing] ((play chime)) -> next")],
  ImageCommand: [narration("[Say nothing] [[show bg]] -> next")],
  TextCommand: [narration("[Say nothing] <wait=1> -> next")],
  Carry: [narration("[Say nothing] >>")],
  Divert: [narration("[Say nothing] -> next")],
  Tags: [narration("[Say nothing] # quiet")],
  SparkdownInlineComment: [narration("[Say nothing] // note")],
  SparkdownBlockComment: [narration("[Say nothing] /* note */ -> next")],
  ChoiceDivertWhitespace: [narration("[Say nothing]   -> next")],
  RequiredWhitespace: [narration("[Say nothing] -> next")],
  ExtraWhitespace: [narration("[Say nothing] ((play chime))   ")],
  Space: [narration("[Say nothing] -> next")],
  ChoiceSuppression: [narration("[Say nothing] -> next")],
  ChoiceOnlyText: [narration("[Say nothing] -> next")],
  ChoiceOnlyTextContent: [narration("[Say nothing] -> next")],
  ChoiceOnlyBold: [narration("[Say *nothing*] -> next")],
  ChoiceOnlyItalic: [narration("[Say /nothing/] -> next")],
  ChoiceOnlyStrikethrough: [narration("[Say -nothing-] -> next")],
  ChoiceOnlyUnderline: [narration("[Say _nothing_] -> next")],
  ChoiceOnlyCentered: [narration("[Say ^nothing^] -> next")],
  ChoiceOnlyEmphasisTilde: [narration("[Say ~~nothing~~] -> next")],
  ChoiceOnlyEmphasisColon: [narration("[Say ::nothing::] -> next")],
  ChoiceOnlyRaw: [narration("[Say `nothing`] -> next")],
  ChoiceOnlySpanText: [narration("[Say *nothing*] -> next")],
  ChoiceInnerText: [narration("[Say nothing] ((play chime)) -> next")],
  ChoiceInnerTextContent: [narration("[Say nothing] <wait=1> -> next")],
  SpanOpenMark: [
    speaker("[Say nothing] *now* -> next"),
    narration("*<wait=1>* [Say nothing] -> next"),
    narration("[Say nothing] *((play chime))* -> next"),
    narration("[Say nothing] *[[show bg]]* -> next"),
    narration("[Say nothing] */* note */* -> next"),
    narration("` ` [Say nothing] -> next"),
    narration("[Say nothing] ` ` -> next"),
  ],
  SpanCloseMark: [speaker("[Say nothing] *now* -> next"), narration("[Say nothing] *<wait=1>* -> next")],

  ChoiceStartText: [speaker("Pick")],
  ChoiceStartTextContent: [speaker("Pick")],
  Word: [speaker("[Say nothing] now -> next")],
  Punctuation: [speaker("[Say nothing] ... -> next")],
  Escape: [speaker("[Say nothing] \\: -> next")],
  Glue: [speaker("[Say nothing] .. -> next")],
  LiteralDirectiveOpener: [speaker("[Say nothing] (( -> next")],
  ChoiceSpanMarkText: [speaker("[Say nothing] * -> next")],
  ChoiceTextDots: [speaker("Go .. *on*")],
  ChoiceStartBold: startSpan("*"),
  ChoiceStartItalic: startSpan("/"),
  ChoiceStartStrikethrough: startSpan("-"),
  ChoiceStartUnderline: startSpan("_"),
  ChoiceStartCentered: startSpan("^"),
  ChoiceStartEmphasisTilde: startSpan("~~"),
  ChoiceStartEmphasisColon: startSpan("::"),
  ChoiceStartRaw: [speaker("`Pick`"), narration("` ` [Say nothing] -> next")],
  ChoiceStartSpanText: [speaker("*Pick*")],
  ChoiceInnerBold: innerSpan("*"),
  ChoiceInnerItalic: innerSpan("/"),
  ChoiceInnerStrikethrough: innerSpan("-"),
  ChoiceInnerUnderline: innerSpan("_"),
  ChoiceInnerCentered: innerSpan("^"),
  ChoiceInnerEmphasisTilde: innerSpan("~~"),
  ChoiceInnerEmphasisColon: innerSpan("::"),
  ChoiceInnerRaw: [speaker("[Say nothing] `now` -> next"), narration("[Say nothing] ` ` -> next")],
  ChoiceInnerSpanText: [speaker("[Say nothing] *now* -> next")],
  LuauInterpolatedStringExpression: [speaker("[Say nothing] {\"\"} -> next")],
  LuauFunctionCallShorthand: [speaker("[Say nothing] {{tostring(1)}} -> next")],
  LuauSparkdownInlineGluedSequentialAlternatorBlock: [speaker("[Say nothing] .. queue | a | b .. -> next")],
  LuauSparkdownInlineGluedConditionalAlternatorBlock: [speaker("[Say nothing] .. plural(1) | one | many .. -> next")],
};

const NESTED_MARKS: [span: string, mark: string][] = [
  ["Bold", "*"],
  ["Italic", "/"],
  ["Strikethrough", "-"],
  ["Underline", "_"],
  ["Centered", "^"],
  ["EmphasisTilde", "~~"],
  ["EmphasisColon", "::"],
];

const nestedSpan = (span: string, mark: string) => {
  const [around, parent] = span === "Italic" ? ["*", "Bold"] : ["/", "Italic"];
  return { text: `${around}a ${mark}b${mark} c${around}`, parent };
};

const ONLY_INSIDE: Record<string, { option: string; parent: string }> = {
  Whitespace: { option: "[Say nothing] .. -> next", parent: "Glue" },
  GlueMark: { option: "[Say nothing] .. -> next", parent: "Glue" },
  ChoiceSuppressionClose: { option: "[Say nothing] -> next", parent: "ChoiceInnerText" },
  EscapeMark: { option: "[Say nothing] \\: -> next", parent: "Escape" },
  SpanMarkText: { option: "[Say nothing] *now* -> next", parent: "ChoiceInnerBold" },
  ...Object.fromEntries(
    NESTED_MARKS.flatMap(([span, mark]) => {
      const { text, parent } = nestedSpan(span, mark);
      return [
        [`ChoiceStartNested${span}`, { option: text, parent: `ChoiceStart${parent}` }],
        [`ChoiceOnlyNested${span}`, { option: `[Say ${text}] -> next`, parent: `ChoiceOnly${parent}` }],
        [`ChoiceInnerNested${span}`, { option: `[Say nothing] ${text} -> next`, parent: `ChoiceInner${parent}` }],
      ];
    }),
  ),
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
  ...Object.fromEntries(
    NESTED_MARKS.map(([span, mark]) => [
      `Nested${span}`,
      { option: nestedSpan(span, mark).text, readAs: `ChoiceStartNested${span}` },
    ]),
  ),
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

interface TreeNode {
  name: string;
  parent: TreeNode | null;
}

const nodesIn = (option: string): { name: string; ancestors: string[] }[] => {
  const source = script(`${CUE}${option}`);
  const from = source.indexOf(CUE) + CUE.length;
  const to = from + option.length;
  const nodes: { name: string; ancestors: string[] }[] = [];
  parseSource(source).iterate({
    enter: (ref: { name: string; from: number; to: number; node: TreeNode }) => {
      if (ref.from < from || ref.to > to || ref.from >= ref.to) return;
      const ancestors: string[] = [];
      for (let up = ref.node.parent; up; up = up.parent) ancestors.push(up.name);
      nodes.push({ name: ref.name, ancestors });
    },
  });
  return nodes;
};

function play(context: RecordingContext, source: string) {
  const { story } = makeRuntimeStoryFromSource(source, context);
  const errors: string[] = [];
  story.onError = (m) => errors.push(m);
  const played = { menus: [] as string[][], shown: [] as Record<string, unknown>[][] };
  for (let guard = 0; guard < 50; guard++) {
    if (story.canContinue) {
      story.Continue();
      if (!continueShowedSomething(story)) continue;
      const tables = story.currentDisplayInstructions.map((t) =>
        Object.fromEntries(
          [...t.value.entries()]
            .filter(([k]) => k !== "parts")
            .map(([k, { value: v }]) =>
              k === "cue"
                ? ["character", cueText(v)]
                : [
                    k,
                    Array.isArray(v) && v.every((item) => item !== null && typeof item === "object" && "kind" in item)
                      ? shownParts(v as unknown as StoryPart[])
                      : v,
                  ],
            ),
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
  test("every node kind the grammar can match in an option's text has pinned samples, appears only inside a pinned kind, or reads as another kind in an option", () => {
    const classified = new Set([...Object.keys(KINDS), ...Object.keys(ONLY_INSIDE), ...Object.keys(READ_AS_ANOTHER_KIND)]);
    expect(optionTextNodeKinds().filter((kind) => !classified.has(kind))).toEqual([]);
  });

  test.each(Object.entries(READ_AS_ANOTHER_KIND))("an option's text reads %s's syntax as another kind", (kind, { option, readAs }) => {
    const names = kindsIn(option);
    expect(holds(names, kind), [...names].join(",")).toBe(false);
    expect(holds(names, readAs), [...names].join(",")).toBe(true);
  });

  test.each(Object.entries(ONLY_INSIDE))("%s appears in an option's text only inside its pinned parent kind", (kind, { option, parent }) => {
    const nodes = nodesIn(option).filter((node) => isExplicitRuleName(node.name, kind));
    expect(nodes.length).toBeGreaterThan(0);
    for (const node of nodes) {
      expect(node.ancestors.some((name) => isExplicitRuleName(name, parent)), node.ancestors.join(" < ")).toBe(true);
    }
    expect(KINDS[parent]!.length).toBeGreaterThan(0);
  });

  test.for(Object.entries(KINDS).flatMap(([kind, samples]) => samples.map((sample) => [`${kind} in \`${sample.option}\``, kind, sample] as const)))(
    "%s: the cued echo's routing is pinned",
    ([_label, kind, { option, routing }], context) => {
      const names = kindsIn(option);
      expect(holds(names, kind), [...names].join(",")).toBe(true);
      const cued = play(context, script(`${CUE}${option}`));
      const plain = play(context, script(option));
      expect(cued.menus).toEqual(plain.menus);
      if (routing === "narration") {
        expect(cued.shown).toEqual(plain.shown);
        return;
      }
      const echo = cued.shown[0]![0]!;
      const { target: _target, character: _character, routes_if_shown: routesIfShown, ...rest } = echo;
      expect(echo["target"]).toBe("dialogue");
      expect(echo["character"]).toBe("BUNNY [send]");
      expect(routesIfShown).toBe(true);
      expect(rest).toEqual(plain.shown[0]![0]);
      expect(cued.shown.slice(1)).toEqual(plain.shown.slice(1));
    },
  );
});
