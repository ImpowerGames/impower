import { isAlternatorExpr } from "../../typecheck/bridge/readAlternatorArms";
import type { LuauStatementSource } from "../../typecheck/bridge/readLuauAst";
import {
  AstExpr,
  AstExprIndexName,
  AstExprLocal,
  AstStatBlock,
  visitAst,
  type AstNode,
  type AstStat,
} from "../../typecheck/luau/Ast";
import type { LowerContext } from "../context";
import { offsetAt } from "./luauAst";
import { reassignedConstName } from "./publishesConst";

export interface StatementReading {
  readonly places: string;
  readonly bindings: string;
}

export const readsOwnLocal = (expr: AstExpr): boolean =>
  expr instanceof AstExprLocal && !expr.upvalue;

function bindingOf(node: AstNode): string {
  if (node instanceof AstExprIndexName && node.op === ":" && readsOwnLocal(node.expr)) {
    return "local";
  }
  return node instanceof AstExpr && reassignedConstName(node) ? "const" : "";
}

function ownBindings(statements: readonly AstStat[]): string {
  const bindings: string[] = [];
  const armBodies = new Set<AstStatBlock>();
  let index = 0;
  const visitor = {
    visit(node: AstNode) {
      if (node instanceof AstStatBlock) return armBodies.delete(node);
      if (isAlternatorExpr(node)) for (const { body } of node.arms) armBodies.add(body);
      const binding = bindingOf(node);
      if (binding) bindings.push(`${binding}#${index}`);
      index += 1;
      return true;
    },
  };
  for (const statement of statements) visitAst(statement, visitor);
  return bindings.join(",");
}

export function statementReading(
  statements: readonly LuauStatementSource[],
  from: number,
  ctx: LowerContext,
): StatementReading {
  const places = statements.map(({ statement, nodes }) => {
    const { begin, end } = statement.location;
    const offsets = [offsetAt(begin, ctx), offsetAt(end, ctx), ...nodes.map((node) => node.from)];
    return offsets.map((at) => at - from).join(",");
  });
  return {
    places: places.join(";"),
    bindings: ownBindings(statements.map(({ statement }) => statement)),
  };
}
