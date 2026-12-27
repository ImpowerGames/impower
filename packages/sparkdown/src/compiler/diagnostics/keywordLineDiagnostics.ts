import type { Tree } from "@lezer/common";
import { flowBlocksAt } from "../syntax/cstTraversal";
import {
  DiagnosticSeverity,
  KEYWORD_LINE_CODE,
  LOWERING_CODE,
  SYNTAX_ERROR_CODE,
  VALIDATION_CODE,
  type Position,
  type SparkDiagnostic,
} from "../types/diagnosticTypes";
import type { DiagnosticDocument } from "../types/documentTypes";

const READING_CODES: ReadonlySet<unknown> = new Set([SYNTAX_ERROR_CODE, VALIDATION_CODE, LOWERING_CODE]);

export const keywordLinesIn = (diagnostics: readonly SparkDiagnostic[] | undefined): ReadonlySet<number> =>
  new Set((diagnostics ?? []).flatMap(({ code, range }) => (code === KEYWORD_LINE_CODE ? [range.start.line] : [])));

export function isLineInFlow(offset: number, document: DiagnosticDocument, tree: Tree): boolean {
  const line = document.lineAt(offset);
  const character = document.getLineText(line).search(/\S/);
  return flowBlocksAt(tree, document.offsetAt({ line, character })).length > 0;
}

function firstTokenAfter(line: number, document: DiagnosticDocument): Position | undefined {
  for (let next = line + 1; next < document.lineCount; next++) {
    const character = document.getLineText(next).search(/\S/);
    if (character >= 0) return { line: next, character };
  }
  return undefined;
}

export function oneReportPerKeywordLine(
  diagnostics: SparkDiagnostic[],
  document: DiagnosticDocument | undefined,
): SparkDiagnostic[] {
  const lines = keywordLinesIn(diagnostics);
  if (lines.size === 0) return diagnostics;
  const tokensAfter = document ? [...lines].flatMap((line) => firstTokenAfter(line, document) ?? []) : [];
  const misreadsNextToken = ({ code, severity, range }: SparkDiagnostic) =>
    severity === DiagnosticSeverity.Error &&
    READING_CODES.has(code) &&
    tokensAfter.some(({ line, character }) => range.start.line === line && range.start.character === character);
  return diagnostics.filter((d) => d.code === KEYWORD_LINE_CODE || !(lines.has(d.range.start.line) || misreadsNextToken(d)));
}
