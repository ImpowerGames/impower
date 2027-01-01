import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { reportText } from "../reportText";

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
  `define style.box {\n  text_color = "slate20"\n  (${selector}) {\n    text_color = "slate90"\n  }\n}\n`;

const themeDiagnostics = (selector: string) =>
  diagnose(style(selector)).filter((d) => / (?:missing|unknown)-theme-scheme(?:-in-alternative)?\b/.test(d));

describe("a mistyped @theme selector is diagnosed (#2062)", () => {
  test.each(["@theme(dark)", "@theme(light)", "@theme( dark )"])("%s is accepted", (selector) => {
    expect(themeDiagnostics(selector)).toEqual([]);
  });

  test.each([
    ["@theme(darkness)", "2:3-19"],
    ["@theme(Dark)", "2:3-15"],
    ["@theme[dark]", "2:3-9"],
    ["@theme", "2:3-9"],
  ])("%s is a warning on the selector", (selector, range) => {
    const found = themeDiagnostics(selector);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(new RegExp(`^${range.replace(/[-:]/g, "\\$&")} (2|warning) `));
    expect(found[0]).not.toContain("-in-alternative");
  });

  test("another state selector is left alone", () => {
    expect(themeDiagnostics("@hovered")).toEqual([]);
  });
});
