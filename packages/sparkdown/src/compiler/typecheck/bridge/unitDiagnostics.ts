import { withMessageLines } from "../../diagnostics/compilerDiagnostics";
import { lintComments } from "../luau/Linter";
import type { Position } from "../luau/Location";
import type { HotComment } from "../luau/Module";
import { documentLine, documentPosition, type LuauUnit } from "./LuauDocumentChecker";
import { trimmedRange, type LineIndex } from "./luauLexUtils";

export const TYPECHECK_UNAVAILABLE_CODE = "TypecheckUnavailable";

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

function failureMessage({ kind, header }: LuauUnit, failure: string): string {
  const unchecked = (what: string, where = "") => `${what} could not be checked, because the type checker failed${where}: ${failure}`;
  switch (kind) {
    case "flow":
      return unchecked(`The types in this ${header?.name === "Branch" ? "branch" : "scene"}`);
    case "prelude":
      return unchecked("The types in this file", " on its functions and its code outside scenes and branches");
    case "file":
      return unchecked("The types in this file");
    case "definitionRead":
      return unchecked("The properties read here");
  }
}

export class DocumentDiagnostics {
  readonly diagnostics: TypecheckDiagnostic[] = [];
  private readonly reported = new Set<string>();

  add(unit: LuauUnit, { begin, end, code, message, unknownGlobal, undeclared }: UnitDiagnostic): void {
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

  addFailure(unit: LuauUnit, failure: string, text: string, index: LineIndex): void {
    const line = documentLine(unit, 0);
    const { from, to } = unit.header ?? { from: index.starts[line]!, to: index.lineEnd(line) };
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
