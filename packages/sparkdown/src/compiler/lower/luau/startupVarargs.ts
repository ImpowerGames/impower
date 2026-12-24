import { AstExprFunction, AstExprVarargs, visitAst, type AstExpr } from "../../typecheck/luau/Ast";
import type { DefineKeyword } from "../../types/definitionTypes";
import { DEFINE_VARARGS_CODE, STORE_VARARGS_CODE } from "../../types/diagnosticTypes";
import { ErrorType } from "../../types/Error";
import type { LowerContext } from "../context";
import { makeSource } from "../weave/debugMetadata";
import { rangeOf } from "./luauAst";

const STORE_REPORT = {
  code: STORE_VARARGS_CODE,
  remedy: "give each name its own value, or call a function that returns them",
};

const DEFINE_REPORT = { code: DEFINE_VARARGS_CODE, remedy: "give the property its own value" };

export function varargsIn(expr: AstExpr): AstExprVarargs[] {
  const found: AstExprVarargs[] = [];
  visitAst(expr, {
    visit: (node) => {
      if (node instanceof AstExprVarargs) found.push(node);
      return !(node instanceof AstExprFunction);
    },
  });
  return found;
}

export function reportStartupVarargs(
  keyword: DefineKeyword | "store",
  values: readonly AstExpr[],
  ctx: LowerContext,
): void {
  const { code, remedy } = keyword === "store" ? STORE_REPORT : DEFINE_REPORT;
  for (const { location } of values.flatMap(varargsIn)) {
    const { from, to } = rangeOf(location, ctx);
    ctx.diagnostics?.push({
      message: `${keyword === "override" ? "An" : "A"} \`${keyword}\` is set when the story starts, outside any function, where \`...\` has no values: ${remedy}`,
      code,
      severity: ErrorType.Error,
      source: makeSource(from, to, ctx),
    });
  }
}
