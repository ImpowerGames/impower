import type { Reported } from "../../types/diagnosticTypes";
import type { Outcome } from "../contracts";

export const validationDiagnostic = (report: Reported, from: number, to: number): Extract<Outcome, { kind: "diagnostic" }> => ({ kind: "diagnostic", from, to, report });
