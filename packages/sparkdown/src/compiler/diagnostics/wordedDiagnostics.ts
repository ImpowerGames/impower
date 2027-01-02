import {
  ARGUMENT_COUNT_CODE,
  DiagnosticSeverity,
  DUPLICATE_NAME_CODE,
  reportedValuesOf,
  UNEXPECTED_END_CODE,
  type DiagnosticLevel,
  type DiagnosticRelatedInformation,
  type Location,
  type MarkupContent,
  type RelatedPlace,
  type Reported,
  type SparkDiagnostic,
} from "../types/diagnosticTypes";
import type { DiagnosticDetail } from "../types/Error";
import { declaredKey, mapReportedLines } from "./defineDiagnostics.ts";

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

const SPARKDOWN_CODES_OF_UPSTREAM_TEXT: ReadonlySet<unknown> = new Set([ARGUMENT_COUNT_CODE, DUPLICATE_NAME_CODE, UNEXPECTED_END_CODE]);

export const isUpstreamWorded = ({ code }: Pick<SparkDiagnostic, "code">): boolean =>
  typeof code !== "string" || /^[A-Z]/.test(code) || SPARKDOWN_CODES_OF_UPSTREAM_TEXT.has(code);

export const publishedKey = (diagnostic: Pick<SparkDiagnostic, "code" | "message" | "data">): string => {
  const { code, message, data } = diagnostic;
  if (!isUpstreamWorded(diagnostic)) return declaredKey(code, reportedValuesOf(data));
  return typeof message === "string" ? message : message.value;
};

export function withWordedLines<Diagnostic extends { report: Reported }>(diagnostic: Diagnostic, line: (n: number) => number): Diagnostic {
  const report = mapReportedLines(diagnostic.report, line);
  return report === diagnostic.report ? diagnostic : { ...diagnostic, report };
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
  (places ?? [{ location: own }]).map((place) => ({ location: place.location, message: report?.note ?? "" }));

export const publishedReport = (report: Reported, own: Location): Wording & Pick<SparkDiagnostic, "data" | "relatedInformation"> => ({
  ...wordingOfReport(report),
  ...publishedDataField(undefined, report),
  ...(report.note === undefined ? {} : { relatedInformation: publishedPlaces(undefined, own, report) }),
});
