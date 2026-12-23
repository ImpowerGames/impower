import { diagnosticMarkup } from "../../diagnostics/compilerDiagnostics";
import { DiagnosticSeverity, VALIDATION_CODE } from "../../types/diagnosticTypes";
import type { Outcome } from "../contracts";

export const validationDiagnostic = (
  message: string,
  from: number,
  to: number,
  severity: DiagnosticSeverity = DiagnosticSeverity.Warning,
): Outcome => ({
  kind: "diagnostic",
  from,
  to,
  code: VALIDATION_CODE,
  severity,
  message: diagnosticMarkup(message),
});
