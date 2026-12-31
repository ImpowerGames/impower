import { report } from "../../diagnostics/defineDiagnostics.ts";
import { PICTURE_KIND } from "../../syntax/luauTreeHelpers";
import type { Reported } from "../../types/diagnosticTypes";
import {
  AstExprGlobal,
  AstExprGroup,
  AstExprIndexName,
  AstExprSparkdownPicture,
  AstExprTypeAssertion,
  AstTypeReference,
  visitAst,
  type AstExpr,
} from "../luau/Ast";
import type { Position } from "../luau/Location";
import type { LuauUnit } from "./LuauDocumentChecker";
import diagnostics from "./doubledPictureColon.diagnostics.ts";

function pictureWritten(expr: AstExpr): string | undefined {
  if (expr instanceof AstExprGroup) return pictureWritten(expr.expr);
  if (expr instanceof AstExprSparkdownPicture) return expr.look;
  const isPicture = expr instanceof AstExprIndexName && expr.op === "." && expr.expr instanceof AstExprGlobal && expr.expr.name === PICTURE_KIND;
  return isPicture ? expr.index : undefined;
}

export function doubledColonReport({ root, firstLine = 0 }: Pick<LuauUnit, "root" | "firstLine">, { line, column }: Pick<Position, "line" | "column">): Reported | undefined {
  let found: Reported | undefined;
  visitAst(root, {
    visit(node) {
      if (found) return false;
      if (!(node instanceof AstExprTypeAssertion) || !(node.annotation instanceof AstTypeReference)) return true;
      const { location, prefix, name, hasParameterList } = node.annotation;
      if (hasParameterList || location.begin.line - firstLine !== line || location.begin.column !== column) return true;
      const picture = pictureWritten(node.expr);
      const option = prefix === undefined ? name : `${prefix}.${name}`;
      if (picture !== undefined) found = report(diagnostics["doubled-colon-in-picture"], { picture, option });
      return true;
    },
  });
  return found;
}
