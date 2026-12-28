import { readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { describe, expect, test } from "vitest";
import YAML from "yaml";
import { patternForm } from "../../../../definitions/scripts/compare-grammar/patternForm";
import { buildGrammarTopics } from "../../../../definitions/src/grammarFormat";
import { readGrammarSource as readBuiltSource } from "../../../../definitions/src/grammarSource";
import { updateGrammarVariables } from "../../../../definitions/src/grammarVariables";
import { expandGrammarVariants } from "../../../../definitions/src/grammarVariants";
import { GRAMMAR_SOURCE_PATHS, readGrammarSource, readTopicSources } from "./grammarSource";

const SOURCE = readGrammarSource();
const repository = SOURCE.repository as Record<string, any>;
const variables = SOURCE.variables as Record<string, string>;

const TOPICS = readTopicSources();
const TOPIC_VARIABLES = Object.assign({}, ...TOPICS.map((topic) => topic["variables"])) as Record<string, string | string[]>;
const TOPIC_SETS = Object.assign({}, ...TOPICS.map((topic) => topic["variants"])) as Record<
  string,
  { with?: Record<string, string | string[]> }
>;

const LUAU_LISTS = readBuiltSource(dirname(GRAMMAR_SOURCE_PATHS[0]!)).luauLists ?? new Set<string>();

const PATTERN_KEYS = ["match", "begin", "end"];

const withForms = (value: unknown, key = ""): unknown => {
  if (typeof value === "string") return PATTERN_KEYS.includes(key) ? patternForm(value) : value;
  if (Array.isArray(value)) return value.map((item) => withForms(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, withForms(item, name)]));
  }
  return value;
};

const rulesWith = (changed: Record<string, string>): Record<string, any> => {
  const files = GRAMMAR_SOURCE_PATHS.map((path) => {
    const source = YAML.parse(readFileSync(path, "utf8"));
    const own = Object.entries(changed).filter(([name]) => source.variables?.[name] !== undefined);
    return { file: basename(path), source: { ...source, variables: { ...source.variables, ...Object.fromEntries(own) } } };
  });
  const missing = Object.keys(changed).filter((name) => files.every(({ source }) => source.variables[name] === undefined));
  if (missing.length > 0) throw new Error(`the grammar has no variable ${missing.join(", ")}`);
  const [story, luau, ...topics] = files;
  const old = {
    variables: { ...story!.source.variables, ...luau!.source.variables },
    repository: { ...story!.source.repository, ...luau!.source.repository },
  };
  const built = buildGrammarTopics(topics, { ...old, luauLists: LUAU_LISTS, fileOf: () => story!.file });
  const grammar = {
    ...story!.source,
    variables: { ...old.variables, ...built.variables },
    repository: { ...old.repository, ...built.repository },
  };
  expandGrammarVariants(grammar.repository);
  const names = { luauLists: LUAU_LISTS, calledGroups: built.calledGroups };
  return withForms(updateGrammarVariables(grammar, names).repository) as Record<string, any>;
};

const renamed = (rule: any, prefix: string, names: string[]) =>
  JSON.parse(JSON.stringify(rule), (key, value) => {
    const name = key === "include" ? String(value).slice(1) : "";
    return names.includes(name) ? `#${prefix}${name}` : value;
  });

const SPANS = ["Raw", "Bold", "Italic", "Underline", "Strikethrough", "Centered", "EmphasisTilde", "EmphasisColon"];
const NESTED_SPANS = SPANS.filter((span) => span !== "Raw").map((span) => `Nested${span}`);
const SPAN_CONTENTS = ["SpanContent", "SpanRest", "RawContent"];

interface Region {
  rule: string;
  end: string;
}

const REGIONS: Region[] = [
  { rule: "ChoiceStart", end: "{{CHOICE_START_TEXT_END}}" },
  { rule: "ChoiceOnly", end: "{{CHOICE_ONLY_TEXT_END}}" },
  { rule: "ChoiceInner", end: "{{CHOICE_INNER_TEXT_END}}" },
];

const REGION_RULES = rulesWith({
  CHOICE_START_SPAN_END: "{{SPAN_END}}",
  CHOICE_SPAN_SCAN_PIECE: "{{SPAN_SCAN_PIECE}}",
});

const BUILT = rulesWith({});

const includes = (rule: string): string[] =>
  (repository[rule]?.patterns ?? []).map((pattern: { include?: string }) => pattern.include);

const displaySpanOrder = (): string[] =>
  [...includes("InlineText"), ...includes("Styling"), ...includes("Emphasis")]
    .map((include) => include.slice(1))
    .filter((name) => SPANS.includes(name));

describe("a display span holds the nested copies of the other marks' spans, and a nested copy holds none", () => {
  test.each(SPANS.filter((span) => span !== "Raw").map((span) => [span] as const))("%s and Nested%s", (span) => {
    const others = NESTED_SPANS.filter((nested) => nested !== `Nested${span}`).map((nested) => `#${nested}`);
    expect(includes(span).filter((include) => include.startsWith("#Nested")).sort()).toEqual(others.sort());
    expect(includes(`Nested${span}`)).toEqual(includes(span).filter((include) => !include.startsWith("#Nested")));
    expect(BUILT[`Nested${span}`]).toEqual({
      ...BUILT[span],
      begin: BUILT[`Nested${span}`].begin,
      patterns: BUILT[`Nested${span}`].patterns,
    });
    expect(BUILT[`Nested${span}`].begin).not.toBe(BUILT[span].begin);
  });
});

describe("each choice region's span rules are the display span rules with the region's names", () => {
  test.each(
    REGIONS.flatMap((region) => [...SPANS, ...NESTED_SPANS].map((span) => [`${region.rule}${span}`, span, region] as const)),
  )("%s is %s with the region's content and end", (copy, span, region) => {
    expect(REGION_RULES[copy]).toBeDefined();
    expect(REGION_RULES[copy]).toEqual(
      renamed(REGION_RULES[span], region.rule, [...SPAN_CONTENTS, ...SPANS, ...NESTED_SPANS]),
    );
  });

  test.each(REGIONS.map((region) => [region.rule, region] as const))(
    "%sSpans lists every span copy in the order display text tries the spans",
    (_name, region) => {
      expect([...displaySpanOrder()].sort()).toEqual([...SPANS].sort());
      const marks = `${region.rule}Marks`;
      const spans = includes(`${region.rule}Spans`).flatMap((include) => (include === `#${marks}` ? includes(marks) : [include]));
      expect(spans).toEqual(displaySpanOrder().map((span) => `#${region.rule}${span}`));
    },
  );

  test("a choice region's scan reads a unit as the display scan does, and first an interpolation its text keeps whole", () => {
    const display = TOPIC_VARIABLES["SPAN_SCAN_PIECE"] as string[];
    const at = display.indexOf("{{SCAN_INTERPOLATION}}");
    expect(at).toBeGreaterThan(0);
    expect(TOPIC_VARIABLES["CHOICE_SPAN_SCAN_PIECE"]).toEqual([
      ...display.slice(0, at),
      "{{CHOICE_PLAIN_INTERPOLATION}}",
      ...display.slice(at),
    ]);
  });

  test("a span ends where display text does or before the whitespace that ends the region's text", () => {
    expect(TOPIC_VARIABLES["CHOICE_START_SPAN_END"]).toEqual(["{{SPAN_END}}", "{{WS}}*{{CHOICE_START_TEXT_END}}"]);
  });

  test.each(REGIONS.map((region) => [region.rule, region] as const))("%s's copies end at that region's own end", (_name, region) => {
    expect(TOPIC_SETS[region.rule]!.with!["CHOICE_START_TEXT_END"] ?? "{{CHOICE_START_TEXT_END}}").toBe(region.end);
    const others = REGIONS.filter((other) => other !== region).map((other) => BUILT[`${other.rule}Bold`].end);
    expect(others).not.toContain(BUILT[`${region.rule}Bold`].end);
  });
});

const ARM_SPANS = [...SPANS.filter((span) => span !== "Raw"), ...NESTED_SPANS];

interface ArmCopies {
  prefix: string;
  variable: string;
  end: string;
  arm: string;
  endsAt: string;
}

const ARM_COPIES: ArmCopies[] = [
  {
    prefix: "Arm",
    variable: "ARM_",
    end: "ARM_SPAN_END",
    arm: "LuauSparkdownAlternatorArm",
    endsAt: "(?:{{SPAN_END}}|{{WS}}*[|]|{{END}}(?:$|{{WS}}))",
  },
  {
    prefix: "GluedArm",
    variable: "GLUED_ARM_",
    end: "GLUED_ARM_SPAN_END",
    arm: "LuauSparkdownInlineGluedAlternatorArm",
    endsAt: "(?:{{SPAN_END}}|{{WS}}*(?:[|]|{{ALTERNATOR_GLUE}}))",
  },
];

const ARM_RULES = rulesWith(Object.fromEntries(ARM_COPIES.map(({ end }) => [end, "{{SPAN_END}}"])));

describe("an alternator arm's span rules are the display span rules that also end where the arm ends", () => {
  test.each(ARM_COPIES.flatMap((copies) => ARM_SPANS.map((span) => [`${copies.prefix}${span}`, span, copies] as const)))(
    "%s is %s ending at its arm's span end",
    (copy, span, copies) => {
      expect(ARM_RULES[copy]).toBeDefined();
      expect(ARM_RULES[copy]).toEqual(renamed(ARM_RULES[span], copies.prefix, ARM_SPANS));
    },
  );

  test.each(ARM_COPIES.map((copies) => [copies.prefix, copies] as const))(
    "%sInlineText reads text as InlineText does, with the arm's span copies",
    (_prefix, copies) => {
      const display = includes("InlineText").flatMap((include) =>
        include === "#Styling" ? includes("Styling") : include === "#Emphasis" ? includes("Emphasis") : [include],
      );
      const withCopies = display.map((include) => (ARM_SPANS.includes(include.slice(1)) ? `#${copies.prefix}${include.slice(1)}` : include));
      expect(includes(`${copies.prefix}InlineText`)).toEqual(withCopies);
    },
  );

  test.each(ARM_COPIES.map((copies) => [copies.end, copies] as const))(
    "%s ends a span where display text does, and where its arm ends",
    (_end, copies) => {
      expect(variables[copies.end]).toBe(copies.endsAt);
    },
  );

  test.each(ARM_COPIES.map((copies) => [copies.arm, copies] as const))(
    "%s reads its text through its own span copies",
    (arm, copies) => {
      expect(includes(arm)).toContain(`#${copies.prefix}InlineText`);
      expect(includes(arm)).not.toContain("#InlineText");
    },
  );
});

const STORY_TEXT_SPANS = [...SPANS.filter((span) => span !== "Raw"), ...NESTED_SPANS];

const STORY_TEXT_RULES = rulesWith({
  STORY_TEXT_SPAN_END: "{{SPAN_END}}",
  ARM_SPAN_END: "{{SPAN_END}}",
  _STORY_TEXT_SPAN_CLOSES_AHEAD_: "{{_ARM_SPAN_CLOSES_AHEAD_}}",
  _STORY_TEXT_NESTED_SPAN_CLOSES_AHEAD_: "{{_ARM_NESTED_SPAN_CLOSES_AHEAD_}}",
});

const withoutRawSpan = (rule: { patterns?: { include?: string }[] }) => ({
  ...rule,
  patterns: rule.patterns?.filter((pattern) => pattern.include !== "#Raw"),
});

describe("a story-text literal's span rules are the display span rules that also end at the literal's backtick", () => {
  test.each(STORY_TEXT_SPANS.map((span) => [`StoryText${span}`, span] as const))(
    "%s is %s ending at the literal's span end, holding no raw span",
    (copy, span) => {
      expect(STORY_TEXT_RULES[copy]).toBeDefined();
      expect(STORY_TEXT_RULES[copy]).toEqual(
        renamed(withoutRawSpan(STORY_TEXT_RULES[span]), "StoryText", ["SpanContent", ...STORY_TEXT_SPANS]),
      );
    },
  );
});
