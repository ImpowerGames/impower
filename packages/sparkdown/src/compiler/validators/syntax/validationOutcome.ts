import { diagnosticMarkup } from "../../diagnostics/compilerDiagnostics";
import { DiagnosticSeverity, VALIDATION_CODE, type PlainText, type Reported } from "../../types/diagnosticTypes";
import type { Outcome } from "../contracts";

export function validationDiagnostic(report: Reported, from: number, to: number): Outcome;
export function validationDiagnostic(message: PlainText, from: number, to: number, severity?: DiagnosticSeverity): Outcome;
export function validationDiagnostic(
  worded: Reported | PlainText,
  from: number,
  to: number,
  severity: DiagnosticSeverity = DiagnosticSeverity.Warning,
): Outcome {
  return typeof worded === "string"
    ? { kind: "diagnostic", from, to, code: VALIDATION_CODE, severity, message: diagnosticMarkup(worded) }
    : { kind: "diagnostic", from, to, report: worded };
}
