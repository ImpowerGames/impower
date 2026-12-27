import type { SyntaxNode } from "@lezer/common";
import type { NumberedBlock } from "../syntax/numberedBlocks";
import type { FieldText } from "../syntax/unassignedFields";
import type { UnreadLines } from "../syntax/unreadLines";
import {
  type AstExpr,
  AstExprBinary,
  AstExprCall,
  AstExprGlobal,
  AstExprLocal,
  AstExprTypeAssertion,
} from "../typecheck/luau/Ast";

export type UnreadLinesReader = (defines: readonly SyntaxNode[], text: FieldText) => UnreadLines;

export type NumberedBlocksReader = (defines: readonly SyntaxNode[], text: FieldText) => readonly NumberedBlock[];

export interface DefineReader {
  unreadLines: UnreadLinesReader;
  numberedBlocks: NumberedBlocksReader;
}

export const noUnreadLines: UnreadLinesReader = () => ({ keys: [], ignored: [] });

export function readsAfterFieldKey(expr: AstExpr): AstExpr[] {
  if (expr instanceof AstExprGlobal || expr instanceof AstExprLocal) return [];
  if (expr instanceof AstExprBinary) return [...readsAfterFieldKey(expr.left), expr.right];
  if (expr instanceof AstExprTypeAssertion) return readsAfterFieldKey(expr.expr);
  if (expr instanceof AstExprCall) return [...readsAfterFieldKey(expr.func), ...expr.args];
  return [expr];
}
