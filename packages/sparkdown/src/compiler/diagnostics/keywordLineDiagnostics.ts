import type { Tree } from "@lezer/common";
import { flowBlocksAt } from "../syntax/cstTraversal";
import { FIRST_KEYWORD } from "../syntax/storyBlocks";
import {
  DiagnosticSeverity,
  KEYWORD_LINE_CODE,
  LOWERING_CODE,
  PLACEMENT_CODES,
  SYNTAX_ERROR_CODE,
  UNEXPECTED_END_CODE,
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

interface Lines {
  from: number;
  to: number;
}

const CLOSER_SENTENCE = /^\s*(?:end|until)(?![\p{L}\p{N}_])/u;
const SCENE_HEADER = /^\s*scene\s+[\p{L}_]/u;

function linesClosedEarly({ code, range }: SparkDiagnostic, document: DiagnosticDocument): Lines[] {
  const { line, character } = range.start;
  const text = document.getLineText(line);
  if (code !== KEYWORD_LINE_CODE || text.search(/\S/) !== character || !CLOSER_SENTENCE.test(text)) return [];
  let to = line + 1;
  while (to < document.lineCount && !SCENE_HEADER.test(document.getLineText(to))) to++;
  return [{ from: line + 1, to }];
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
  const closedEarly = document ? diagnostics.flatMap((d) => linesClosedEarly(d, document)) : [];
  const followsEarlyClose = ({ code, severity, range: { start } }: SparkDiagnostic) =>
    severity === DiagnosticSeverity.Error &&
    closedEarly.some(({ from, to }) => start.line >= from && start.line < to) &&
    (PLACEMENT_CODES.has(String(code)) || code === UNEXPECTED_END_CODE || (READING_CODES.has(code) && FIRST_KEYWORD.test(document!.getLineText(start.line))));
  return diagnostics.filter((d) => d.code === KEYWORD_LINE_CODE || !(lines.has(d.range.start.line) || misreadsNextToken(d) || followsEarlyClose(d)));
}
