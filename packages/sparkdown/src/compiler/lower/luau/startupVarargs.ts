import { AstExprFunction, AstExprVarargs, visitAst, type AstExpr } from "../../typecheck/luau/Ast";
import type { DefineKeyword } from "../../types/definitionTypes";
import type { LowerContext } from "../context";
import { makeSource } from "../weave/debugMetadata";
import { rangeOf } from "./luauAst";
import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import diagnostics from "./startupVarargs.diagnostics.ts";

const startupVarargs = (keyword: DefineKeyword | "store"): Reported => {
  if (keyword === "store") return report(diagnostics["store-varargs"]);
  if (keyword === "override") return report(diagnostics["override-varargs"]);
  return report(diagnostics["define-varargs"], { keyword });
};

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
  for (const { location } of values.flatMap(varargsIn)) {
    const { from, to } = rangeOf(location, ctx);
    ctx.diagnostics?.push({ report: startupVarargs(keyword), source: makeSource(from, to, ctx) });
  }
}
