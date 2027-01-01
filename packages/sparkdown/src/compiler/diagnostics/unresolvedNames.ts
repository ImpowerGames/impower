import type { UnresolvedNameData } from "../types/diagnosticTypes";
import { report, type Reported } from "./defineDiagnostics.ts";
import { publishedData } from "./wordedDiagnostics";
import diagnostics from "./unresolvedNames.diagnostics.ts";

const { "unresolved-variable": UNRESOLVED_VARIABLE, ...PATHS } = diagnostics;

export const UNRESOLVED_VARIABLE_CODES: readonly string[] = [UNRESOLVED_VARIABLE.code];

export const UNRESOLVED_PATH_CODES: readonly string[] = Object.keys(PATHS);

export const UNRESOLVED_NAME_CODES: ReadonlySet<string> = new Set([...UNRESOLVED_VARIABLE_CODES, ...UNRESOLVED_PATH_CODES]);

export interface UnresolvedReport {
  message: string;
  isWarning: boolean;
  detail: { code: string; data: object; report: Reported };
}

const unresolved = (name: string, reported: Reported): UnresolvedReport => ({
  message: reported.message.value,
  isWarning: reported.severity === "warning",
  detail: { code: reported.code, data: publishedData({ unresolved: name } satisfies UnresolvedNameData, reported)!, report: reported },
});

export const unresolvedVariable = (name: string): UnresolvedReport => unresolved(name, report(UNRESOLVED_VARIABLE, { name }));

export const unresolvedPath = (path: string, isRefused: boolean): UnresolvedReport =>
  unresolved(path, report(isRefused ? PATHS["refused-path"] : PATHS["unresolved-path"], { path }));
