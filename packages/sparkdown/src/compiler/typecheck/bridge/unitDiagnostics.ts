import { inPlainText, mapReportedLines, report, reportKey, reportUpstream } from "../../diagnostics/defineDiagnostics.ts";
import type { Reported } from "../../types/diagnosticTypes";
import { lintComments } from "../luau/Linter";
import { Location, Position } from "../luau/Location";
import type { HotComment } from "../luau/Module";
import { documentLine, documentPosition, isHiddenLine, isStoryLine, type LuauUnit, type TableGiven } from "./LuauDocumentChecker";
import { doubledColonReport } from "./doubledPictureColon";
import { trimmedRange, type LineIndex } from "./luauLexUtils";
import { ERROR_NAME } from "./luauReadTypes";
import diagnostics from "./unitDiagnostics.diagnostics.ts";

export interface UndeclaredProperty {
  type: string;
  path: readonly string[];
  added?: readonly string[];
  kinds?: readonly string[];
  hasFixedFields?: true;
  key: string;
}

export interface FieldOwner {
  name: string;
  path: readonly string[];
}

export interface MissedField {
  key: string;
  owners: readonly FieldOwner[];
}

export type TypecheckDiagnostic = {
  start: { line: number; character: number };
  end: { line: number; character: number };
  unknownGlobal?: string;
  unknownType?: string;
  displayed?: true;
  definitionValue?: true;
  undeclared?: UndeclaredProperty;
  missed?: MissedField;
  report: Reported;
};

export type UnitDiagnostic = {
  begin: Pick<Position, "line" | "column">;
  end: Pick<Position, "line" | "column">;
  unknownGlobal?: string;
  unknownType?: string;
  undeclared?: UndeclaredProperty;
  missed?: MissedField;
  report: Reported;
};

export const inDocumentLines = (unit: LuauUnit, reported: Reported): Reported => mapReportedLines(reported, (line) => documentLine(unit, line - 1) + 1);

export const checkerReport = (kind: string, text: string): Reported => inPlainText(reportUpstream(kind, "warning", text));

function failureReport({ kind, header, reportedIn, isGivenToNew }: LuauUnit, failure: string): Reported {
  const isGroup = reportedIn !== undefined && reportedIn.length > 1;
  const entryOf = () => {
    switch (kind) {
      case "flow":
        return diagnostics[header?.name === "Branch" ? "unchecked-branch" : "unchecked-scene"];
      case "prelude":
        return diagnostics["unchecked-functions-and-top-level"];
      case "file":
        return diagnostics["unchecked-file"];
      case "definition":
        return diagnostics[isGroup ? "unchecked-definitions" : "unchecked-definition"];
      case "definitionFunction":
        return diagnostics[isGroup ? "unchecked-function-group" : "unchecked-function"];
      case "definitionRead":
        return diagnostics["unchecked-property-reads"];
      case "definitionValue":
        return diagnostics[isGivenToNew ? "unchecked-new-values" : "unchecked-definition-values"];
    }
  };
  return inPlainText(report(entryOf(), { failure }));
}

export function reportsAt({ reportedIn }: Pick<LuauUnit, "reportedIn">, { line, column }: Pick<Position, "line" | "column">): boolean {
  return !reportedIn || isStoryLine(line) || isWithin(reportedIn, line, column);
}

function isWithin(spans: readonly Location[], line: number, column: number): boolean {
  const at = new Position(line, column);
  return spans.some(({ begin, end }) => begin.le(at) && end.ge(at));
}

function documentSpan(unit: LuauUnit, { begin, end }: Location): Location {
  return new Location(new Position(documentLine(unit, begin.line), begin.column), new Position(documentLine(unit, end.line), end.column));
}

function failurePlace(unit: LuauUnit, index: LineIndex): { from: number; to: number } {
  const own = unit.reportedIn?.[0];
  if (!own && unit.header) return unit.header;
  const line = documentLine(unit, own?.begin.line ?? 0);
  const lineEnd = index.lineEnd(line);
  if (!own) return { from: index.starts[line]!, to: lineEnd };
  const ownEnd = index.starts[documentLine(unit, own.end.line)]! + own.end.column;
  return { from: index.starts[line]! + own.begin.column, to: Math.min(lineEnd, ownEnd) };
}

const writtenTokens = (unit: LuauUnit): Location[] => unit.tokenRanges.map((token) => documentSpan(unit, token));

const reportedTokens = (unit: LuauUnit): Location[] => unit.tokenRanges.filter(({ begin }) => reportsAt(unit, begin)).map((token) => documentSpan(unit, token));

function statementSpans({ root, lines, firstLine = 0 }: LuauUnit): Location[] {
  const moved = ({ line, column }: Position) => new Position(lines[line - firstLine]!, column);
  return root.body.map(({ location: { begin, end } }) => new Location(moved(begin), moved(end)));
}

const overlaps = (spans: readonly Location[], others: readonly Location[]): boolean =>
  spans.some(({ begin, end }) => others.some((other) => begin.lt(other.end) && end.gt(other.begin)));

export function withoutRepeatedFailures(failures: ReadonlyMap<LuauUnit, string>): ReadonlyMap<LuauUnit, string> {
  const failed = [...failures.keys()];
  const ofKind = (kind: LuauUnit["kind"]) => failed.filter((unit) => unit.kind === kind);
  const flows = new Set(ofKind("flow").flatMap(({ header }) => (header ? [header.from] : [])));
  const functions = ofKind("definitionFunction").flatMap(reportedTokens);
  const inFunctions = new Set(functions.map(({ begin }) => messagePlace(begin)));
  const reported = [...functions, ...ofKind("definition").flatMap(reportedTokens)];
  const reads = ofKind("definitionRead").flatMap(statementSpans);
  const isRepeated = (unit: LuauUnit): boolean => {
    const isInFailedFlow = unit.header !== undefined && flows.has(unit.header.from);
    switch (unit.kind) {
      case "definitionFunction":
        return isInFailedFlow;
      case "definition":
        return isInFailedFlow || writtenTokens(unit).some(({ begin }) => inFunctions.has(messagePlace(begin)));
      case "definitionRead":
        return overlaps(statementSpans(unit), reported);
      case "definitionValue":
        return overlaps(statementSpans(unit), [...reported, ...reads]);
      default:
        return false;
    }
  };
  return new Map([...failures].filter(([unit]) => !isRepeated(unit)));
}

function beginsInside(bodies: readonly Location[], { line, column }: Pick<Position, "line" | "column">): boolean {
  const at = new Position(line, column);
  return bodies.some(({ begin, end }) => begin.le(at) && end.gt(at));
}

const isPlacedAt = (at: Location, { begin, end }: UnitDiagnostic): boolean => messagePlace(at.begin) === messagePlace(begin) && messagePlace(at.end) === messagePlace(end);

const spanOf = ({ begin, end }: UnitDiagnostic): Location => new Location(new Position(begin.line, begin.column), new Position(end.line, end.column));

const UNPLACED_RETURN_CODE = "TypePackMismatch";
const MISMATCH_CODE = "TypeMismatch";
export const UNKNOWN_NAME_CODE = "UnknownSymbol";
export const UNEXPECTED_ITEM_CODE = "UnexpectedArrayLikeTableItem";

function authoredReport(unit: LuauUnit, { begin, unknownGlobal, report: { code } }: UnitDiagnostic): Reported | undefined {
  const authored = unit.messages?.get(messagePlace(begin));
  return authored ?? (code === UNKNOWN_NAME_CODE && unknownGlobal === undefined ? doubledColonReport(unit, begin) : undefined);
}

const isAtReturn = ({ story }: LuauUnit, { line, column }: Pick<Position, "line" | "column">): boolean =>
  story !== undefined && story.returns.some((at) => at.line === line && at.column === column);

export const messagePlace = ({ line, column }: Pick<Position, "line" | "column">): string => `${line}:${column}`;

export class DocumentDiagnostics {
  readonly diagnostics: TypecheckDiagnostic[] = [];
  private readonly reported = new Map<string, TypecheckDiagnostic>();
  private readonly refusedTables = new Set<TableGiven>();
  private readonly refusedValues = new Map<LuauUnit, UnitDiagnostic[]>();

  add(unit: LuauUnit, found: UnitDiagnostic): void {
    const { begin, end, unknownGlobal, unknownType, undeclared, missed } = found;
    const code = found.report.code;
    if (unknownType?.includes(ERROR_NAME)) return;
    if (isHiddenLine(begin.line) || !reportsAt(unit, begin) || isWithin(unit.unreadTypes ?? [], begin.line, begin.column) || beginsInside(unit.functionBodies ?? [], begin)) return;
    if (code === UNPLACED_RETURN_CODE && isAtReturn(unit, begin)) return;
    if (code === MISMATCH_CODE && this.isInRefusedTable(unit, found)) return;
    if ((unit.kind === "definitionValue" || unit.kind === "definition") && this.isRefusedAlready(unit, found, code)) return;
    const diagnostic: TypecheckDiagnostic = {
      start: documentPosition(unit, begin),
      end: documentPosition(unit, end),
      report: authoredReport(unit, found) ?? inDocumentLines(unit, found.report),
      ...(unknownGlobal === undefined ? {} : { unknownGlobal, ...(isStoryLine(begin.line) ? { displayed: true } : {}) }),
      ...(unknownType === undefined ? {} : { unknownType }),
      ...(undeclared === undefined ? {} : { undeclared }),
      ...(missed === undefined ? {} : { missed }),
    };
    const { start, end: last } = diagnostic;
    const key = `${start.line}:${start.character}-${last.line}:${last.character} ${reportKey(diagnostic.report)}`;
    const reported = this.reported.get(key) ?? diagnostic;
    if (unit.kind === "definitionValue") reported.definitionValue = true;
    if (reported !== diagnostic) return;
    this.reported.set(key, diagnostic);
    this.diagnostics.push(diagnostic);
  }

  private isInRefusedTable(unit: LuauUnit, found: UnitDiagnostic): boolean {
    const given = unit.tablesGiven ?? [];
    if (given.some((outer) => this.refusedTables.has(outer) && outer.values.some((value) => isPlacedAt(value, found)))) return true;
    for (const tableGiven of given) if (isPlacedAt(tableGiven.table, found)) this.refusedTables.add(tableGiven);
    return false;
  }

  private isRefusedAlready(unit: LuauUnit, found: UnitDiagnostic, code: string): boolean {
    if (code !== MISMATCH_CODE && code !== UNEXPECTED_ITEM_CODE) return false;
    const at = spanOf(found);
    const refused = this.refusedValues.get(unit) ?? [];
    const isRepeated = refused.some((other) => other.report.code !== code && (isPlacedAt(at, other) || (unit.kind === "definitionValue" && code === UNEXPECTED_ITEM_CODE && spanOf(other).encloses(at))));
    if (!isRepeated) this.refusedValues.set(unit, [...refused, found]);
    return isRepeated;
  }

  addFailure(unit: LuauUnit, failure: string, text: string, index: LineIndex): void {
    const { from, to } = failurePlace(unit, index);
    const [start, end] = trimmedRange(text, from, to).map((offset) => {
      const { line, column } = index.position(offset);
      return { line, character: column };
    }) as [TypecheckDiagnostic["start"], TypecheckDiagnostic["end"]];
    this.diagnostics.push({ start, end, report: failureReport(unit, failure) });
  }

  addCommentDirectives(unit: LuauUnit, hotcomments: readonly HotComment[]): void {
    for (const warning of lintComments(hotcomments)) {
      this.diagnostics.push({
        start: documentPosition(unit, warning.location.begin),
        end: documentPosition(unit, warning.location.end),
        report: checkerReport("CommentDirective", warning.text),
      });
    }
  }
}
