import { describe, expect, it } from "vitest";
import { getStyleContent } from "@impower/spark-dom/src/utils/getStyleContent";
import type { InkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import { compileSource } from "./compileSnapshot";
import { coded } from "../reportText";

const compileDefine = (kind: string, name: string, body: string) => {
  const blocks = compileSource(`define ${kind}.${name} {\n${body}\n}\n`).map(({ block }) => block as any);
  const struct = blocks.map((block) => block?.context?.[kind]?.[name]).find(Boolean) as Record<string, any>;
  const diagnostics: InkDiagnostic[] = blocks.flatMap((block) => block?.diagnostics ?? []);
  return { struct, diagnostics };
};

const style = (body: string) => compileDefine("style", "actor", body);

const css = (body: string): string =>
  getStyleContent({ actor: style(body).struct }, { breakpoints: { sm: 640 }, theme: new Set<string>() });

const TICKET = `  left = "62%"
  (#variant=left) { left = "24%", scale = "-1 1" }
  (#variant=right) { left = "76%" }
  (@initial) { translate = "64px 0" }
  (#variant=left) { (@initial) { translate = "-64px 0" } }`;

describe("a style that writes one selector in two blocks (I-2859)", () => {
  it("keeps the declarations of both blocks and reports nothing for the ticket's style", () => {
    const { struct, diagnostics } = style(TICKET);
    expect(struct["#variant=left"]).toEqual({
      left: "24%",
      scale: "-1 1",
      "@initial": { translate: "-64px 0" },
    });
    expect(diagnostics).toEqual([]);
    expect(css(TICKET)).toContain("left: 24%");
  });

  it("puts the merged rule in the later block's place, with the later value of a repeated property", () => {
    const { struct, diagnostics } = style(`  (@hovered) { left = "1", top = "1" }
  (@focused) { left = "2" }
  (@hovered) { left = "3" }`);
    expect(Object.keys(struct).filter((key) => key.startsWith("@"))).toEqual(["@focused", "@hovered"]);
    expect(struct["@hovered"]).toEqual({ top: "1", left: "3" });
    expect(diagnostics).toEqual([]);
  });

  it("merges a repeated rule inside a repeated rule, keeping source order at each depth", () => {
    const { struct, diagnostics } = style(`  (> text) {
    (@hovered) { left = "1" }
    (@focused) { top = "2" }
  }
  (> text) {
    (@hovered) { right = "3" }
    top = "4"
  }`);
    expect(JSON.stringify(struct["> text"])).toBe(
      JSON.stringify({ "@focused": { top: "2" }, "@hovered": { left: "1", right: "3" }, top: "4" }),
    );
    expect(diagnostics).toEqual([]);
  });

  it("writes a repeated property after the rule between its two values", () => {
    const written = css(`  (> text) { left = "1", (@screen_size(sm)) { left = "2" } }
  (> text) { left = "3" }`);
    expect(written.indexOf("left: 3")).toBeGreaterThan(written.indexOf("left: 2"));
  });

  it("writes a plain property repeated in one block after the rule between its two values", () => {
    const written = css(`  left = "1"
  (@screen_size(sm)) { left = "2" }
  left = "3"`);
    expect(written).not.toContain("left: 1");
    expect(written.indexOf("left: 3")).toBeGreaterThan(written.indexOf("left: 2"));
  });

  it("keeps a value read from a variable beside the other block's declarations", () => {
    const { struct } = style(`  (@hovered) { left = side }
  (@hovered) { top = "1" }`);
    expect(struct["@hovered"]).toEqual({ top: "1" });
    const content = JSON.stringify(
      compileSource(`define style.actor {\n  (@hovered) { left = side }\n  (@hovered) { top = "1" }\n}\n`)
        .flatMap(({ block }) => block?.content ?? []),
      (key, value) => (key === "parent" || key === "_parent" ? undefined : value),
    );
    expect(content).toContain("side");
  });
});

describe("the warning on a selector repeated around a rule that sets the same property (I-2859)", () => {
  const cases: [name: string, body: string, line: number, told: string][] = [
    [
      "a rule between sets a property of the earlier block",
      `  (@hovered) { left = "1" }
  (@focused) { left = "2", top = "2" }
  (@hovered) { top = "3" }`,
      4,
      coded("reordered-style-block", { selector: "@hovered", selector_between: "@focused", property: "left", property_between: "left" }),
    ],
    [
      "the rule between sets a longer form",
      `  (@hovered) { margin = "1" }
  (@focused) { margin_left = "2" }
  (@hovered) { top = "3" }`,
      4,
      coded("reordered-style-block", { selector: "@hovered", selector_between: "@focused", property: "margin", property_between: "margin_left" }),
    ],
    [
      "the rule between sets a shorter form",
      `  (@hovered) { margin_left = "1" }
  (@focused) { margin = "2" }
  (@hovered) { margin_right = "3" }`,
      4,
      coded("reordered-style-block", { selector: "@hovered", selector_between: "@focused", property: "margin_left", property_between: "margin" }),
    ],
    [
      "a rule inside a repeated rule is repeated around another",
      `  (> text) { (@hovered) { left = "1" }, (@focused) { left = "2" } }
  (> text) { (@hovered) { top = "3" } }`,
      3,
      coded("reordered-style-block", { selector: "@hovered", selector_between: "@focused", property: "left", property_between: "left" }),
    ],
    [
      "the style itself sets the property between two at-rule blocks",
      `  (@screen_size(sm)) { left = "1" }
  left = "2"
  (@screen_size(sm)) { top = "3" }`,
      4,
      coded("style-block-around-property", { selector: "@screen_size(sm)", property: "left", property_between: "left" }),
    ],
    [
      "the selectors test different attributes",
      `  (#variant=left) { left = "1" }
  (#side=right) { left = "2" }
  (#variant=left) { top = "3" }`,
      4,
      coded("reordered-style-block", { selector: "#variant=left", selector_between: "#side=right", property: "left", property_between: "left" }),
    ],
    [
      "one selector of a list between can match together with the repeated one",
      `  (#variant=left) { left = "1" }
  (#variant=right, @hovered) { left = "2" }
  (#variant=left) { top = "3" }`,
      4,
      coded("reordered-style-block", { selector: "#variant=left", selector_between: "#variant=right, @hovered", property: "left", property_between: "left" }),
    ],
    [
      "the other value is tested inside `:not`",
      `  (#variant=left) { left = "1" }
  (@not(#variant=right)) { left = "2" }
  (#variant=left) { top = "3" }`,
      4,
      coded("reordered-style-block", { selector: "#variant=left", selector_between: "@not(#variant=right)", property: "left", property_between: "left" }),
    ],
  ];
  for (const [name, body, line, told] of cases) {
    it(`warns once when ${name}`, () => {
      const { diagnostics } = style(body);
      expect(diagnostics.map(({ report, source }) => [source?.startLineNumber, report?.severity, report && coded(report.code, report.values)])).toEqual([[line, "warning", told]]);
    });
  }

  const quiet: [name: string, body: string][] = [
    [
      "the later block repeats the property",
      `  (@hovered) { left = "1" }
  (@focused) { left = "2" }
  (@hovered) { left = "3" }`,
    ],
    [
      "the later block sets a shorter form of the property",
      `  (@hovered) { margin_left = "1" }
  (@focused) { margin_left = "2" }
  (@hovered) { margin = "3" }`,
    ],
    [
      "nothing comes between the blocks",
      `  (@focused) { left = "2" }
  (@hovered) { left = "1" }
  (@hovered) { top = "3" }`,
    ],
    [
      "two selectors repeat in turn and the second repeat restores the order",
      `  (@hovered) { left = "1" }
  (@focused) { left = "2" }
  (@hovered) { left = "3" }
  (@focused) { left = "4" }`,
    ],
    [
      "a second repeat puts the rules back in their written order",
      `  (@hovered) { left = "1" }
  (@focused) { left = "2" }
  (@hovered) { top = "3" }
  (@focused) { top = "4" }`,
    ],
    [
      "the rules set nothing in common",
      `  (@hovered) { left = "1" }
  (@focused) { right = "2" }
  (@hovered) { top = "3" }`,
    ],
    [
      "the selectors test one attribute of a child for different values",
      `  (> text#variant=left) { left = "1" }
  (> text#variant=right) { left = "2" }
  (> text#variant=left) { top = "3" }`,
    ],
    [
      "the rules are for different color schemes",
      `  (@theme(dark)) { left = "1" }
  (@theme(light)) { left = "2" }
  (@theme(dark)) { top = "3" }`,
    ],
    [
      "the style itself sets the property between two blocks of a more specific selector",
      `  (@hovered) { left = "1" }
  left = "2"
  (@hovered) { top = "3" }`,
    ],
  ];
  for (const [name, body] of quiet) {
    it(`stays quiet when ${name}`, () => {
      expect(style(body).diagnostics).toEqual([]);
    });
  }
});
