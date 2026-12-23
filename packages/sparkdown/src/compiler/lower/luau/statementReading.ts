import type { LuauStatementSource } from "../../typecheck/bridge/readLuauAst";
import {
  AstExpr,
  AstExprIndexName,
  AstExprLocal,
  visitAst,
  type AstNode,
  type AstStat,
} from "../../typecheck/luau/Ast";
import type { LowerContext } from "../context";
import { offsetAt } from "./luauAst";
import { reassignedConstName } from "./publishesConst";

export interface StatementReading {
  readonly extent: string;
  readonly bindings: string;
}

export const readsOwnLocal = (expr: AstExpr): boolean =>
  expr instanceof AstExprLocal && !expr.upvalue;

function bindingOf(node: AstNode): string {
  if (node instanceof AstExprIndexName && node.op === ":") {
    return readsOwnLocal(node.expr) ? "local" : "other";
  }
  return node instanceof AstExpr && reassignedConstName(node) ? "const" : "";
}

function nameBindings(statement: AstStat): string {
  const bindings: string[] = [];
  visitAst(statement, {
    visit(node) {
      const binding = bindingOf(node);
      if (binding) bindings.push(binding);
      return true;
    },
  });
  return bindings.join(",");
}

export function statementReading(
  statements: readonly LuauStatementSource[],
  from: number,
  ctx: LowerContext,
): StatementReading {
  const extents = statements.map(({ statement, nodes }) => {
    const { begin, end } = statement.location;
    const places = [offsetAt(begin, ctx), offsetAt(end, ctx), ...nodes.map((node) => node.from)];
    return places.map((at) => at - from).join(",");
  });
  return {
    extent: extents.join(";"),
    bindings: statements.map(({ statement }) => nameBindings(statement)).join(";"),
  };
}
