import { getDescendents } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendents";
import { type SyntaxNode } from "@lezer/common";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { findChildByName } from "../../syntax/cstTraversal";
import { containerValueNodes } from "../../syntax/luauTreeHelpers";
import { isAlternatorExpr } from "../../typecheck/bridge/readLuauAst";
import {
  AstExpr,
  AstExprGroup,
  AstExprIfElse,
  AstExprInterpString,
  AstExprSparkdownDivertTarget,
  AstExprSparkdownInterpString,
  AstExprSparkdownStoryText,
  AstExprTypeAssertion,
} from "../../typecheck/luau/Ast";
import type { LowerContext } from "../context";
import { FUNCTION_CALL_SHORTHAND_NODES } from "../expression/lowerExpression";
import { readValueAst } from "../luau/luauAst";
import { statementSource } from "../weave/debugMetadata";
import { divertBeforeText } from "../weave/diverts";
import diagnostics from "./choiceTargets.diagnostics.ts";
import { INLINE_GLUED_ALTERNATORS } from "./displaySegments";

function shownTargets(expr: AstExpr): AstExprSparkdownDivertTarget[] {
  if (expr instanceof AstExprSparkdownDivertTarget) return [expr];
  if (expr instanceof AstExprGroup || expr instanceof AstExprTypeAssertion) return shownTargets(expr.expr);
  if (expr instanceof AstExprIfElse) return [expr.trueExpr, expr.falseExpr].flatMap(shownTargets);
  if (
    expr instanceof AstExprInterpString ||
    expr instanceof AstExprSparkdownInterpString ||
    expr instanceof AstExprSparkdownStoryText
  ) {
    return expr.expressions.flatMap(shownTargets);
  }
  const targets: AstExprSparkdownDivertTarget[] = [];
  if (!isAlternatorExpr(expr)) return targets;
  for (const { parts } of expr.arms) {
    for (const part of parts) if (part.kind === "value") targets.push(...shownTargets(part.expr));
  }
  return targets;
}

function reportInChoiceText(target: string, range: { from: number; to: number }, ctx: LowerContext): void {
  ctx.diagnostics?.push({
    report: report(diagnostics["divert-in-choice-text"], { target }),
    source: statementSource(range, ctx),
  });
}

export function refusesGluedOptionDivert(choice: SyntaxNode, divert: SyntaxNode, ctx: LowerContext): boolean {
  const set = getDescendents(INLINE_GLUED_ALTERNATORS, choice).at(-1);
  if (!set || findChildByName(set, `${set.name}_end`)) return false;
  const inOption = divertBeforeText(divert);
  if (!inOption) return false;
  reportInChoiceText(ctx.read(inOption.target.from, inOption.target.to).trim(), inOption, ctx);
  return true;
}

export function refusingShownTargets<T>(interpolations: readonly SyntaxNode[], ctx: LowerContext, lower: () => T): T {
  const refused = new Set<number>();
  for (const interpolation of interpolations) {
    if (FUNCTION_CALL_SHORTHAND_NODES.has(interpolation.name)) continue;
    const expr = readValueAst(containerValueNodes(interpolation), ctx);
    for (const { path, source } of expr ? shownTargets(expr) : []) {
      refused.add(source.from);
      reportInChoiceText(path, source, ctx);
    }
  }
  const around = ctx.refusedTargets;
  ctx.refusedTargets = refused;
  const lowered = lower();
  ctx.refusedTargets = around;
  return lowered;
}
