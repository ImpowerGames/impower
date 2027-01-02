import { MultiReturnType } from "../../../inkjs/compiler/Parser/ParsedHierarchy/MultiReturnType";
import { ReturnType } from "../../../inkjs/compiler/Parser/ParsedHierarchy/ReturnType";
import { AstStatReturn } from "../../typecheck/luau/Ast";
import type { CompiledBlock } from "../types";
import type { LowerContext } from "../context";
import { lowerCallArguments } from "../expression/lowerExpression";
import { stampDebugMetadata } from "../weave/debugMetadata";
import { rangeOf } from "../luau/luauAst";
import { wrapInWeave } from "../weave/blockWrappers";
import type { StatementSite } from "./lowerLuauStatement";

export function lowerLuauReturnStatement(
  stat: AstStatReturn,
  site: StatementSite,
  ctx: LowerContext,
): CompiledBlock {
  const expressions = lowerCallArguments(stat.list, site.source, ctx);
  const returned = expressions.length > 1
    ? new MultiReturnType(expressions)
    : new ReturnType(expressions[0] ?? null);
  returned.refused = ctx.refusedReturnDepth !== undefined && ctx.refusedReturnDepth === ctx.functionScopeStack?.length;
  const range = rangeOf(stat.location, ctx);
  stampDebugMetadata([returned], range.from, range.to, ctx);
  return wrapInWeave([returned]);
}
