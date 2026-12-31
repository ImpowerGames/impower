import type { AnalysisRange } from "../../../analysis-backend/contract";
import { commentAt } from "../../syntax/codeComments";
import { AstExprBinary, AstStatCompoundAssign, BinaryOp, visitAst, type AstNode } from "../luau/Ast";
import { Location, Position } from "../luau/Location";
import { documentLine, type LuauUnit } from "./LuauDocumentChecker";
import type { LineIndex } from "./luauLexUtils";

export interface UnitText {
  units: readonly { unit: LuauUnit }[];
  text: string;
  lineIndex: () => LineIndex;
}

interface Division {
  location: Location;
  isBackslash: boolean;
}

const NAMES_DIVISION = /^((?:Binary )?[Oo]perator '?|Unknown type used in )\/\/(?='? )/;

function tokenStart(text: string, from: number): number {
  let at = from;
  for (;;) {
    while (at < text.length && /\s/.test(text[at]!)) at += 1;
    const comment = commentAt(text, at);
    if (!comment) return at;
    at = comment.to;
  }
}

const linesUp = (lines: number, { begin, end }: Location): Location =>
  new Location(new Position(begin.line - lines, begin.column), new Position(end.line - lines, end.column));

function treesOf({ root, firstLine = 0, story }: LuauUnit): { tree: AstNode; firstLine: number }[] {
  const trees: { tree: AstNode; firstLine: number }[] = [{ tree: root, firstLine }];
  for (const statement of [...(story?.statements.values() ?? [])].flat()) {
    if ("expr" in statement) trees.push({ tree: statement.expr, firstLine: statement.firstLine });
    if ("unfinished" in statement) trees.push({ tree: statement.unfinished, firstLine: statement.firstLine });
  }
  return trees;
}

function divisionsIn(unit: LuauUnit, { text, lineIndex }: UnitText): Division[] {
  const found: Division[] = [];
  for (const { tree, firstLine } of treesOf(unit)) {
    visitAst(tree, {
      visit(node) {
        if ((node instanceof AstExprBinary || node instanceof AstStatCompoundAssign) && node.op === BinaryOp.FloorDiv) {
          const { end } = linesUp(firstLine, (node instanceof AstExprBinary ? node.left : node.variable).location);
          const leftEnd = lineIndex().starts[documentLine(unit, end.line)]! + end.column;
          found.push({ location: linesUp(firstLine, node.location), isBackslash: text[tokenStart(text, leftEnd)] === "\\" });
        }
        return true;
      },
    });
  }
  return found;
}

function* divisionsNearest(unit: LuauUnit, { start, end }: AnalysisRange, document: UnitText, documents: () => readonly UnitText[]): Generator<Division[]> {
  const place = new Location(new Position(start.line, start.column), new Position(end.line, end.column));
  const own = divisionsIn(unit, document);
  yield own.filter(({ location }) => location.encloses(place)).slice(-1);
  yield own.filter(({ location }) => place.encloses(location));
  yield own;
  yield documents().flatMap((other) => other.units.flatMap((placed) => divisionsIn(placed.unit, other)));
}

export function withWrittenDivision(message: string, unit: LuauUnit, range: AnalysisRange, document: UnitText, documents: () => readonly UnitText[]): string {
  if (!NAMES_DIVISION.test(message)) return message;
  for (const divisions of divisionsNearest(unit, range, document, documents)) {
    if (divisions.length === 0) continue;
    return divisions.every(({ isBackslash }) => isBackslash) ? message.replace(NAMES_DIVISION, (_, before: string) => `${before}\\`) : message;
  }
  return message;
}
