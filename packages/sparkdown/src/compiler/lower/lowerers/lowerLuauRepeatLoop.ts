import { isExplicitRuleName } from "../../syntax/ruleNames";
import { nodeNameSet } from "../../syntax/ruleNames";
import { type SyntaxNode } from "@lezer/common";
import { Conditional } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Conditional/Conditional";
import { ConditionalSingleBranch } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Conditional/ConditionalSingleBranch";
import { Divert } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Divert/Divert";
import { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { Gather } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Gather/Gather";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { NumberExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NumberExpression";
import { UnaryExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/UnaryExpression";
import type { CompiledBlock } from "../types";
import { findChildByName, nodeAfter, untilKeywordOf } from "../../syntax/cstTraversal";
import { holdsTextAfterKeyword } from "../../syntax/luauTreeHelpers";
import { AstStatRepeat } from "../../typecheck/luau/Ast";
import type { LowerContext } from "../context";
import { lowerPlacedExpression } from "../expression/lowerExpression";
import { lowerStatements } from "../lower";
import { nextPassScope, wrapInScope, wrapInWeave } from "../weave/blockWrappers";
import { syntheticId } from "../luau/functionBindings";
import { nextTokenOnLine, offsetAt, testHasSyntaxError } from "../luau/luauAst";
import {
  extendStatement,
  recordLoop,
  openBody,
} from "../memo/statementShape";
import { statementNodeAt, unreadStatement, type StatementSite } from "./lowerLuauStatement";

const REPEAT_BODY_SKIP: ReadonlySet<string> = nodeNameSet([
  "LuauRepeatKeyword",
  "LuauComment",
]);

const REPEAT_NODES = nodeNameSet(["LuauRepeatLoop", "LuauSparkdownRepeatLoop", "LuauSparkdownExplicitRepeatLoop"]);

const BEGINS_NO_STATEMENT_OR_VALUE: ReadonlySet<string> = new Set([
  "=",
  "~",
  "!",
  "+",
  "-",
  "*",
  "/",
  "\\",
  "%",
  "^",
  ",",
  ":",
  ")",
  "]",
  "}",
]);

export function lowerLuauRepeatLoop(
  stat: AstStatRepeat,
  site: StatementSite,
  ctx: LowerContext,
): CompiledBlock {
  const node = statementNodeAt(stat, site, REPEAT_NODES, ctx);
  if (!node) return unreadStatement(stat, site, "repeat", ctx);
  const bodyContent =
    findChildByName(node, `${node.name}_content`) ?? node;
  const untilKeyword = untilKeywordOf(node);
  if (!untilKeyword) return {};
  const condition = findNextUntilSibling(node);
  const condExpr = lowerPlacedExpression(stat.condition, site.source, ctx);
  const test = stat.condition.location;
  const following = nextTokenOnLine(test.end, ctx);
  if (
    !condExpr ||
    testHasSyntaxError(
      site.source,
      test,
      following && BEGINS_NO_STATEMENT_OR_VALUE.has(following.text)
        ? following.at
        : undefined,
    )
  ) {
    return {};
  }

  const id = syntheticId(node.from, ctx);
  const loopLabel = `__repeat_${id}_loop`;
  const continueLabel = `__repeat_${id}_continue`;
  const breakLabel = `__repeat_${id}_break`;

  ctx.scopeDepth = (ctx.scopeDepth ?? 0) + 1;
  ctx.loopStack?.push({
    continueLabel,
    breakLabel,
    scopeDepth: ctx.scopeDepth,
  });
  const body = openBody(
    ctx,
    node.from,
    bodyContent === node ? node.from : bodyContent.from,
    untilKeyword.from,
  );
  extendStatement(ctx, condition?.to ?? untilKeyword.to);
  if (following) extendStatement(ctx, offsetAt(following.at, ctx) + 1);
  const bodyStatements = lowerStatements(
    bodyContent,
    ctx,
    REPEAT_BODY_SKIP,
    body,
  );
  ctx.loopStack?.pop();
  ctx.scopeDepth--;

  const notCond = new UnaryExpression(holdsTextAfterKeyword(node) ? new NumberExpression(true, "bool") : (condExpr as Expression), "not");

  const loopGather = new Gather(new Identifier(loopLabel), 1);
  for (const stmt of bodyStatements) loopGather.AddContent(stmt);
  const toContinue = new Divert([new Identifier(continueLabel)]);
  loopGather.AddContent(toContinue);

  const continueGather = new Gather(new Identifier(continueLabel), 1);
  const toLoop = new Divert([new Identifier(loopLabel)]);
  const loopBackBranch = new ConditionalSingleBranch([...nextPassScope(), toLoop]);
  loopBackBranch.ownExpression = notCond;
  loopBackBranch.isElse = false;
  loopBackBranch.isInline = ctx.inInlineOption === true;
  continueGather.AddContent(
    new Conditional(null as never, [loopBackBranch]),
  );

  const breakGather = new Gather(new Identifier(breakLabel), 1);

  const scoped = wrapInScope([loopGather, continueGather, breakGather]);
  if (body) {
    recordLoop(scoped[0]!, {
      kind: "repeat",
      body,
      objects: scoped,
      test: loopBackBranch,
      init: [],
    }, [loopGather, continueGather, breakGather, toContinue, toLoop]);
  }
  return wrapInWeave(scoped);
}

export function findNextUntilSibling(repeatNode: SyntaxNode): SyntaxNode | null {
  if (!untilKeywordOf(repeatNode)) return null;
  const next = nodeAfter(repeatNode);
  return next && isExplicitRuleName(next.name, "LuauUntilCondition") ? next : null;
}
