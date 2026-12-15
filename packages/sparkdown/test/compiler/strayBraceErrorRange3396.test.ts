import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { DiagnosticSeverity, type SparkDiagnostic } from "../../src/compiler/types/SparkDiagnostic";

const URI = "inmemory:///main.sd";
const MESSAGE = "Expected identifier when parsing expression, got '}'";

function messageOf(d: SparkDiagnostic): string {
  return typeof d.message === "string" ? d.message : (d.message as { value: string }).value;
}

function strayBraceRanges(text: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  const diagnostics = compiler.compile({ textDocument: { uri: URI } } as never).program.diagnostics?.[URI] ?? [];
  return diagnostics
    .filter((d) => d.severity === DiagnosticSeverity.Error && messageOf(d) === MESSAGE)
    .map((d) => `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character}`);
}

describe("a stray closing brace in a define line", () => {
  test("reports its error on the line that holds it", () => {
    expect(strayBraceRanges("\n\n\ndefine }{ } end\nscene start\n  Hi.\nend\n")).toEqual(["3:10-3:11"]);
  });

  test("reports its error on its own line after a complete define block", () => {
    const text = "define alice as character with\n  name = \"Alice\"\nend\n\ndefine }{ } end\nscene start\n  Hi.\nend\n";
    expect(strayBraceRanges(text)).toEqual(["4:10-4:11"]);
  });
});
