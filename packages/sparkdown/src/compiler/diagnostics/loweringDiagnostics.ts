import type { RangeSet } from "@codemirror/state";
import { ErrorType } from "../types/Error";
import {
  DiagnosticSeverity,
  FAST_TIER_ORIGIN,
  LOWERING_CODE,
  type AnnotatedRangeValue,
  type InkDiagnostic,
  type LoweredBlockLike,
  type Range,
  type SparkDiagnostic,
} from "../types/diagnosticTypes";
import { LANGUAGE_NAME, type DiagnosticDocument } from "../types/documentTypes";
import structDiagnostics from "../lower/define/structSource.diagnostics.ts";
import declarationDiagnostics from "../syntax/declarations.diagnostics.ts";
import amendTargetDiagnostics from "../validators/statement/amendTargets.diagnostics.ts";
import { isConfigDefineKind } from "../syntax/defineSyntax";
import { diagnosticMarkup, report, type Reported } from "./defineDiagnostics.ts";
import { publishedDataField, publishedPlaces, withWordedLines, wordingOfReport } from "./wordedDiagnostics";

export interface LoweredStatements<Block extends LoweredBlockLike = LoweredBlockLike> {
  compilations: RangeSet<AnnotatedRangeValue<Block>>;
  topLevel(): ReadonlyMap<number, boolean>;
}

export const severityOf = (type: ErrorType): DiagnosticSeverity =>
  type === ErrorType.Error
    ? DiagnosticSeverity.Error
    : type === ErrorType.Warning
      ? DiagnosticSeverity.Warning
      : type === ErrorType.Hint
        ? DiagnosticSeverity.Hint
        : DiagnosticSeverity.Information;

const isPlaced = ({ start, end }: Range): boolean =>
  start.character >= 0 && (start.line < end.line || (start.line === end.line && start.character <= end.character));

export const PROJECT_DECIDED_CODES: ReadonlySet<string> = new Set([
  structDiagnostics["keyframes-mixed"].code,
  structDiagnostics["ignored-list-field"].code,
  structDiagnostics["ignored-field-in-unnamed-list"].code,
  structDiagnostics["ignored-field-beside-positions"].code,
  amendTargetDiagnostics["amend-target"].code,
  amendTargetDiagnostics["amend-target-with-match"].code,
]);

export const isDecidedByProject = ({ code }: Pick<SparkDiagnostic, "code">): boolean =>
  typeof code === "string" && PROJECT_DECIDED_CODES.has(code);

const firstLineText = (document: Pick<DiagnosticDocument, "getText">, from: number): string => {
  const text = document.getText();
  const lineEnd = text.indexOf("\n", from);
  return lineEnd < 0 ? text.slice(from) : text.slice(from, lineEnd);
};

export function firstLineRange(document: Pick<DiagnosticDocument, "getText" | "positionAt">, from: number): Range {
  const line = firstLineText(document, from);
  const start = document.positionAt(from + line.length - line.trimStart().length);
  return { start, end: { line: start.line, character: start.character + line.trim().length } };
}

const KIND_FIRST_HEADER = /^[ \t]*([_\p{L}][0-9_\p{L}]*)(?:(?:[ \t]+|[.])([_\p{L}][0-9_\p{L}]*))?((?:[ \t]+as[ \t]+[_\p{L}][0-9_\p{L}.]*)?)[ \t]*[{]/u;

function topLevelStatement(line: string): Reported {
  const header = KIND_FIRST_HEADER.exec(line);
  if (!header || !isConfigDefineKind(header[1]!)) return report(declarationDiagnostics["top-level-statement"]);
  const name = header[2] ? `.${header[2]}` : "";
  return report(declarationDiagnostics["definition-without-define"], { header: `${header[1]}${name}${header[3]}` });
}

function loweredDiagnostic(uri: string, diagnostic: InkDiagnostic, line: number): SparkDiagnostic | undefined {
  const { source, tags, data } = diagnostic;
  if (!source) return undefined;
  const range: Range = {
    start: { line: source.startLineNumber - 1 + line, character: source.startCharacterNumber - 1 },
    end: { line: source.endLineNumber - 1 + line, character: source.endCharacterNumber - 1 },
  };
  if (!isPlaced(range)) return undefined;
  const placed = diagnostic.messageLinesInChunk ? withWordedLines(diagnostic, (n) => n + line) : diagnostic;
  const worded = placed.report
    ? wordingOfReport(placed.report)
    : { severity: severityOf(placed.severity), code: placed.code ?? LOWERING_CODE, message: diagnosticMarkup(placed.message) };
  return {
    range,
    ...worded,
    ...publishedDataField(data, placed.report),
    ...(tags?.length ? { tags } : {}),
    relatedInformation: publishedPlaces(undefined, { uri, range }, placed.report),
    source: LANGUAGE_NAME,
  };
}

export function statementDiagnostics(
  uri: string,
  document: Pick<DiagnosticDocument, "getText" | "positionAt" | "lineAt">,
  from: number,
  block: LoweredBlockLike,
  refused: boolean,
): SparkDiagnostic[] {
  const found: SparkDiagnostic[] = [];
  if (refused) {
    const range = firstLineRange(document, from);
    const reported = topLevelStatement(firstLineText(document, from));
    found.push({
      range,
      ...wordingOfReport(reported),
      ...publishedDataField(undefined, reported),
      relatedInformation: [{ location: { uri, range }, message: "" }],
      source: LANGUAGE_NAME,
    });
  }
  if (block.diagnostics?.length) {
    const line = document.lineAt(from);
    for (const diagnostic of block.diagnostics) {
      const placed = loweredDiagnostic(uri, diagnostic, line);
      if (placed) found.push(placed);
    }
  }
  return found;
}

export function loweringDiagnostics(
  uri: string,
  document: Pick<DiagnosticDocument, "getText" | "positionAt" | "lineAt">,
  { compilations, topLevel }: LoweredStatements,
): SparkDiagnostic[] {
  const declares = topLevel();
  const found: SparkDiagnostic[] = [];
  const cur = compilations.iter();
  while (cur.value) {
    const block = cur.value.type;
    const declared = declares.get(cur.from);
    const refused = declared === false || (declared === true && block.onlyDeclares === false);
    if (refused || block.diagnostics) {
      for (const diagnostic of statementDiagnostics(uri, document, cur.from, block, refused)) {
        if (!isDecidedByProject(diagnostic)) found.push({ ...diagnostic, origin: FAST_TIER_ORIGIN });
      }
    }
    cur.next();
  }
  return found;
}
