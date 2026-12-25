import type { SyntaxNode } from "@lezer/common";
import type { FieldText } from "../syntax/unassignedFields";
import {
  type AstExpr,
  AstExprBinary,
  AstExprCall,
  AstExprGlobal,
  AstExprLocal,
  AstExprTypeAssertion,
} from "../typecheck/luau/Ast";

export type FieldKeysReader = (defines: readonly SyntaxNode[], text: FieldText) => ReadonlySet<number>;

export const noFieldKeys: FieldKeysReader = () => new Set();

export function readsAfterFieldKey(expr: AstExpr): AstExpr[] {
  if (expr instanceof AstExprGlobal || expr instanceof AstExprLocal) return [];
  if (expr instanceof AstExprBinary) return [...readsAfterFieldKey(expr.left), expr.right];
  if (expr instanceof AstExprTypeAssertion) return readsAfterFieldKey(expr.expr);
  if (expr instanceof AstExprCall) return [...readsAfterFieldKey(expr.func), ...expr.args];
  return [expr];
}
