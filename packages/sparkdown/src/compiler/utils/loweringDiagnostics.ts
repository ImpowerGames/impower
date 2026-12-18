import type { RangeSet } from "@codemirror/state";
import type { CompiledBlock, InkDiagnostic } from "../classes/annotators/CompilationAnnotator";
import type { SparkdownAnnotation } from "../classes/SparkdownAnnotation";
import type { SparkdownDocument } from "../classes/SparkdownDocument";
import { ErrorType } from "../../inkjs/compiler/Parser/ErrorType";
import { withMessageLines } from "../typecheck/messageLines";
import { LOWERING_CODE, TOP_LEVEL_STATEMENT_CODE } from "../types/DiagnosticCode";
import { FAST_TIER_ORIGIN } from "../types/DiagnosticOrigin";
import { DiagnosticSeverity, type Range, type SparkDiagnostic } from "../types/SparkDiagnostic";
import { PROJECT_DECIDED_CODES } from "../validators/registry";
import { TOP_LEVEL_STATEMENT_MESSAGE } from "./declarationOnly";
import { isConfigDefineKind } from "./defineParts";
import { diagnosticMarkup } from "./diagnosticMarkup";
import { LANGUAGE_NAME } from "./languageName";
import { refusedAtTopLevel } from "./storyAssembly";

type Compilations = RangeSet<SparkdownAnnotation<CompiledBlock>>;

export interface LoweredStatements {
  compilations: Compilations;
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

export const isDecidedByProject = ({ code }: Pick<SparkDiagnostic, "code">): boolean =>
  typeof code === "string" && PROJECT_DECIDED_CODES.has(code);

const firstLineText = (document: SparkdownDocument, from: number): string => {
  const text = document.getText();
  const lineEnd = text.indexOf("\n", from);
  return lineEnd < 0 ? text.slice(from) : text.slice(from, lineEnd);
};

export function firstLineRange(document: SparkdownDocument, from: number): Range {
  const line = firstLineText(document, from);
  const start = document.positionAt(from + line.length - line.trimStart().length);
  return { start, end: { line: start.line, character: start.character + line.trim().length } };
}

const KIND_FIRST_HEADER = /^[ \t]*([_\p{L}][0-9_\p{L}]*)(?:(?:[ \t]+|[.])([_\p{L}][0-9_\p{L}]*))?((?:[ \t]+as[ \t]+[_\p{L}][0-9_\p{L}.]*)?)[ \t]*[{]/u;

function topLevelStatementMessage(line: string): string {
  const header = KIND_FIRST_HEADER.exec(line);
  if (!header || !isConfigDefineKind(header[1]!)) return TOP_LEVEL_STATEMENT_MESSAGE;
  const name = header[2] ? `.${header[2]}` : "";
  return `a definition starts with \`define\`: write \`define ${header[1]}${name}${header[3]} { … }\``;
}

function loweredDiagnostic(uri: string, diagnostic: InkDiagnostic, line: number): SparkDiagnostic | undefined {
  const { source, tags } = diagnostic;
  if (!source) return undefined;
  const range: Range = {
    start: { line: source.startLineNumber - 1 + line, character: source.startCharacterNumber - 1 },
    end: { line: source.endLineNumber - 1 + line, character: source.endCharacterNumber - 1 },
  };
  if (!isPlaced(range)) return undefined;
  const message = diagnostic.messageLinesInChunk ? withMessageLines(diagnostic.message, (n) => n + line) : diagnostic.message;
  return {
    range,
    severity: severityOf(diagnostic.severity),
    code: diagnostic.code ?? LOWERING_CODE,
    message: diagnosticMarkup(message),
    ...(tags?.length ? { tags } : {}),
    relatedInformation: [{ location: { uri, range }, message: "" }],
    source: LANGUAGE_NAME,
  };
}

export function statementDiagnostics(
  uri: string,
  document: SparkdownDocument,
  from: number,
  block: CompiledBlock,
  refused: boolean,
): SparkDiagnostic[] {
  const found: SparkDiagnostic[] = [];
  if (refused) {
    const range = firstLineRange(document, from);
    found.push({
      range,
      severity: DiagnosticSeverity.Error,
      code: TOP_LEVEL_STATEMENT_CODE,
      message: diagnosticMarkup(topLevelStatementMessage(firstLineText(document, from))),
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

export function loweringDiagnostics(uri: string, document: SparkdownDocument, { compilations, topLevel }: LoweredStatements): SparkDiagnostic[] {
  const declares = topLevel();
  const found: SparkDiagnostic[] = [];
  const cur = compilations.iter();
  while (cur.value) {
    const block = cur.value.type;
    const refused = refusedAtTopLevel(declares.get(cur.from), block.content);
    if (refused || block.diagnostics) {
      for (const diagnostic of statementDiagnostics(uri, document, cur.from, block, refused)) {
        if (!isDecidedByProject(diagnostic)) found.push({ ...diagnostic, origin: FAST_TIER_ORIGIN });
      }
    }
    cur.next();
  }
  return found;
}
