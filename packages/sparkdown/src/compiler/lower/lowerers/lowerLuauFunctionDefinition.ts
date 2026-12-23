import { nodeNameSet } from "../../syntax/ruleNames";
import { hasLuauExtension } from "../../syntax/parser";
import { type SyntaxNode } from "@lezer/common";
import { Argument } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Argument";
import { Function } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Flow/Function";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { Knot } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Knot";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { VariableAssignment } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import { StorePropertyAssignment } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/StorePropertyAssignment";
import { StringExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/StringExpression";
import { Text } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import { Weave } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Weave";
import { BinaryExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/BinaryExpression";
import { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { TernaryExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/TernaryExpression";
import { VariableReference } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableReference";
import { NullExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NullExpression";
import {
  AstExprFunction,
  AstExprGlobal,
  AstExprIndexName,
  AstExprLocal,
  AstStatFunction,
  AstStatLocalFunction,
} from "../../typecheck/luau/Ast";
import { ERROR_NAME } from "../../typecheck/bridge/readLuauAst";
import type { CompiledBlock } from "../types";
import type { LowerContext } from "../context";
import { recordCaptureRead, recordRebind } from "../expression/bindings";
import { astIdentifier, pathNames } from "../expression/lowerExpression";
import {
  bodyReferencesNameAsCall,
  buildClosureExpression,
  buildFunction,
  freeVariables,
  functionArguments,
  lowerFunctionBody,
  parameterNames,
  rootCaptureSlots,
  type RootRead,
} from "../expression/lowerFunction";
import { lowerStoreBase } from "../luau/propertyTargetAssignment";
import { wrapInWeave } from "../weave/blockWrappers";
import { reportReassignedConst } from "../luau/publishesConst";
import { rootDeclarationSlot, syntheticId } from "../luau/functionBindings";
import { offsetAt } from "../luau/luauAst";
import { statementNodeAt, type StatementSite } from "./lowerLuauStatement";

const FUNCTION_NODES = nodeNameSet(["LuauFunctionDefinition"]);

export function lowerLuauFunctionDefinition(
  stat: AstStatFunction | AstStatLocalFunction,
  site: StatementSite,
  ctx: LowerContext,
): CompiledBlock {
  const node = statementNodeAt(stat, site, FUNCTION_NODES, ctx);
  if (!node) return {};
  const func = stat.func;
  if (stat instanceof AstStatFunction && stat.name instanceof AstExprIndexName) {
    return lowerPropertyTargetFunctionDefinition(stat.name, func, node, site, ctx);
  }
  const identifier =
    stat instanceof AstStatLocalFunction
      ? astIdentifier({ name: stat.name.name, location: stat.name.location }, ctx)
      : stat.name instanceof AstExprGlobal || stat.name instanceof AstExprLocal
        ? astIdentifier(pathNames(stat.name)![0]!, ctx)
        : null;
  if (stat instanceof AstStatFunction) reportReassignedConst(stat.name, site.node, ctx);
  if (!identifier) return {};

  const stack = ctx.functionScopeStack;
  const enclosingScope =
    stack && stack.length > 0 ? stack[stack.length - 1] : null;

  if (enclosingScope) {
    const isLocal = stat instanceof AstStatLocalFunction;
    return lowerNestedNamedFunction(func, node, identifier, ctx, enclosingScope, isLocal ? stat : null);
  }

  if (
    stat instanceof AstStatLocalFunction &&
    ctx.hoistedKnots &&
    (!stat.isConst || hasLuauExtension(ctx.filePath ?? ""))
  ) {
    return lowerNestedNamedFunction(func, node, identifier, ctx, ctx.hoistedKnots, stat);
  }

  if (stat instanceof AstStatLocalFunction && stat.name.name === ERROR_NAME) return {};

  const args = functionArguments(func);
  const { hoisted, body, nested, close } = lowerFunctionBody(func, node, ctx);
  const knot = new Knot(identifier, [], args, true);
  close(knot);
  knot._bodyClosed = !!node.getChild("LuauFunctionDefinition_end");
  const rootWeave = new Weave([...hoisted, ...body]);
  knot._weave = rootWeave;
  knot.AddContent(rootWeave);
  for (const child of nested) {
    knot.AddContent(child);
    const childFlow = child as Function;
    if (childFlow.identifier?.name) {
      knot._subFlowsByName.set(childFlow.identifier.name, childFlow);
    }
  }
  return { content: [knot] };
}

function lowerNestedNamedFunction(
  func: AstExprFunction,
  node: SyntaxNode,
  identifier: Identifier,
  ctx: LowerContext,
  enclosingScope: ParsedObject[],
  local: AstStatLocalFunction | null,
): CompiledBlock {
  const synthName = `__anon_fn_${syntheticId(node.from, ctx)}`;
  const rootReads: RootRead[] = [];
  const upvals = freeVariables(parameterNames(func), func.body, ctx, { node, rootReads });

  const selfName = identifier.name ?? "";
  const isSelfReferential =
    !!selfName &&
    (upvals.includes(selfName) || bodyReferencesNameAsCall(func.body, selfName));
  if (isSelfReferential && !upvals.includes(selfName)) {
    upvals.push(selfName);
  }
  recordCaptureRead(ctx, upvals);

  if (!local) recordRebind(selfName, ctx);

  const fn = buildFunction(func, node, synthName, ctx, upvals);
  fn._authoredName = selfName || null;
  enclosingScope.push(fn);

  const closureValue = buildClosureExpression(
    synthName,
    upvals,
    func.args.length,
    rootCaptureSlots(
      rootReads.filter(({ name }) => !isSelfReferential || name !== selfName),
      upvals,
      ctx,
    ),
  );

  if (!local) {
    return wrapInWeave([
      new VariableAssignment({
        variableIdentifier: identifier,
        assignedExpression: closureValue,
        isTemporaryNewDeclaration: false,
      }),
    ]);
  }

  const rootSlot = rootDeclarationSlot(selfName, offsetAt(local.name.location.begin, ctx), ctx);
  if (isSelfReferential) {
    const declareNil = new VariableAssignment({
      variableIdentifier: new Identifier(selfName),
      assignedExpression: new NullExpression(),
      isTemporaryNewDeclaration: true,
    });
    declareNil.rootSlot = rootSlot;
    const assignClosure = new VariableAssignment({
      variableIdentifier: new Identifier(selfName),
      assignedExpression: closureValue,
      isTemporaryNewDeclaration: false,
      isDeclarationInitializer: true,
    });
    return wrapInWeave([declareNil, assignClosure]);
  }
  const declareClosure = new VariableAssignment({
    variableIdentifier: identifier,
    assignedExpression: closureValue,
    isTemporaryNewDeclaration: true,
  });
  declareClosure.rootSlot = rootSlot;
  return wrapInWeave([declareClosure]);
}

function lowerPropertyTargetFunctionDefinition(
  name: AstExprIndexName,
  func: AstExprFunction,
  node: SyntaxNode,
  site: StatementSite,
  ctx: LowerContext,
): CompiledBlock {
  const isColonForm = name.op === ":";
  const baseExpr = lowerStoreBase(name.expr, site.source, ctx);
  if (!baseExpr) return {};
  const synthName = `__anon_fn_${syntheticId(node.from, ctx)}`;

  const rootReads: RootRead[] = [];
  const upvals = freeVariables(parameterNames(func), func.body, ctx, { node, rootReads }).filter(
    (n) => !(isColonForm && n === "self"),
  );
  recordCaptureRead(ctx, upvals);
  const leading = isColonForm
    ? [new Argument(new Identifier("self"), false, false)]
    : [];
  const stack = ctx.functionScopeStack;
  const enclosingScope =
    stack && stack.length > 0 ? stack[stack.length - 1] : null;
  if (!enclosingScope && !ctx.hoistedKnots) return {};
  const fn = buildFunction(func, node, synthName, ctx, upvals, leading);
  if (enclosingScope) {
    enclosingScope.push(fn);
  } else {
    ctx.hoistedKnots!.push(fn);
  }

  const userArity = (isColonForm ? 1 : 0) + func.args.length;
  const closureValue = buildClosureExpression(
    synthName,
    upvals,
    userArity,
    rootCaptureSlots(rootReads, upvals, ctx),
  );
  if (isCutShort(name, func)) {
    return name.expr instanceof AstExprGlobal
      ? defineUnlessHeld(name.expr.name, closureValue)
      : {};
  }
  const keyExpr = new StringExpression([new Text(name.index)]);
  return defineMember(baseExpr, keyExpr, closureValue);
}

function isCutShort(name: AstExprIndexName, func: AstExprFunction): boolean {
  if (name.index === ERROR_NAME) return true;
  const nameOnLaterLine = name.indexLocation.begin.line > name.opPosition.line;
  return nameOnLaterLine && !func.argLocation;
}

function defineMember(base: Expression, key: Expression, value: Expression): CompiledBlock {
  const definition = new StorePropertyAssignment(base, key, value);
  definition.definesFunction = true;
  return wrapInWeave([definition]);
}

function defineUnlessHeld(name: string, value: Expression): CompiledBlock {
  const held = () => {
    const reference = new VariableReference([new Identifier(name)]);
    reference.mayBeUndefined = true;
    return reference;
  };
  return defineMember(
    new VariableReference([new Identifier("_G")]),
    new StringExpression([new Text(name)]),
    new TernaryExpression([
      { condition: new BinaryExpression(held(), new NullExpression(), "=="), value },
      { condition: null, value: held() },
    ]),
  );
}
