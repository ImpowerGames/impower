import { nodeNameSet } from "../../syntax/ruleNames";
import { Conditional } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Conditional/Conditional";
import { ConditionalSingleBranch } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Conditional/ConditionalSingleBranch";
import { Divert } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Divert/Divert";
import { Gather } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Gather/Gather";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { UnaryExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/UnaryExpression";
import { NumberExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NumberExpression";
import { NativeOperator } from "../../../program/stdlib/nativeFunctions";
import type { CompiledBlock } from "../types";
import { findChildByName } from "../../syntax/cstTraversal";
import { holdsTextAfterKeyword } from "../../syntax/luauTreeHelpers";
import { AstStatWhile } from "../../typecheck/luau/Ast";
import type { LowerContext } from "../context";
import { lowerPlacedExpression } from "../expression/lowerExpression";
import { lowerStatements } from "../lower";
import { syntheticId } from "../luau/functionBindings";
import { testHasSyntaxError } from "../luau/luauAst";
import { wrapInScope, wrapInWeave } from "../weave/blockWrappers";
import { openBody, recordLoop } from "../memo/statementShape";
import { readLoopBody, statementNodeAt, unreadStatement, type StatementSite } from "./lowerLuauStatement";

const WHILE_BODY_SKIP: ReadonlySet<string> = nodeNameSet([
  "LuauWhileCondition",
  "LuauWhileKeyword",
  "LuauDoKeyword",
  "LuauComment",
]);

const WHILE_NODES = nodeNameSet(["LuauWhileLoop", "LuauSparkdownWhileLoop", "LuauSparkdownExplicitLoop"]);

export function lowerLuauWhileLoop(
  stat: AstStatWhile,
  site: StatementSite,
  ctx: LowerContext,
): CompiledBlock {
  const node = statementNodeAt(stat, site, WHILE_NODES, ctx);
  if (!node) return unreadStatement(stat, site, "while", ctx);
  const doBlock = readLoopBody(stat, node, site, "while", ctx);
  const bodyContent = doBlock
    ? findChildByName(doBlock, `${doBlock.name}_content`)
    : null;
  if (!doBlock) return {};
  const condExpr = lowerPlacedExpression(stat.condition, site.source, ctx);
  if (
    !condExpr ||
    testHasSyntaxError(site.source, stat.condition.location, stat.doLocation.begin)
  ) {
    return {};
  }

  const id = syntheticId(node.from, ctx);
  const loopLabel = `__while_${id}_loop`;
  const breakLabel = `__while_${id}_break`;

  const outerScopeDepth = ctx.scopeDepth ?? 0;
  ctx.loopStack?.push({
    continueLabel: loopLabel,
    breakLabel,
    scopeDepth: outerScopeDepth,
  });
  const body = openBody(
    ctx,
    node.from,
    bodyContent?.from ?? doBlock.from,
    bodyContent?.to ?? doBlock.to,
  );
  ctx.scopeDepth = outerScopeDepth + 1;
  const bodyStatements = lowerStatements(
    bodyContent,
    ctx,
    WHILE_BODY_SKIP,
    body,
  );
  ctx.scopeDepth = outerScopeDepth;
  ctx.loopStack?.pop();

  const tailDivert = new Divert([new Identifier(loopLabel)]);
  const branch = new ConditionalSingleBranch([
    ...wrapInScope(bodyStatements),
    tailDivert,
  ]);
  branch.ownExpression = new UnaryExpression(
    holdsTextAfterKeyword(doBlock) ? new NumberExpression(false, "bool") : condExpr,
    NativeOperator.LuauTruthy,
  );
  branch.isElse = false;
  branch.isInline = ctx.inInlineOption === true;
  const conditional = new Conditional(null as never, [branch]);

  const gather = new Gather(new Identifier(loopLabel), 1);
  gather.AddContent(conditional);

  const breakGather = new Gather(new Identifier(breakLabel), 1);

  if (body) {
    recordLoop(gather, {
      kind: "while",
      body,
      objects: [gather, breakGather],
      test: branch,
      init: [],
    }, [gather, breakGather, tailDivert]);
  }

  return wrapInWeave([gather, breakGather]);
}
