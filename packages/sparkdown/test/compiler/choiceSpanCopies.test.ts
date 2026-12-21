import { describe, expect, test } from "vitest";
import { readGrammarSource } from "./grammarSource";

const SOURCE = readGrammarSource();
const repository = SOURCE.repository as Record<string, any>;
const variables = SOURCE.variables as Record<string, string>;

const SPANS = ["Raw", "Bold", "Italic", "Underline", "Strikethrough", "Centered", "EmphasisTilde", "EmphasisColon"];
const NESTED_SPANS = SPANS.filter((span) => span !== "Raw").map((span) => `Nested${span}`);
const SPAN_CONTENTS = ["SpanContent", "SpanRest", "RawContent"];

interface Region {
  rule: string;
  variable: string;
}

const REGIONS: Region[] = [
  { rule: "ChoiceStart", variable: "CHOICE_START_" },
  { rule: "ChoiceOnly", variable: "CHOICE_ONLY_" },
  { rule: "ChoiceInner", variable: "CHOICE_INNER_" },
];

const asDisplay = (value: unknown, region: Region): unknown => {
  if (typeof value === "string") {
    const prefix = `#${region.rule}`;
    if (value.startsWith(prefix) && [...SPAN_CONTENTS, ...SPANS, ...NESTED_SPANS].includes(value.slice(prefix.length))) {
      return `#${value.slice(prefix.length)}`;
    }
    return value
      .split(`{{_${region.variable}`)
      .join("{{_")
      .split(`{{${region.variable}`)
      .join("{{")
      .split("{{CHOICE_SPAN_SCAN_PIECE}}")
      .join("{{OUTER_SPAN_SCAN_PIECE}}");
  }
  if (Array.isArray(value)) return value.map((item) => asDisplay(item, region));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, asDisplay(item, region)]));
  }
  return value;
};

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
    expect(repository[`Nested${span}`].begin).toBe(
      repository[span].begin.replace("{{_SPAN_CLOSES_AHEAD_}}", "{{_NESTED_SPAN_CLOSES_AHEAD_}}"),
    );
  });
});

describe("each choice region's span rules are the display span rules with the region's names", () => {
  test.each(
    REGIONS.flatMap((region) => [...SPANS, ...NESTED_SPANS].map((span) => [`${region.rule}${span}`, span, region] as const)),
  )("%s is %s with the region's content and end", (copy, span, region) => {
    expect(repository[copy]).toBeDefined();
    expect(asDisplay(repository[copy], region)).toEqual(repository[span]);
  });

  test.each(
    REGIONS.flatMap((region) =>
      ["_SPAN_CLOSES_AHEAD_", "_NESTED_SPAN_CLOSES_AHEAD_", "_NESTED_SPAN_5_"].map(
        (scan) => [`_${region.variable}${scan.slice(1)}`, scan, region] as const,
      ),
    ),
  )("%s is %s with the region's end", (copy, scan, region) => {
    expect(variables[copy]).toBeDefined();
    expect(asDisplay(variables[copy], region)).toBe(variables[scan]);
  });

  test.each(REGIONS.map((region) => [region.rule, region] as const))(
    "%sSpans lists every span copy in the order display text tries the spans",
    (_name, region) => {
      expect([...displaySpanOrder()].sort()).toEqual([...SPANS].sort());
      expect(includes(`${region.rule}Spans`)).toEqual(displaySpanOrder().map((span) => `#${region.rule}${span}`));
    },
  );

  test.each(REGIONS.map((region) => [region.rule, region] as const))(
    "%s's span rules read the display span variables and no region copy of one but their end",
    (_name, region) => {
      const used = new Set<string>();
      const visit = (value: unknown) => {
        for (const [, name] of JSON.stringify(value).matchAll(/\{\{([A-Z_0-9]+)\}\}/g)) {
          if (used.has(name!)) continue;
          used.add(name!);
          visit(variables[name!]);
        }
      };
      SPANS.forEach((span) => visit(repository[`${region.rule}${span}`]));
      const copies = [...used].filter(
        (name) =>
          name.startsWith(region.variable) &&
          name !== `${region.variable}SPAN_END` &&
          variables[name.slice(region.variable.length)] !== undefined,
      );
      expect(used.has(`${region.variable}SPAN_END`)).toBe(true);
      expect(copies).toEqual([]);
    },
  );

  test("a choice region's scan reads a unit as the display scan does, and first an interpolation its text keeps whole", () => {
    expect(variables["CHOICE_SPAN_SCAN_PIECE"]).toBe(
      variables["OUTER_SPAN_SCAN_PIECE"]!.replace("|{{SCAN_INTERPOLATION}}|", "|{{CHOICE_PLAIN_INTERPOLATION}}|{{SCAN_INTERPOLATION}}|"),
    );
    expect(variables["SPAN_SCAN_PIECE"]).toBe(
      variables["OUTER_SPAN_SCAN_PIECE"]!.replace("|{{SCAN_INTERPOLATION}}|", "|{{SCAN_NESTED_INTERPOLATION}}|"),
    );
  });

  test.each(REGIONS.map((region) => [region.variable, region] as const))(
    "%sSPAN_END ends a span where display text does or before the whitespace that ends the region's text",
    (_name, region) => {
      expect(variables["SPAN_END"]).toBe(
        "(?:{{EOL}}|{{WS}}*{{SPAN_END_MARK}}|{{WS}}*{{GLUE}}|{{INLINE_GLUED_ALTERNATOR_START}})",
      );
      expect(variables[`${region.variable}SPAN_END`]).toBe(
        `(?:{{SPAN_END}}|{{WS}}*{{${region.variable}TEXT_END}})`,
      );
    },
  );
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

const asArmDisplay = (value: unknown, copies: ArmCopies): unknown => {
  if (typeof value === "string") {
    const prefix = `#${copies.prefix}`;
    if (value.startsWith(prefix) && ARM_SPANS.includes(value.slice(prefix.length))) {
      return `#${value.slice(prefix.length)}`;
    }
    return value
      .split(`{{${copies.end}}}`)
      .join("{{SPAN_END}}")
      .split(`{{_${copies.variable}`)
      .join("{{_");
  }
  if (Array.isArray(value)) return value.map((item) => asArmDisplay(item, copies));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, asArmDisplay(item, copies)]));
  }
  return value;
};

describe("an alternator arm's span rules are the display span rules that also end where the arm ends", () => {
  test.each(ARM_COPIES.flatMap((copies) => ARM_SPANS.map((span) => [`${copies.prefix}${span}`, span, copies] as const)))(
    "%s is %s ending at its arm's span end",
    (copy, span, copies) => {
      expect(repository[copy]).toBeDefined();
      expect(asArmDisplay(repository[copy], copies)).toEqual(repository[span]);
    },
  );

  test.each(
    ARM_COPIES.flatMap((copies) =>
      ["_SPAN_CLOSES_AHEAD_", "_NESTED_SPAN_CLOSES_AHEAD_", "_NESTED_SPAN_5_"].map(
        (scan) => [`_${copies.variable}${scan.slice(1)}`, scan, copies] as const,
      ),
    ),
  )("%s is %s ending at its arm's span end", (copy, scan, copies) => {
    expect(variables[copy]).toBeDefined();
    expect(asArmDisplay(variables[copy], copies)).toBe(variables[scan]);
  });

  test.each(ARM_COPIES.map((copies) => [copies.prefix, copies] as const))(
    "%sInlineText reads text as InlineText does, with the arm's span copies",
    (_prefix, copies) => {
      const display = includes("InlineText").flatMap((include) =>
        include === "#Styling" ? includes("Styling") : include === "#Emphasis" ? includes("Emphasis") : [include],
      );
      expect(includes(`${copies.prefix}InlineText`).map((include) => asArmDisplay(include, copies))).toEqual(display);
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

const asStoryTextDisplay = (value: unknown): unknown => {
  if (typeof value === "string") {
    if (value === "#StoryTextSpanContent") return "#SpanContent";
    if (value.startsWith("#StoryText") && STORY_TEXT_SPANS.includes(value.slice("#StoryText".length))) {
      return `#${value.slice("#StoryText".length)}`;
    }
    return value.split("{{STORY_TEXT_SPAN_END}}").join("{{SPAN_END}}").split("{{_STORY_TEXT_").join("{{_");
  }
  if (Array.isArray(value)) return value.map(asStoryTextDisplay);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, asStoryTextDisplay(item)]));
  }
  return value;
};

const withoutRawSpan = (rule: { patterns?: { include?: string }[] }) => ({
  ...rule,
  patterns: rule.patterns?.filter((pattern) => pattern.include !== "#Raw"),
});

describe("a story-text literal's span rules are the display span rules that also end at the literal's backtick", () => {
  test.each(STORY_TEXT_SPANS.map((span) => [`StoryText${span}`, span] as const))(
    "%s is %s ending at the literal's span end, holding no raw span",
    (copy, span) => {
      expect(repository[copy]).toBeDefined();
      expect(asStoryTextDisplay(repository[copy])).toEqual(withoutRawSpan(repository[span]));
    },
  );
});
