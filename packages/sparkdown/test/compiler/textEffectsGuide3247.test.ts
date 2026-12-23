import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { GUIDE_DIR, guideExamples } from "./guideExamples";

const URI = "file:///project/main.sd";

function compileAllDiagnostics(code: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        version: 1,
        languageId: "sparkdown",
        text: code,
      },
    ],
  } as any);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  return (program.diagnostics?.[URI] ?? []).map(
    (d) =>
      `${d.range.start.line + 1}: [${d.severity}] ${
        typeof d.message === "string" ? d.message : d.message.value
      }`,
  );
}

describe("TextEffects guide chapter (#3247)", () => {
  const examples = guideExamples("TextEffects.md");

  test("TextEffects.md is linked from README.md, AnimationTheme.md, Layouts.md and TextStyling.md", () => {
    for (const file of ["README.md", "AnimationTheme.md", "Layouts.md", "TextStyling.md"]) {
      const content = readFileSync(join(GUIDE_DIR, file), "utf8");
      expect(content, file).toContain("./TextEffects.md");
    }
  });

  test("TextEffects.md has sparkdown examples", () => {
    expect(examples.length).toBeGreaterThanOrEqual(5);
  });

  test.each(examples.map((example) => [`TextEffects.md:${example.line}`, example] as const))(
    "%s compiles with zero diagnostics",
    (_, example) => {
      expect(compileAllDiagnostics(example.code)).toEqual([]);
    },
  );
});
