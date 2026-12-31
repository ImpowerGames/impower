import { nodeNameSet } from "../../syntax/ruleNames";
import { BinaryExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/BinaryExpression";
import { Conditional } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Conditional/Conditional";
import { ConditionalSingleBranch } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Conditional/ConditionalSingleBranch";
import { Divert } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Divert/Divert";
import { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { FunctionCall } from "../../../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import { Gather } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Gather/Gather";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { NumberExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NumberExpression";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { UnaryExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/UnaryExpression";
import { MultiVariableAssignment } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/MultiVariableAssignment";
import { VariableAssignment } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import { VariableReference } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableReference";
import type { CompiledBlock } from "../types";
import { findChildByName } from "../../syntax/cstTraversal";
import { AstStatFor } from "../../typecheck/luau/Ast";
import type { LowerContext } from "../context";
import { lowerPlacedExpression } from "../expression/lowerExpression";
import { declaredIdentifier } from "../expression/pathNames";
import { lowerStatements } from "../lower";
import { wrapInScope, wrapInWeave } from "../weave/blockWrappers";
import { readLoopBody, statementNodeAt, unreadStatement, type StatementSite } from "./lowerLuauStatement";
import { syntheticId } from "../luau/functionBindings";
import { openBody, recordLoop } from "../memo/statementShape";

const FOR_BODY_SKIP: ReadonlySet<string> = nodeNameSet([
  "LuauForCondition",
  "LuauForKeyword",
  "LuauDoKeyword",
  "LuauComment",
]);

const FOR_NODES = nodeNameSet(["LuauForLoop", "LuauSparkdownForLoop", "LuauSparkdownExplicitLoop"]);

function isWrittenNumber(expr: Expression): boolean {
  return expr instanceof NumberExpression && !expr.isBool() && !expr.library;
}

function buildBoundsCheck(names: readonly string[]): MultiVariableAssignment {
  return new MultiVariableAssignment(
    names.map((name) => new Identifier(name)),
    [
      new FunctionCall(
        new Identifier("__adjust_for"),
        names.map((name) => new VariableReference([new Identifier(name)])),
      ),
    ],
    false,
  );
}

function lowerForBounds(
  stat: AstStatFor,
  site: StatementSite,
  ctx: LowerContext,
): { start: Expression; stop: Expression; step: Expression } | null {
  const start = lowerPlacedExpression(stat.from, site.source, ctx);
  if (!start) return null;
  const stop = lowerPlacedExpression(stat.to, site.source, ctx);
  if (!stop) return null;
  const step = stat.step && lowerPlacedExpression(stat.step, site.source, ctx);
  return { start, stop, step: step || new NumberExpression(1, "int") };
}

function makeTempInit(name: string, assignedExpression: Expression): VariableAssignment {
  return new VariableAssignment({
    variableIdentifier: new Identifier(name),
    assignedExpression,
    isTemporaryNewDeclaration: true,
  });
}

export function lowerLuauForLoop(
  stat: AstStatFor,
  site: StatementSite,
  ctx: LowerContext,
): CompiledBlock {
  const node = statementNodeAt(stat, site, FOR_NODES, ctx);
  if (!node) return unreadStatement(stat, site, "for", ctx);
  const doBlock = readLoopBody(stat, node, site, "for", ctx);
  if (!doBlock) return {};
  const bodyContent = findChildByName(doBlock, `${doBlock.name}_content`);
  const bounds = lowerForBounds(stat, site, ctx);
  if (!bounds) return {};

  const id = syntheticId(node.from, ctx);
  const idxName = `__forIdx_${id}`;
  const stopName = `__forStop_${id}`;
  const stepName = `__forStep_${id}`;
  const loopLabel = `__for_${id}_loop`;
  const stepLabel = `__for_${id}_step`;
  const breakLabel = `__for_${id}_break`;

  const outerScopeDepth = ctx.scopeDepth ?? 0;
  ctx.loopStack?.push({
    continueLabel: stepLabel,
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
  const bodyStatements = lowerStatements(bodyContent, ctx, FOR_BODY_SKIP, body);
  ctx.loopStack?.pop();
  ctx.scopeDepth = outerScopeDepth;

  const copyLoopVar = new VariableAssignment({
    variableIdentifier: declaredIdentifier(stat.variable, ctx),
    assignedExpression: new VariableReference([new Identifier(idxName)]),
    isTemporaryNewDeclaration: true,
  });

  const toStep = new Divert([new Identifier(stepLabel)]);
  const branch = new ConditionalSingleBranch([
    copyLoopVar,
    ...wrapInScope(bodyStatements),
    toStep,
  ]);
  branch.ownExpression = buildLoopCondition(idxName, stopName, stepName);
  branch.isElse = false;
  branch.isInline = ctx.inInlineOption === true;

  const loopGather = new Gather(new Identifier(loopLabel), 1);
  loopGather.AddContent(new Conditional(null as never, [branch]));
  const toBreak = new Divert([new Identifier(breakLabel)]);
  loopGather.AddContent(toBreak);

  const stepAssign = new VariableAssignment({
    variableIdentifier: new Identifier(idxName),
    assignedExpression: buildAdd(idxName, stepName),
  });
  const stepGather = new Gather(new Identifier(stepLabel), 1);
  stepGather.AddContent(stepAssign);
  const toLoop = new Divert([new Identifier(loopLabel)]);
  stepGather.AddContent(toLoop);

  const breakGather = new Gather(new Identifier(breakLabel), 1);
  const initIdx = makeTempInit(idxName, bounds.start);
  const initStop = makeTempInit(stopName, bounds.stop);
  const initStep = makeTempInit(stepName, bounds.step);
  const init: ParsedObject[] = [initIdx, initStop, initStep];
  if (![bounds.start, bounds.stop, bounds.step].every(isWrittenNumber)) {
    init.push(buildBoundsCheck([idxName, stopName, stepName]));
  }

  const scoped = wrapInScope([
    ...init,
    loopGather,
    stepGather,
    breakGather,
  ]);
  if (body) {
    recordLoop(
      scoped[0]!,
      {
        kind: "for",
        body,
        objects: scoped,
        test: branch,
        init,
        copy: copyLoopVar,
        step: stepAssign,
      },
      [loopGather, stepGather, breakGather, toStep, toBreak, toLoop],
    );
  }
  return wrapInWeave(scoped);
}

function buildAdd(loopVar: string, stepName: string): Expression {
  return new BinaryExpression(
    new VariableReference([new Identifier(loopVar)]),
    new VariableReference([new Identifier(stepName)]),
    "+",
  );
}

function buildLoopCondition(
  loopVar: string,
  stopName: string,
  stepName: string,
): Expression {
  const stepPositive = new BinaryExpression(
    new VariableReference([new Identifier(stepName)]),
    new NumberExpression(0, "int"),
    ">",
  );
  const stepNotPositive = new UnaryExpression(
    new BinaryExpression(
      new VariableReference([new Identifier(stepName)]),
      new NumberExpression(0, "int"),
      ">",
    ),
    "not",
  );
  const iLeStop = new BinaryExpression(
    new VariableReference([new Identifier(loopVar)]),
    new VariableReference([new Identifier(stopName)]),
    "<=",
  );
  const iGeStop = new BinaryExpression(
    new VariableReference([new Identifier(loopVar)]),
    new VariableReference([new Identifier(stopName)]),
    ">=",
  );
  const positiveCase = new BinaryExpression(stepPositive, iLeStop, "and");
  const backwardCase = new BinaryExpression(stepNotPositive, iGeStop, "and");
  return new BinaryExpression(positiveCase, backwardCase, "or");
}
