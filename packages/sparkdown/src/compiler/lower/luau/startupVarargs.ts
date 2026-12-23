import { AstExprFunction, AstExprVarargs, visitAst, type AstExpr } from "../../typecheck/luau/Ast";
import { ErrorType } from "../../types/Error";
import type { LowerContext } from "../context";
import { makeSource } from "../weave/debugMetadata";
import { rangeOf } from "./luauAst";

const remedies = {
  store: "give each name its own value, or call a function that returns them",
  define: "give the property its own value",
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
  keyword: keyof typeof remedies,
  values: readonly AstExpr[],
  ctx: LowerContext,
  code?: string,
): void {
  for (const { location } of values.flatMap(varargsIn)) {
    const { from, to } = rangeOf(location, ctx);
    ctx.diagnostics?.push({
      message: `A \`${keyword}\` is set when the story starts, outside any function, where \`...\` has no values: ${remedies[keyword]}`,
      ...(code ? { code } : {}),
      severity: ErrorType.Error,
      source: makeSource(from, to, ctx),
    });
  }
}
