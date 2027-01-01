import { nodeNameSet } from "../../syntax/ruleNames";
import { BinaryExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/BinaryExpression";
import { CallValueExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/CallValueExpression";
import { Conditional } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Conditional/Conditional";
import { ConditionalSingleBranch } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Conditional/ConditionalSingleBranch";
import { Divert } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Divert/Divert";
import { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { FunctionCall } from "../../../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import { Gather } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Gather/Gather";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { MultiVariableAssignment } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/MultiVariableAssignment";
import { NullExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NullExpression";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { VariableAssignment } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import { VariableReference } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableReference";
import type { CompiledBlock } from "../types";
import { findChildByName } from "../../syntax/cstTraversal";
import { AstStatForIn } from "../../typecheck/luau/Ast";
import type { LowerContext } from "../context";
import { lowerPlacedExpression } from "../expression/lowerExpression";
import { declaredIdentifier } from "../expression/pathNames";
import { lowerStatements } from "../lower";
import { wrapInScope, wrapInWeave } from "../weave/blockWrappers";
import { syntheticId } from "../luau/functionBindings";
import { openBody, recordLoop } from "../memo/statementShape";
import { readLoopBody, statementNodeAt, unreadStatement, type StatementSite } from "./lowerLuauStatement";

const FOR_IN_BODY_SKIP: ReadonlySet<string> = nodeNameSet([
  "LuauForCondition",
  "LuauForKeyword",
  "LuauDoKeyword",
  "LuauComment",
]);

const FOR_NODES = nodeNameSet(["LuauForLoop", "LuauSparkdownForLoop", "LuauSparkdownExplicitLoop"]);

function lowerIterExpressions(
  stat: AstStatForIn,
  site: StatementSite,
  ctx: LowerContext,
): Expression[] | null {
  const iterExprs: Expression[] = [];
  for (const value of stat.values) {
    const expr = lowerPlacedExpression(value, site.source, ctx);
    if (!expr) return null;
    iterExprs.push(expr);
  }
  return iterExprs.length > 0 ? iterExprs : null;
}

function buildGenericForInit(
  iterName: string,
  stateName: string,
  ctrlName: string,
  iterExprs: Expression[],
): [MultiVariableAssignment, MultiVariableAssignment] {
  const names = () => [
    new Identifier(iterName),
    new Identifier(stateName),
    new Identifier(ctrlName),
  ];
  const initTuple = new MultiVariableAssignment(names(), iterExprs, true);
  const adjustTuple = new MultiVariableAssignment(
    names(),
    [
      new FunctionCall(new Identifier("__adjust_iter"), [
        new VariableReference([new Identifier(iterName)]),
        new VariableReference([new Identifier(stateName)]),
        new VariableReference([new Identifier(ctrlName)]),
      ]),
    ],
    false,
  );
  return [initTuple, adjustTuple];
}

export function lowerLuauGenericForLoop(
  stat: AstStatForIn,
  site: StatementSite,
  ctx: LowerContext,
): CompiledBlock {
  const node = statementNodeAt(stat, site, FOR_NODES, ctx);
  if (!node) return unreadStatement(stat, site, "for", ctx);
  const doBlock = readLoopBody(stat, node, site, "for", ctx);
  if (!doBlock || stat.vars.length === 0) return {};
  const bodyContent = findChildByName(doBlock, `${doBlock.name}_content`);
  const iterExprs = lowerIterExpressions(stat, site, ctx);
  if (!iterExprs) return {};

  const id = syntheticId(node.from, ctx);
  const iterName = `__forIn_${id}_iter`;
  const stateName = `__forIn_${id}_state`;
  const ctrlName = `__forIn_${id}_ctrl`;
  const loopLabel = `__forIn_${id}_loop`;
  const breakLabel = `__forIn_${id}_break`;
  const variables = stat.vars.map((v) => declaredIdentifier(v, ctx));

  const [initTuple, adjustTuple] = buildGenericForInit(
    iterName,
    stateName,
    ctrlName,
    iterExprs,
  );

  const outerScopeDepth = ctx.scopeDepth ?? 0;
  ctx.loopStack?.push({
    continueLabel: loopLabel,
    breakLabel,
    scopeDepth: outerScopeDepth + 1,
  });
  ctx.scopeDepth = outerScopeDepth + 2;
  const body = openBody(
    ctx,
    node.from,
    bodyContent?.from ?? doBlock.from,
    bodyContent?.to ?? doBlock.to,
  );
  const bodyStatements = lowerStatements(bodyContent, ctx, FOR_IN_BODY_SKIP, body);
  ctx.loopStack?.pop();
  ctx.scopeDepth = outerScopeDepth;

  const iterCall = new CallValueExpression(
    new VariableReference([new Identifier(iterName)]),
    [
      new VariableReference([new Identifier(stateName)]),
      new VariableReference([new Identifier(ctrlName)]),
    ],
  );
  const callAndUnpack = new MultiVariableAssignment(
    variables,
    [iterCall],
    true,
  );

  const toBreak = new Divert([new Identifier(breakLabel)]);
  const breakBranch = new ConditionalSingleBranch([toBreak]);
  breakBranch.ownExpression = new BinaryExpression(
    new VariableReference([variables[0]!]),
    new NullExpression(),
    "==",
  );
  breakBranch.isElse = false;
  breakBranch.isInline = ctx.inInlineOption === true;

  const ctrlUpdate = new VariableAssignment({
    variableIdentifier: new Identifier(ctrlName),
    assignedExpression: new VariableReference([variables[0]!]),
  });
  const tailDivert = new Divert([new Identifier(loopLabel)]);

  const loopGather = new Gather(new Identifier(loopLabel), 1);
  const loopGatherContents: ParsedObject[] = [
    callAndUnpack,
    new Conditional(null as never, [breakBranch]),
    ctrlUpdate,
    ...wrapInScope(bodyStatements),
    tailDivert,
  ];
  for (const c of loopGatherContents) loopGather.AddContent(c);
  const breakGather = new Gather(new Identifier(breakLabel), 1);

  const scoped = wrapInScope([initTuple, adjustTuple, loopGather, breakGather]);
  if (body) {
    recordLoop(
      scoped[0]!,
      {
        kind: "forIn",
        body,
        objects: scoped,
        test: breakBranch,
        init: [initTuple, adjustTuple],
        call: callAndUnpack,
        update: ctrlUpdate,
      },
      [loopGather, breakGather, toBreak, tailDivert],
    );
  }
  return wrapInWeave(scoped);
}
