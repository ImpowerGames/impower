import type { BlankValues, Reported, SparkDiagnostic } from "../src/compiler/types/diagnosticTypes";
import { isTableCode } from "./compiler/tableCodes";

export const coded = (code: string, values: BlankValues = {}): string => {
  const names = Object.keys(values).sort();
  return names.length === 0 ? code : `${code} ${JSON.stringify(Object.fromEntries(names.map((name) => [name, values[name]])))}`;
};

export const messageText = (message: SparkDiagnostic["message"] | undefined): string => (typeof message === "string" ? message : (message?.value ?? ""));

export const reportText = ({ code, message, data }: Partial<Pick<SparkDiagnostic, "code" | "message" | "data">>): string =>
  typeof code === "string" && isTableCode(code) ? coded(code, data?.values) : messageText(message);

export const wordedReportText = ({ report, message }: { report?: Reported; message?: string }): string =>
  report ? reportText({ code: report.code, message: report.message, data: { values: report.values } }) : (message ?? "");

export const isCoded = (text: string, ...codes: string[]): boolean => codes.some((code) => text === code || text.startsWith(`${code} {`));
