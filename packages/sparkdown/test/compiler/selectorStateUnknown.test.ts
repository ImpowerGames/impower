import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { coded, reportText } from "../reportText";

function diagnose(source: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: "inmemory:///main.sd",
        type: "script" as const,
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  });
  const result = compiler.compile({
    textDocument: { uri: "inmemory:///main.sd" },
  });
  const out: string[] = [];
  for (const list of Object.values(result.program.diagnostics ?? {})) {
    for (const d of list as any[]) {
      const message =
        reportText(d);
      out.push(
        `${d.range?.start?.line}:${d.range?.start?.character}-${d.range?.end?.character} ${d.severity} ${message}`,
      );
    }
  }
  return out;
}

const style = (selector: string) =>
  `override style.card {\n  text_color = "slate20"\n  (${selector}) {\n    text_color = "slate90"\n  }\n}\n`;

const unknownStateWarnings = (source: string) =>
  diagnose(source).filter((d) => d.includes(" unknown-selector-state"));

const typoWarnings = (source: string) => unknownStateWarnings(source).filter((d) => d.includes('{"state":"hoverd"}'));

describe("unknown selector state", () => {
  test("warns on a misspelt state", () => {
    expect(unknownStateWarnings(style("@hoverd"))).toEqual([
      `2:3-10 2 ${coded("unknown-selector-state", { state: "hoverd" })}`,
    ]);
  });

  test("warns on a misspelt state inside a selector function", () => {
    expect(typoWarnings(style("@not(@hoverd)"))).toEqual([
      `2:8-15 2 ${coded("unknown-selector-state", { state: "hoverd" })}`,
    ]);
  });

  test.each([
    ["@is(@first, @hoverd)", 15, 22],
    ["@where(@hoverd, @first)", 10, 17],
    ["@is(@not(@hoverd), @first)", 12, 19],
  ])("says only the alternative never matches in %s", (selector, from, to) => {
    expect(typoWarnings(style(selector))).toEqual([
      `2:${from}-${to} 2 ${coded("unknown-selector-state-in-alternative", { state: "hoverd" })}`,
    ]);
  });

  test("says only the alternative never matches for a wrong @theme in @is", () => {
    expect(diagnose(style("@is(@theme(blue), @first)"))).toContainEqual(
      `2:7-19 2 ${coded("unknown-theme-scheme-in-alternative", { arguments: "(blue)" })}`,
    );
  });

  test.each(["@hoverd", "@hovered, @hoverd", "@not(@hoverd)", "@has(@hoverd)"])(
    "says the whole block never applies in %s",
    (selector) => {
      expect(typoWarnings(style(selector))).toEqual([
        expect.stringContaining(coded("unknown-selector-state", { state: "hoverd" })),
      ]);
    },
  );

  test("warns on an unknown name taking parameters", () => {
    expect(unknownStateWarnings(style("@nth_chld(2)"))).toEqual([
      `2:3-12 2 ${coded("unknown-selector-state", { state: "nth_chld" })}`,
    ]);
  });

  test.each([
    ["@keyframes", "keyframes"],
    ["@charset", "charset"],
    ["@font_face", "font_face"],
  ])("warns on %s, which the player does not apply", (selector, name) => {
    expect(unknownStateWarnings(style(selector))).toEqual([
      expect.stringContaining(coded("unknown-selector-state", { state: name })),
    ]);
  });

  test.each([
    "@hovered",
    "@focused",
    "@type_submit",
    "@file_button",
    "@initial",
    "@first",
    "@before",
    "@theme(dark)",
    "@direction(rtl)",
    "@language(en)",
    "@screen_size(sm)",
    "@container_size(md)",
    "@hovered @focused",
    "@hover",
    "@focus_visible",
    "@first_child",
    "@last_of_type",
    "@placeholder_shown",
    "@empty",
    "@nth_child(2)",
    "@has(icon)",
    "@not(@first_child)",
    "@is(@hover, @focus_visible)",
    "@where(@checked)",
    "@dir(rtl)",
    "@lang(en)",
  ])("accepts %s", (selector) => {
    expect(unknownStateWarnings(style(selector))).toEqual([]);
  });

  test.each([
    ["@nth_child[2n of choice]", "nth_child", "missing-state-arguments"],
    ["@nth_child (2)", "nth_child", "missing-state-arguments"],
    ["@has", "has", "missing-state-arguments"],
    ["@lang", "lang", "missing-state-arguments"],
    ["@direction", "direction", "missing-state-arguments"],
    ["@screen_size", "screen_size", "missing-state-arguments"],
    ["@screen_size()", "screen_size", "empty-state-arguments"],
    ["@container_size( )", "container_size", "empty-state-arguments"],
    ["@container_size()", "container_size", "empty-state-arguments"],
    ["@nth_child()", "nth_child", "empty-state-arguments"],
    ["@has()", "has", "empty-state-arguments"],
    ["@lang()", "lang", "empty-state-arguments"],
    ["@direction()", "direction", "empty-state-arguments"],
    ["@hover(x)", "hover", "arguments-on-plain-state"],
    ["@hovered(x)", "hovered", "arguments-on-plain-state"],
  ])("warns that %s is written with the wrong arguments", (selector, name, code) => {
    expect(diagnose(style(selector)).filter((d) => d.includes(`{"state":"${name}"}`))).toEqual([`2:3-${4 + name.length} 2 ${coded(code, { state: name })}`]);
  });

  test("asks for the argument between the parentheses of a required state left empty", () => {
    expect(diagnose(style("@screen_size()")).filter((d) => d.includes('"screen_size"'))).toEqual([
      `2:3-15 2 ${coded("empty-state-arguments", { state: "screen_size" })}`,
    ]);
  });

  test("says only the alternative never matches for a state missing its arguments in @is", () => {
    expect(diagnose(style("@is(@has, @first)")).filter((d) => d.includes('"has"'))).toEqual([
      `2:7-11 2 ${coded("missing-state-arguments-in-alternative", { state: "has" })}`,
    ]);
  });

  test.each(["@host", "@host(card)", "@layer", "@media (min-width: 1px)", "@nth_child(2n of card, icon)", "@is(card, icon)"])(
    "accepts the arguments of %s",
    (selector) => {
      expect(diagnose(style(selector)).filter((d) => / 2 [a-z-]+(?:-state|-state-arguments)(?:-in-alternative)? /.test(d))).toEqual([]);
    },
  );

  test("leaves layout event handlers alone", () => {
    expect(
      unknownStateWarnings(
        "replace layout main {\n  button @click={ print(1) }\n  button @chnage=score\n}\n",
      ),
    ).toEqual([]);
  });
});
