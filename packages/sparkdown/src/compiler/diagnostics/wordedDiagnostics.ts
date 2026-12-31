import { DiagnosticSeverity, type DiagnosticLevel, type DiagnosticRelatedInformation, type Location, type MarkupContent, type RelatedPlace, type Reported, type SparkDiagnostic, type UnconvertedText, type Worded } from "../types/diagnosticTypes";
import type { DiagnosticDetail } from "../types/Error";
import { mapReportedLines } from "./defineDiagnostics.ts";
import { withMessageLines } from "./upstreamLines.ts";

const LEVEL_SEVERITY: Readonly<Record<DiagnosticLevel, DiagnosticSeverity>> = {
  error: DiagnosticSeverity.Error,
  warning: DiagnosticSeverity.Warning,
  information: DiagnosticSeverity.Information,
  hint: DiagnosticSeverity.Hint,
};

export const severityOfLevel = (level: DiagnosticLevel): DiagnosticSeverity => LEVEL_SEVERITY[level];

export interface Wording {
  code: string;
  severity: DiagnosticSeverity;
  message: string | MarkupContent;
}

export const detailOfReport = (reported: Reported): DiagnosticDetail => ({ code: reported.code, data: publishedData(undefined, reported), report: reported });

export const wordingOfReport = ({ code, severity, message, plain }: Reported): Wording => ({
  code,
  severity: severityOfLevel(severity),
  message: plain ? message.value : { ...message },
});

export const wordingOf = (diagnostic: Worded<Wording>): Wording =>
  diagnostic.report ? wordingOfReport(diagnostic.report) : diagnostic;

export function wordedText(diagnostic: Worded<{ message: string }>): string;
export function wordedText(diagnostic: Worded<{ message?: string }>): string | undefined;
export function wordedText({ report, message }: Worded<{ message?: string }>): string | undefined {
  return report ? report.message.value : message;
}

export function wordedCode(diagnostic: Worded<{ code: string }>): string;
export function wordedCode(diagnostic: Worded<{ code?: string }>): string | undefined;
export function wordedCode({ report, code }: Worded<{ code?: string }>): string | undefined {
  return report ? report.code : code;
}

export function withWordedLines<Diagnostic extends Worded<{ message: UnconvertedText }>>(diagnostic: Diagnostic, line: (n: number) => number): Diagnostic {
  if (diagnostic.report) {
    const report = mapReportedLines(diagnostic.report, line);
    return report === diagnostic.report ? diagnostic : { ...diagnostic, report };
  }
  const { message } = diagnostic as { message?: unknown };
  if (typeof message !== "string") return diagnostic;
  const moved = withMessageLines(message, line);
  return moved === message ? diagnostic : { ...diagnostic, message: moved };
}

export function publishedData(data: object | undefined, report?: Reported): object | undefined {
  if (!report || Object.keys(report.values).length === 0) return data && structuredClone(data);
  return structuredClone({ ...data, values: report.values });
}

export const publishedDataField = (data: object | undefined, report?: Reported): { data?: object } => {
  const published = publishedData(data, report);
  return published ? { data: published } : {};
};

export const publishedPlaces = (places: readonly RelatedPlace[] | undefined, own: Location, report?: Reported): DiagnosticRelatedInformation[] =>
  (places ?? [{ location: own }]).map((place) => ({ location: place.location, message: place.message ?? report?.note ?? "" }));

export const publishedReport = (report: Reported, own: Location): Wording & Pick<SparkDiagnostic, "data" | "relatedInformation"> => ({
  ...wordingOfReport(report),
  ...publishedDataField(undefined, report),
  ...(report.note === undefined ? {} : { relatedInformation: publishedPlaces(undefined, own, report) }),
});
