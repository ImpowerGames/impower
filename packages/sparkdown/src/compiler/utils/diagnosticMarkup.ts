import type { MarkupContent } from "../types/SparkDiagnostic";

export function diagnosticMarkup(message: string): MarkupContent {
  return { kind: message.replace(/`[^`]*`/g, "").includes("<") ? "plaintext" : "markdown", value: message };
}
