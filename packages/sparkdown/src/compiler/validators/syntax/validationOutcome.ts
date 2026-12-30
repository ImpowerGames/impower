import type { Reported } from "../../types/diagnosticTypes";
import type { Outcome } from "../contracts";

type ReportedOutcome = Extract<Outcome, { kind: "diagnostic"; report: Reported }>;

export const validationDiagnostic = (report: Reported, from: number, to: number): ReportedOutcome => ({ kind: "diagnostic", from, to, report });
