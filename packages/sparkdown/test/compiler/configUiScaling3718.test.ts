import uiScaling from "../../src/compiler/validators/script/configUiScaling.diagnostics";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { FastTier } from "../../src/compiler/documents/FastTier";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { DiagnosticSeverity, type SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import { BUILTINS_PRELUDE_URI } from "../../src/compiler/builtins/preludeTypes";

const URI = "file:///proj/main.sd";
const UI_SCALING_CODES: ReadonlySet<string> = new Set(Object.keys(uiScaling));
const BUILTINS_PATH = resolve(__dirname, "../../src/compiler/builtins/builtins.sd");

function compile(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text,
        version: 1,
        languageId: "sparkdown",
      },
    ] as never,
  });
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

function sliceRange(text: string, diagnostic: SparkDiagnostic): string {
  const lines = text.split("\n");
  const { start, end } = diagnostic.range;
  if (start.line === end.line) {
    return lines[start.line]!.slice(start.character, end.character);
  }
  return [
    lines[start.line]!.slice(start.character),
    ...lines.slice(start.line + 1, end.line),
    lines[end.line]!.slice(0, end.character),
  ].join("\n");
}

function diagnosticsOf(text: string): SparkDiagnostic[] {
  return compile(text).diagnostics?.[URI] ?? [];
}

describe("builtins.sd 1920x1080 px migration and config.ui scaling defaults (#3718)", () => {
  test("builtins.sd contains no rem lengths and no root_text_size", () => {
    const builtins = readFileSync(BUILTINS_PATH, "utf8");
    expect(/(?:^|[^\w.])\d*\.?\d+rem\b/i.test(builtins)).toBe(false);
    expect(/\broot_text_size\b/.test(builtins)).toBe(false);
  });

  test("compiled prelude declares config.ui scaling defaults and 1920x1080 breakpoints", () => {
    const program = compile("scene start\n  Hello.\nend\n");
    const ui = (program.context?.["config"] as any)?.ui;
    expect(ui?.scale_with_screen_size).toBe(true);
    expect(ui?.reference_resolution).toMatchObject({ width: 1920, height: 1080 });
    expect(ui?.screen_match_mode).toBe("match");
    expect(ui?.match).toBe(1);
    expect(ui?.root_text_size).toBeUndefined();
    expect(ui?.breakpoints).toMatchObject({
      xs: 600,
      sm: 960,
      md: 1152,
      lg: 1536,
      xl: 1920,
    });
    expect((program.context?.["style"] as any)?.layouts?.text_size).toBe("24px");
  });
});

describe("static config.ui scaling validation (#3718)", () => {
  test("warns at the offending value range for invalid screen_match_mode", () => {
    const source = [
      "override config.ui {",
      '  screen_match_mode = "stretch"',
      "}",
      "scene start",
      "  Hello.",
      "end",
      "",
    ].join("\n");
    const warnings = diagnosticsOf(source).filter((d) => d.severity === DiagnosticSeverity.Warning);
    expect(warnings).toHaveLength(1);
    expect(sliceRange(source, warnings[0]!)).toBe('"stretch"');
  });

  test("warns at the offending value range for match outside [0, 1]", () => {
    const tooLow = [
      "override config.ui {",
      "  match = -0.25",
      "}",
      "scene start",
      "  Hello.",
      "end",
      "",
    ].join("\n");
    const lowWarnings = diagnosticsOf(tooLow).filter((d) => d.severity === DiagnosticSeverity.Warning);
    expect(lowWarnings).toHaveLength(1);
    expect(sliceRange(tooLow, lowWarnings[0]!)).toBe("-0.25");

    const tooHigh = [
      "override config.ui {",
      "  match = 1.5",
      "}",
      "scene start",
      "  Hello.",
      "end",
      "",
    ].join("\n");
    const highWarnings = diagnosticsOf(tooHigh).filter((d) => d.severity === DiagnosticSeverity.Warning);
    expect(highWarnings).toHaveLength(1);
    expect(sliceRange(tooHigh, highWarnings[0]!)).toBe("1.5");
  });

  test("warns at the offending value ranges for non-positive reference_resolution dimensions", () => {
    const source = [
      "override config.ui {",
      "  reference_resolution = { width = 0, height = -1080 }",
      "}",
      "scene start",
      "  Hello.",
      "end",
      "",
    ].join("\n");
    const warnings = diagnosticsOf(source).filter((d) => d.severity === DiagnosticSeverity.Warning);
    expect(warnings).toHaveLength(2);
    expect(warnings.map((d) => sliceRange(source, d))).toEqual(["0", "-1080"]);
  });

  test("warns on removed root_text_size, non-boolean scale_with_screen_size, and scalar reference_resolution", () => {
    const source = [
      "override config.ui {",
      "  root_text_size = 16",
      '  scale_with_screen_size = "yes"',
      '  reference_resolution = "1920x1080"',
      "}",
      "scene start",
      "  Hello.",
      "end",
      "",
    ].join("\n");
    const warnings = diagnosticsOf(source).filter((d) => d.severity === DiagnosticSeverity.Warning);
    expect(warnings).toHaveLength(3);
    expect(warnings.map((d) => sliceRange(source, d))).toEqual([
      "root_text_size",
      '"yes"',
      '"1920x1080"',
    ]);
    expect(warnings[0]!.code).toBe("removed-root-text-size");
  });

  test("validates block-form reference_resolution direct properties only", () => {
    const source = [
      "override config.ui {",
      "  reference_resolution {",
      "    width = 0",
      "    height = -1080",
      "    declare nested {",
      "      width = 0",
      "    }",
      "  }",
      "}",
      "scene start",
      "  Hello.",
      "end",
      "",
    ].join("\n");
    const warnings = diagnosticsOf(source).filter((d) => d.severity === DiagnosticSeverity.Warning);
    expect(warnings).toHaveLength(2);
    expect(warnings.map((d) => sliceRange(source, d))).toEqual(["0", "-1080"]);
  });

  test("validates nested define config { ui = { ... } } and define config { ui { ... } } overrides", () => {
    const tableForm = [
      "override config {",
      '  declare ui = { screen_match_mode = "stretch", match = 2, scale_with_screen_size = "yes", reference_resolution = { width = 0 }, root_text_size = 16 }',
      "}",
      "scene start",
      "  Hello.",
      "end",
      "",
    ].join("\n");
    const tableWarnings = diagnosticsOf(tableForm).filter(
      (d) => d.severity === DiagnosticSeverity.Warning,
    );
    expect(tableWarnings).toHaveLength(5);
    expect(tableWarnings.map((d) => sliceRange(tableForm, d))).toEqual([
      '"stretch"',
      "2",
      '"yes"',
      "0",
      "root_text_size",
    ]);

    const blockForm = [
      "override config {",
      "  declare ui {",
      '    screen_match_mode = "stretch"',
      "    match = -0.5",
      '    reference_resolution = "1920x1080"',
      "    root_text_size = 16",
      "  }",
      "}",
      "scene start",
      "  Hello.",
      "end",
      "",
    ].join("\n");
    const blockWarnings = diagnosticsOf(blockForm).filter(
      (d) => d.severity === DiagnosticSeverity.Warning,
    );
    expect(blockWarnings).toHaveLength(4);
    expect(blockWarnings.map((d) => sliceRange(blockForm, d))).toEqual([
      '"stretch"',
      "-0.5",
      '"1920x1080"',
      "root_text_size",
    ]);
  });

  test("warns on block-form invalid overrides and bracketed string keys", () => {
    const blockInvalid = [
      "override config.ui {",
      "  match {",
      "    a = 1",
      "  }",
      "  screen_match_mode {",
      "    a = 1",
      "  }",
      "  scale_with_screen_size {",
      "    a = 1",
      "  }",
      "  reference_resolution {",
      "    width {",
      "      a = 1",
      "    }",
      "  }",
      "}",
      "scene start",
      "  Hello.",
      "end",
      "",
    ].join("\n");
    const blockWarnings = diagnosticsOf(blockInvalid).filter(
      (d) => d.severity === DiagnosticSeverity.Warning,
    );
    expect(blockWarnings).toHaveLength(4);
    expect(blockWarnings.every((d) => sliceRange(blockInvalid, d).startsWith("{"))).toBe(true);

    const bracketKeys = [
      "override config {",
      '  declare ui = { ["screen_match_mode"] = "stretch", ["reference_resolution"] = { ["width"] = 0 } }',
      "}",
      "scene start",
      "  Hello.",
      "end",
      "",
    ].join("\n");
    const bracketWarnings = diagnosticsOf(bracketKeys).filter(
      (d) => d.severity === DiagnosticSeverity.Warning,
    );
    expect(bracketWarnings).toHaveLength(2);
    expect(bracketWarnings.map((d) => sliceRange(bracketKeys, d))).toEqual(['"stretch"', "0"]);

    const nonFinite = [
      "override config.ui {",
      "  match = 1e999",
      "  reference_resolution = { width = 1e999, height = -1e999 }",
      "}",
      "scene start",
      "  Hello.",
      "end",
      "",
    ].join("\n");
    const nonFiniteWarnings = diagnosticsOf(nonFinite).filter(
      (d) => d.severity === DiagnosticSeverity.Warning,
    );
    expect(nonFiniteWarnings).toHaveLength(3);
    expect(nonFiniteWarnings.map((d) => sliceRange(nonFinite, d))).toEqual([
      "1e999",
      "1e999",
      "-1e999",
    ]);
  });

  test("valid scaling overrides and explicit web CSS units in styles compile cleanly", () => {
    for (const mode of ["match", "expand", "shrink"]) {
      for (const match of [0, 0.5, 1]) {
        const source = [
          "override config.ui {",
          "  scale_with_screen_size = true",
          "  reference_resolution = { width = 1280, height = 720 }",
          `  screen_match_mode = "${mode}"`,
          `  match = ${match}`,
          "}",
          "define style.custom_box {",
          '  font_size = "2.5cqh"',
          '  padding = "1rem"',
          "}",
          "scene start",
          "  Hello.",
          "end",
          "",
        ].join("\n");
        expect(diagnosticsOf(source)).toEqual([]);
      }
    }
  });

  test("FastTier skips script rules on the builtins prelude URI to match SparkdownCompiler", () => {
    const source = [
      "override config.ui {",
      '  root_text_size = "100%"',
      "}",
      "",
    ].join("\n");
    const tier = new FastTier();
    tier.documents.add({
      textDocument: {
        uri: BUILTINS_PRELUDE_URI,
        languageId: "sparkdown",
        version: 1,
        text: source,
      },
    });
    tier.documents.add({
      textDocument: {
        uri: URI,
        languageId: "sparkdown",
        version: 1,
        text: source,
      },
    });
    const preludeDiags = tier.diagnostics(BUILTINS_PRELUDE_URI)?.diagnostics ?? [];
    const userDiags = tier.diagnostics(URI)?.diagnostics ?? [];
    expect(preludeDiags.filter((d) => UI_SCALING_CODES.has(String(d.code)))).toEqual([]);
    expect(userDiags.filter((d) => UI_SCALING_CODES.has(String(d.code)))).toHaveLength(1);
  });

  test("warns on invalid config.ui overrides preceded by frontmatter, comments, or another statement", () => {
    const invalidBlock = [
      "override config.ui {",
      '  screen_match_mode = "stretch"',
      "  match = 2",
      '  scale_with_screen_size = "yes"',
      "  reference_resolution = { width = 0, height = -1080 }",
      "}",
      "scene start",
      "  Hello.",
      "end",
      "",
    ].join("\n");
    for (const prefix of [
      "---\ntypecheck: strict\n---\n",
      "-- leading comment\n\n",
      "define style.intro {\n  padding = \"1rem\"\n}\n",
    ]) {
      const source = prefix + invalidBlock;
      const warnings = diagnosticsOf(source).filter((d) => UI_SCALING_CODES.has(String(d.code)));
      expect(warnings).toHaveLength(5);
      expect(warnings.map((d) => sliceRange(source, d))).toEqual([
        '"stretch"',
        "2",
        '"yes"',
        "0",
        "-1080",
      ]);
    }
  });

  test("does not evict FastTier's incremental LuauDocumentCache when validating config.ui in a large script", () => {
    const body = Array.from(
      { length: 1500 },
      (_, i) => `function f_${i}(x: number): number\n  return x + ${i}\nend`,
    ).join("\n\n");
    const header = "override config.ui {\n  match = 0.5\n}\n\n";
    const initial = `${header}${body}\n`;
    const tier = new FastTier();
    tier.documents.add({
      textDocument: {
        uri: URI,
        languageId: "sparkdown",
        version: 1,
        text: initial,
      },
    });
    expect(tier.diagnostics(URI)?.diagnostics.filter((d) => UI_SCALING_CODES.has(String(d.code)))).toEqual([]);

    const lines = initial.split("\n");
    const targetLine = lines.length - 3;
    tier.documents.update({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [
        {
          range: {
            start: { line: targetLine, character: lines[targetLine]!.length },
            end: { line: targetLine, character: lines[targetLine]!.length },
          },
          text: " + 1",
        },
      ],
    });

    const originalIndexOf = String.prototype.indexOf;
    let newlineSearches = 0;
    String.prototype.indexOf = function (searchString: string, position?: number): number {
      if (searchString === "\n") newlineSearches += 1;
      return originalIndexOf.call(this, searchString, position);
    };
    try {
      expect(tier.diagnostics(URI)?.diagnostics.filter((d) => UI_SCALING_CODES.has(String(d.code)))).toEqual([]);
    } finally {
      String.prototype.indexOf = originalIndexOf;
    }
    expect(newlineSearches).toBeLessThan(200);
  });
});
