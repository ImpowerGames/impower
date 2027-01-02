import type { SyntaxNode } from "@lezer/common";
import {
  AstExprCall,
  AstExprError,
  AstExprFunction,
  AstExprGlobal,
  AstExprLocal,
  AstExprVarargs,
  AstStatAssign,
  AstStatCompoundAssign,
  AstStatFunction,
  AstStatLocal,
  AstStatTypeFunction,
  AstType,
  AstTypePack,
  visitAst,
  type AstExpr,
  type AstNode,
} from "../../typecheck/luau/Ast";
import type { Location } from "../../typecheck/luau/Location";
import { isCheckedLuauAt } from "../../typecheck/bridge/LuauUnitNodes";
import type { LowerContext } from "../context";
import { isReportedAt, makeSource } from "../weave/debugMetadata";
import { functionBindings, resolveFunctionBinding } from "./functionBindings";
import { offsetAt, rangeOf } from "./luauAst";
import { reportUpstream, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { SYNTAX_ERROR_CODE } from "../../types/diagnosticTypes";

export function publishesConst(ctx: LowerContext): boolean {
  return !ctx.functionScopeStack?.length && !ctx.localConsts;
}

function reportLuauConstError(
  reported: Reported,
  location: Location,
  node: SyntaxNode,
  ctx: LowerContext,
): void {
  const range = rangeOf(location, ctx);
  if (isCheckedLuauAt(node, range.from, (from, to) => ctx.read(from, to))) return;
  const source = makeSource(range.from, range.to, ctx);
  if (isReportedAt(reported, source, ctx)) return;
  ctx.diagnostics?.push({ report: reported, source });
}

export const missingConstInitializer = (): Reported => reportUpstream(SYNTAX_ERROR_CODE, "error", "Missing initializer in const declaration");

export function reassignedConstName(target: AstExpr): AstExprLocal | undefined {
  if (
    target instanceof AstExprError &&
    target.expressions.length === 1 &&
    target.expressions[0] instanceof AstExprLocal &&
    target.expressions[0].local.isConst
  ) {
    return target.expressions[0];
  }
  return undefined;
}

export function reportReassignedConst(
  target: AstExpr,
  node: SyntaxNode,
  ctx: LowerContext,
): void {
  if (publishesConst(ctx)) return;
  const local = reassignedConstName(target);
  const name = local
    ? local.local.name
    : target instanceof AstExprGlobal &&
        resolveFunctionBinding(target.name, offsetAt(target.location.begin, ctx), ctx)?.isConst
      ? target.name
      : undefined;
  if (name === undefined) return;
  reportLuauConstError(
    reportUpstream(SYNTAX_ERROR_CODE, "error", `Variable '${name}' is constant and may not be reassigned`),
    (local ?? target).location,
    node,
    ctx,
  );
}

export function reportMissingConstInitializer(
  stat: AstStatLocal,
  node: SyntaxNode,
  ctx: LowerContext,
): void {
  if (!stat.isConst || publishesConst(ctx)) return;
  const last = stat.values[stat.values.length - 1];
  const spreads = last instanceof AstExprCall || last instanceof AstExprVarargs;
  if (spreads || stat.values.length >= stat.vars.length) return;
  reportLuauConstError(missingConstInitializer(), stat.location, node, ctx);
}

export function reportErasedConstErrors(
  root: AstNode,
  node: SyntaxNode,
  ctx: LowerContext,
): void {
  const check = (fn: AstExprFunction, isolated = false): void => {
    const outer = ctx.functionBindingsStack;
    if (isolated && outer) ctx.functionBindingsStack = [];
    ctx.functionBindingsStack?.push(
      functionBindings([...(fn.self ? [fn.self] : []), ...fn.args], fn.body, ctx),
    );
    visitAst(fn, {
      visit: (n) => {
        if (n === fn) return true;
        if (n instanceof AstExprFunction) {
          check(n);
          return false;
        }
        if (n instanceof AstStatTypeFunction) {
          check(n.body, true);
          return false;
        }
        if (n instanceof AstStatAssign) for (const v of n.vars) reportReassignedConst(v, node, ctx);
        else if (n instanceof AstStatCompoundAssign) reportReassignedConst(n.variable, node, ctx);
        else if (n instanceof AstStatFunction) reportReassignedConst(n.name, node, ctx);
        else if (n instanceof AstStatLocal) reportMissingConstInitializer(n, node, ctx);
        return true;
      },
    });
    ctx.functionBindingsStack?.pop();
    if (isolated && outer) ctx.functionBindingsStack = outer;
  };
  const inType = (type: AstNode): void => {
    visitAst(type, {
      visit: (n) => {
        if (n instanceof AstExprFunction) {
          check(n);
          return false;
        }
        return true;
      },
    });
  };
  visitAst(root, {
    visit: (n) => {
      if (n instanceof AstStatTypeFunction) {
        check(n.body, true);
        return false;
      }
      if (n !== root && n instanceof AstExprFunction) return false;
      if (n instanceof AstType || n instanceof AstTypePack) {
        inType(n);
        return false;
      }
      return true;
    },
  });
}
