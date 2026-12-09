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
        "(?:{{EOL}}|{{WS}}*{{SPAN_END_MARK}}|{{WS}}*{{GLUE}}|{{INLINE_GLUED_ALTERNATOR_START}})",
      );
      expect(variables[`${region.variable}SPAN_END`]).toBe(
        `(?:{{SPAN_END}}|{{WS}}*{{${region.variable}TEXT_END}})`,
      );
    },
  );
});

const ARM_SPANS = SPANS.filter((span) => span !== "Raw");

interface ArmCopies {
  prefix: string;
  end: string;
  arm: string;
  endsAt: string;
}

const ARM_COPIES: ArmCopies[] = [
  {
    prefix: "Arm",
    end: "ARM_SPAN_END",
    arm: "LuauSparkdownAlternatorArm",
    endsAt: "(?:{{SPAN_END}}|{{WS}}*[|]|{{END}}(?:$|{{WS}}))",
  },
  {
    prefix: "GluedArm",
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
    return value.split(`{{${copies.end}}}`).join("{{SPAN_END}}");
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
