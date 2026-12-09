import { describe, expect, test } from "vitest";
import { readGrammarSource } from "./grammarSource";

const SOURCE = readGrammarSource();
const repository = SOURCE.repository as Record<string, any>;
const variables = SOURCE.variables as Record<string, string>;

const SPANS = ["Raw", "Bold", "Italic", "Underline", "Strikethrough", "Centered", "EmphasisTilde", "EmphasisColon"];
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
    if (value.startsWith(prefix) && [...SPAN_CONTENTS, ...SPANS].includes(value.slice(prefix.length))) {
      return `#${value.slice(prefix.length)}`;
    }
    return value.split(`{{${region.variable}`).join("{{");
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

describe("each choice region's span rules are the display span rules with the region's names", () => {
  test.each(REGIONS.flatMap((region) => SPANS.map((span) => [`${region.rule}${span}`, span, region] as const)))(
    "%s is %s with the region's content and end",
    (copy, span, region) => {
      expect(repository[copy]).toBeDefined();
      expect(asDisplay(repository[copy], region)).toEqual(repository[span]);
    },
  );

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

  test.each(REGIONS.map((region) => [region.variable, region] as const))(
    "%sSPAN_END ends a span where display text does or before the whitespace that ends the region's text",
    (_name, region) => {
      expect(variables["SPAN_END"]).toBe(
        "(?:{{EOL}}|{{WS}}*{{SPAN_END_MARK}}|{{GLUE}}|{{INLINE_GLUED_ALTERNATOR_START}})",
      );
      expect(variables[`${region.variable}SPAN_END`]).toBe(
        `(?:{{SPAN_END}}|{{WS}}*{{${region.variable}TEXT_END}})`,
      );
    },
  );
});

const ARM_SPANS = SPANS.filter((span) => span !== "Raw");

const asArmDisplay = (value: unknown): unknown => {
  if (typeof value === "string") {
    if (value.startsWith("#Arm") && ARM_SPANS.includes(value.slice("#Arm".length))) {
      return `#${value.slice("#Arm".length)}`;
    }
    return value.split("{{ARM_SPAN_END}}").join("{{SPAN_END}}");
  }
  if (Array.isArray(value)) return value.map(asArmDisplay);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, asArmDisplay(item)]));
  }
  return value;
};

describe("an alternator arm's span rules are the display span rules that also end at the arm's bar and closing glue", () => {
  test.each(ARM_SPANS.map((span) => [`Arm${span}`, span] as const))("%s is %s ending at ARM_SPAN_END", (copy, span) => {
    expect(repository[copy]).toBeDefined();
    expect(asArmDisplay(repository[copy])).toEqual(repository[span]);
  });

  test("ArmInlineText reads text as InlineText does, with the arm's span copies", () => {
    const display = includes("InlineText").flatMap((include) =>
      include === "#Styling" ? includes("Styling") : include === "#Emphasis" ? includes("Emphasis") : [include],
    );
    expect(includes("ArmInlineText").map((include) => asArmDisplay(include))).toEqual(display);
  });

  test("ARM_SPAN_END ends a span where display text does, and at the arm's bar and closing glue", () => {
    expect(variables["ARM_SPAN_END"]).toBe("(?:{{SPAN_END}}|{{WS}}*(?:[|]|{{ALTERNATOR_GLUE}}))");
  });

  test.each(["LuauSparkdownInlineGluedAlternatorArm", "LuauSparkdownAlternatorArm"])(
    "%s reads its text through ArmInlineText",
    (arm) => {
      expect(includes(arm)).toContain("#ArmInlineText");
      expect(includes(arm)).not.toContain("#InlineText");
    },
  );
});
