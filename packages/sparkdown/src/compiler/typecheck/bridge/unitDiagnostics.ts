import { withMessageLines } from "../../diagnostics/compilerDiagnostics";
import { lintComments } from "../luau/Linter";
import { Location, Position } from "../luau/Location";
import type { HotComment } from "../luau/Module";
import { documentLine, documentPosition, isHiddenLine, isStoryLine, type LuauUnit } from "./LuauDocumentChecker";
import { trimmedRange, type LineIndex } from "./luauLexUtils";

export const TYPECHECK_UNAVAILABLE_CODE = "TypecheckUnavailable";

export interface UndeclaredProperty {
  type: string;
  path: readonly string[];
  added?: readonly string[];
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

export interface TypecheckDiagnostic {
  start: { line: number; character: number };
  end: { line: number; character: number };
  code: string;
  message: string;
  unknownGlobal?: string;
  displayed?: true;
  definitionValue?: true;
  undeclared?: UndeclaredProperty;
  missed?: MissedField;
}

export interface UnitDiagnostic {
  begin: Pick<Position, "line" | "column">;
  end: Pick<Position, "line" | "column">;
  code: string;
  message: string;
  unknownGlobal?: string;
  undeclared?: UndeclaredProperty;
  missed?: MissedField;
}

export function inDocumentLines(unit: LuauUnit, message: string): string {
  return withMessageLines(message, (line) => documentLine(unit, line - 1) + 1);
}

function failureMessage({ kind, header, reportedIn }: LuauUnit, failure: string): string {
  const unchecked = (what: string, where = "") => `${what} could not be checked, because the type checker failed${where}: ${failure}`;
  switch (kind) {
    case "flow":
      return unchecked(`The types in this ${header?.name === "Branch" ? "branch" : "scene"}`);
    case "prelude":
      return unchecked("The types in this file", " on its functions and its code outside scenes and branches");
    case "file":
      return unchecked("The types in this file");
    case "definition":
      return unchecked(`The types in ${reportedIn && reportedIn.length > 1 ? "these definitions" : "this definition"}`);
    case "definitionFunction":
      return unchecked(`The types in ${reportedIn && reportedIn.length > 1 ? "these functions" : "this function"}`);
    case "definitionRead":
      return unchecked("The properties read here");
    case "definitionValue":
      return unchecked("The values in this definition");
  }
}

export function reportsAt({ reportedIn }: Pick<LuauUnit, "reportedIn">, { line, column }: Pick<Position, "line" | "column">): boolean {
  return !reportedIn || isWithin(reportedIn, line, column);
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

export function withoutRepeatedFailures(failures: ReadonlyMap<LuauUnit, string>): ReadonlyMap<LuauUnit, string> {
  const failed = [...failures.keys()];
  const flows = new Set(failed.flatMap(({ kind, header }) => (kind === "flow" && header ? [header.from] : [])));
  const functions = failed.flatMap((unit) => (unit.kind === "definitionFunction" ? (unit.reportedIn ?? [unit.root.location]).map((span) => documentSpan(unit, span)) : []));
  return new Map(
    [...failures].filter(([unit]) => {
      if (unit.kind === "definitionRead") return !isWithin(functions, unit.lines[0]!, unit.root.location.begin.column);
      return (unit.kind !== "definition" && unit.kind !== "definitionFunction") || !unit.header || !flows.has(unit.header.from);
    }),
  );
}

function beginsInside(bodies: readonly Location[], { line, column }: Pick<Position, "line" | "column">): boolean {
  const at = new Position(line, column);
  return bodies.some(({ begin, end }) => begin.le(at) && end.gt(at));
}

const UNPLACED_RETURN_CODE = "TypePackMismatch";

const isAtReturn = ({ story }: LuauUnit, { line, column }: Pick<Position, "line" | "column">): boolean =>
  story !== undefined && story.returns.some((at) => at.line === line && at.column === column);

export const messagePlace = ({ line, column }: Pick<Position, "line" | "column">): string => `${line}:${column}`;

export class DocumentDiagnostics {
  readonly diagnostics: TypecheckDiagnostic[] = [];
  private readonly reported = new Map<string, TypecheckDiagnostic>();

  add(unit: LuauUnit, { begin, end, code, message, unknownGlobal, undeclared, missed }: UnitDiagnostic): void {
    if (!undeclared && isWithin(unit.armRanges ?? [], begin.line, begin.column)) return;
    if (isHiddenLine(begin.line) || !reportsAt(unit, begin) || isWithin(unit.unreadTypes ?? [], begin.line, begin.column) || beginsInside(unit.functionBodies ?? [], begin)) return;
    if (code === UNPLACED_RETURN_CODE && isAtReturn(unit, begin)) return;
    const diagnostic: TypecheckDiagnostic = {
      start: documentPosition(unit, begin),
      end: documentPosition(unit, end),
      code,
      message: unit.messages?.get(messagePlace(begin)) ?? inDocumentLines(unit, message),
      ...(unknownGlobal === undefined ? {} : { unknownGlobal, ...(isStoryLine(begin.line) ? { displayed: true } : {}) }),
      ...(undeclared === undefined ? {} : { undeclared }),
      ...(missed === undefined ? {} : { missed }),
    };
    const { start, end: last } = diagnostic;
    const key = `${start.line}:${start.character}-${last.line}:${last.character} ${diagnostic.message}`;
    const reported = this.reported.get(key) ?? diagnostic;
    if (unit.kind === "definitionValue") reported.definitionValue = true;
    if (reported !== diagnostic) return;
    this.reported.set(key, diagnostic);
    this.diagnostics.push(diagnostic);
  }

  addFailure(unit: LuauUnit, failure: string, text: string, index: LineIndex): void {
    const { from, to } = failurePlace(unit, index);
    const [start, end] = trimmedRange(text, from, to).map((offset) => {
      const { line, column } = index.position(offset);
      return { line, character: column };
    }) as [TypecheckDiagnostic["start"], TypecheckDiagnostic["end"]];
    this.diagnostics.push({ start, end, code: TYPECHECK_UNAVAILABLE_CODE, message: failureMessage(unit, failure) });
  }

  addCommentDirectives(unit: LuauUnit, hotcomments: readonly HotComment[]): void {
    for (const warning of lintComments(hotcomments)) {
      this.diagnostics.push({
        start: documentPosition(unit, warning.location.begin),
        end: documentPosition(unit, warning.location.end),
        code: "CommentDirective",
        message: warning.text,
      });
    }
  }
}
