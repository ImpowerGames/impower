import { withMessageLines } from "../../diagnostics/compilerDiagnostics";
import { lintComments } from "../luau/Linter";
import { type Location, Position } from "../luau/Location";
import type { HotComment } from "../luau/Module";
import { documentLine, documentPosition, isHiddenLine, type LuauUnit } from "./LuauDocumentChecker";

export interface UndeclaredProperty {
  type: string;
  path: readonly string[];
  key: string;
}

export interface TypecheckDiagnostic {
  start: { line: number; character: number };
  end: { line: number; character: number };
  code: string;
  message: string;
  unknownGlobal?: string;
  undeclared?: UndeclaredProperty;
}

export interface UnitDiagnostic {
  begin: Pick<Position, "line" | "column">;
  end: Pick<Position, "line" | "column">;
  code: string;
  message: string;
  unknownGlobal?: string;
  undeclared?: UndeclaredProperty;
}

export function inDocumentLines(unit: LuauUnit, message: string): string {
  return withMessageLines(message, (line) => documentLine(unit, line - 1) + 1);
}

export function reportsAt({ reportedIn }: Pick<LuauUnit, "reportedIn">, { line, column }: Pick<Position, "line" | "column">): boolean {
  return !reportedIn || isWithin(reportedIn, line, column);
}

function isWithin(spans: readonly Location[], line: number, column: number): boolean {
  const at = new Position(line, column);
  return spans.some(({ begin, end }) => begin.le(at) && end.ge(at));
}

export class DocumentDiagnostics {
  readonly diagnostics: TypecheckDiagnostic[] = [];
  private readonly reported = new Set<string>();

  add(unit: LuauUnit, { begin, end, code, message, unknownGlobal, undeclared }: UnitDiagnostic): void {
    if (isHiddenLine(begin.line) || !reportsAt(unit, begin) || isWithin(unit.unreadTypes ?? [], begin.line, begin.column)) return;
    const diagnostic: TypecheckDiagnostic = {
      start: documentPosition(unit, begin),
      end: documentPosition(unit, end),
      code,
      message: inDocumentLines(unit, message),
      ...(unknownGlobal === undefined ? {} : { unknownGlobal }),
      ...(undeclared === undefined ? {} : { undeclared }),
    };
    const { start, end: last } = diagnostic;
    const key = `${start.line}:${start.character}-${last.line}:${last.character} ${diagnostic.message}`;
    if (this.reported.has(key)) return;
    this.reported.add(key);
    this.diagnostics.push(diagnostic);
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
