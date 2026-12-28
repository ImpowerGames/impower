import type { SourceMetadata } from "../types/Error";
import type { AssetCollision, DiagnosticOrigin, DiagnosticSeverity, Range, RelatedPlace, Reported, SparkDiagnostic } from "../types/diagnosticTypes";
import { LANGUAGE_NAME, type DiagnosticDocument } from "../types/documentTypes";
import type { SparkProgram } from "../types/programTypes";
import assetDiagnostics from "./assetCollisions.diagnostics.ts";
import { diagnosticMarkup, report } from "./defineDiagnostics.ts";
import startParameters from "../validators/script/startSceneParameters.diagnostics.ts";
import startScene from "../validators/statement/startScene.diagnostics.ts";
import { publishedDataField, publishedPlaces, wordingOfReport } from "./wordedDiagnostics";

export { diagnosticMarkup } from "./defineDiagnostics.ts";
export { withMessageLines } from "./upstreamLines.ts";

export const NO_START_SCENE_MESSAGE = startScene["no-start-scene"].text;

export const isStartSceneMessage = (message: string): boolean =>
  message === NO_START_SCENE_MESSAGE || message === startParameters["start-scene-parameters"].text;

export const CHOICE_OUTSIDE_CHOOSE_MESSAGE =
  "Choice mark (`*` / `+`) must appear inside a `choose ... end` block. Wrap the choices in `choose` or remove the mark.";

export const labelBetweenOptionsMessage = (name: string): string =>
  `Inside a block of a \`choose\`, a label can't stand between two options at their own level. To name the option above it, indent \`label ${name}\` further than that option.`;

export const quotePathMessage = (operand: string): string =>
  `Quote a path: run "${operand}"`;

export const closeQuoteMessage = (operand: string): string =>
  `Close the quote: run ${operand}${operand[0]}`;

export function stampOrigin(
  program: SparkProgram,
  origin: DiagnosticOrigin,
): void {
  for (const diagnostics of Object.values(program.diagnostics ?? {})) {
    for (const diagnostic of diagnostics) diagnostic.origin ??= origin;
  }
}

export function lineSourceOf(
  document: Pick<DiagnosticDocument, "getLineText"> | undefined,
  uri: string,
  line: number,
): SourceMetadata {
  const text =
    document?.getLineText(line).replace(/\r?\n$|\r$/, "") ?? "";
  const blank = text.trim() === "";
  return {
    filePath: uri,
    startLineNumber: line + 1,
    startCharacterNumber: blank
      ? 1
      : 1 + (text.length - text.trimStart().length),
    endLineNumber: line + 1,
    endCharacterNumber: 1 + (blank ? text.length : text.trimEnd().length),
  } as SourceMetadata;
}

export function buildDiagnostic(
  message: string,
  severity: DiagnosticSeverity,
  uri: string,
  range: Range,
  tags?: number[],
): SparkDiagnostic | null {
  const { start, end } = range;
  if (
    start.character < 0 ||
    start.line > end.line ||
    (start.line === end.line && start.character > end.character)
  ) {
    console.warn(
      "HIDDEN",
      message,
      severity,
      uri,
      start.line,
      start.character,
      end.line,
      end.character,
    );
    return null;
  }
  const relatedInformation = uri
    ? [
        {
          location: { uri, range },
          message: "",
        },
      ]
    : [];
  const diagnostic: SparkDiagnostic = {
    range,
    severity,
    message: diagnosticMarkup(message),
    relatedInformation,
    source: LANGUAGE_NAME,
  };
  if (tags && tags.length > 0) {
    diagnostic.tags = tags;
  }
  return diagnostic;
}

const FILE_START: Range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };

export const ASSET_COLLISION_CODES: readonly string[] = Object.keys(assetDiagnostics);

export function assetCollisionReport({ type, name, files }: AssetCollision, reportedOn?: string): { report: Reported; relatedInformation: RelatedPlace[] } {
  const paths = files.map(({ path }) => path);
  return {
    report: report(assetDiagnostics[reportedOn === undefined ? "asset-collision" : "asset-collision-in-file"], {
      name,
      type,
      paths: paths.slice(0, -1).map((path) => `\`${path}\``).join(", "),
      path_last: paths.at(-1)!,
    }),
    relatedInformation: files.filter(({ uri }) => uri !== reportedOn).map(({ uri }) => ({ location: { uri, range: FILE_START } })),
  };
}

export function assetCollisionDiagnostic(collision: AssetCollision, uri: string): SparkDiagnostic {
  const { report, relatedInformation } = assetCollisionReport(collision, uri);
  return {
    range: FILE_START,
    ...wordingOfReport(report),
    ...publishedDataField(undefined, report),
    relatedInformation: publishedPlaces(relatedInformation, { uri, range: FILE_START }, report),
    source: LANGUAGE_NAME,
  };
}

export function rangeContains(range: Range, position: { line: number; character: number }): boolean {
  const { start, end } = range;
  const afterStart = position.line > start.line || (position.line === start.line && position.character >= start.character);
  const beforeEnd = position.line < end.line || (position.line === end.line && position.character <= end.character);
  return afterStart && beforeEnd;
}

const before = (a: { line: number; character: number }, b: { line: number; character: number }) =>
  a.line < b.line || (a.line === b.line && a.character <= b.character);

export const rangesMeet = (a: Range, b: Range): boolean => before(a.start, b.end) && before(b.start, a.end);

export const rangesStartTogether = (a: Range, b: Range): boolean =>
  a.start.line === b.start.line && a.start.character === b.start.character;

export const rangeCovers = (outer: Range, inner: Range): boolean =>
  before(outer.start, inner.start) && before(inner.end, outer.end);

const isEmpty = ({ start, end }: Range) => start.line === end.line && start.character === end.character;

const endsBefore = (a: Range, b: Range): boolean => !isEmpty(a) && before(a.end, b.start);

export const rangesOverlap = (a: Range, b: Range): boolean => rangesMeet(a, b) && !endsBefore(a, b) && !endsBefore(b, a);
