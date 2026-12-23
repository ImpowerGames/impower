import type { LuauStatementSource } from "../../typecheck/bridge/readLuauAst";
import {
  AstExpr,
  AstExprIndexName,
  AstExprLocal,
  visitAst,
  type AstNode,
  type AstStat,
} from "../../typecheck/luau/Ast";
import type { Position } from "../../typecheck/luau/Location";
import type { LowerContext } from "../context";
import { offsetAt } from "./luauAst";
import { reassignedConstName } from "./publishesConst";

export const readsOwnLocal = (expr: AstExpr): boolean =>
  expr instanceof AstExprLocal && !expr.upvalue;

function bindingOf(node: AstNode): string {
  if (node instanceof AstExprIndexName && node.op === ":" && readsOwnLocal(node.expr)) {
    return "local";
  }
  return node instanceof AstExpr && reassignedConstName(node) ? "const" : "";
}

function nameBindings(statement: AstStat, placeOf: (position: Position) => number): string[] {
  const bindings: string[] = [];
  visitAst(statement, {
    visit(node) {
      const binding = bindingOf(node);
      if (binding) bindings.push(`${binding}@${placeOf(node.location.begin)}`);
      return true;
    },
  });
  return bindings;
}

export function statementReading(
  statements: readonly LuauStatementSource[],
  from: number,
  ctx: LowerContext,
): string {
  const placeOf = (position: Position) => offsetAt(position, ctx) - from;
  return statements
    .map(({ statement, nodes }) =>
      [
        placeOf(statement.location.begin),
        placeOf(statement.location.end),
        ...nodes.map((node) => node.from - from),
        ...nameBindings(statement, placeOf),
      ].join(","),
    )
    .join(";");
}
