import type { SparkDiagnostic } from "../compiler/types/diagnosticTypes";

export type ScriptDiagnostics = Record<string, SparkDiagnostic[]>;

const isTypeDiagnostic = ({ origin }: SparkDiagnostic): boolean => origin === "types";

const pick = (diagnostics: ScriptDiagnostics | undefined, keep: (diagnostic: SparkDiagnostic) => boolean): ScriptDiagnostics =>
  Object.fromEntries(Object.entries(diagnostics ?? {}).map(([uri, own]) => [uri, own.filter(keep)]));

export function typeDiagnosticsIn(diagnostics: ScriptDiagnostics | undefined): ScriptDiagnostics {
  return Object.fromEntries(Object.entries(pick(diagnostics, isTypeDiagnostic)).filter(([, own]) => own.length > 0));
}

export function withTypeDiagnostics(diagnostics: ScriptDiagnostics | undefined, types: ScriptDiagnostics): ScriptDiagnostics {
  const merged = pick(diagnostics, (diagnostic) => !isTypeDiagnostic(diagnostic));
  for (const [uri, own] of Object.entries(types)) {
    if (own.length > 0) merged[uri] = [...(merged[uri] ?? []), ...own];
  }
  return merged;
}
