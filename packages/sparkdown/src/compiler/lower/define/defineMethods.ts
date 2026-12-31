import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { Argument } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Argument";
import { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { Function } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Flow/Function";
import { recordFunctionReads } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Flow/FunctionReads";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import type { CapturePlace } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/capturedNames";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { defineMemberContent, isDefineMethodCall } from "../../syntax/defineSyntax";
import { findOwnDeclarationName } from "../../syntax/luauTreeHelpers";
import { nodeNameSet } from "../../syntax/ruleNames";
import type { LowerContext, SiblingSubFlowInfo } from "../context";
import { recordCaptureRead } from "../expression/bindings";
import { functionBodyReads } from "../expression/functionBodyReads";
import {
  addCapturePlaces,
  buildClosureExpression,
  declaredLocalsFrame,
  freeVariables,
  readBodyAst,
  reportBodySyntaxErrors,
  type CapturePlaces,
} from "../expression/lowerFunction";
import { lowerStatements } from "../lower";
import { bindingLastOfEachName, functionBindings, lowerArguments, syntheticId } from "../luau/functionBindings";
import { getFunctionBodyContent, methodSyntaxErrors, readBlockAst } from "../luau/luauAst";
import { reportErasedConstErrors } from "../luau/publishesConst";
import { closeFunctionBody, openFunctionBody } from "../memo/statementShape";
import { stampDebugMetadata } from "../weave/debugMetadata";

const METHOD_BODY_SKIP: ReadonlySet<string> = nodeNameSet([
  "LuauFunctionDeclarationName",
  "LuauFunctionName",
  "LuauFunctionParameters",
  "LuauFunctionReturnType",
  "LuauGenericsDeclaration",
  "LuauComment",
]);

export function defineMethodReads(defineNode: SyntaxNode, ctx: LowerContext): CapturePlaces {
  const reads: CapturePlaces = new Map();
  const content = defineMemberContent(defineNode);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    const declName =
      child.name === "LuauFunctionDefinition" ? findOwnDeclarationName(child) : null;
    const isMethod =
      (child.name === "LuauMethodDefinition" &&
        !isDefineMethodCall(child, (pos) => ctx.lineNumber(pos)) &&
        !!getDescendent("LuauFunctionName", child)) ||
      (!!declName && !!getDescendent("LuauFunctionName", declName));
    const body = isMethod ? getFunctionBodyContent(child) : null;
    if (!body) continue;
    const params = lowerArguments(child, ctx)
      .filter((a) => !a.isVararg)
      .map((a) => a.identifier?.name ?? "");
    const reading = readBodyAst(body, METHOD_BODY_SKIP, ctx);
    const places: CapturePlaces = new Map();
    const free = freeVariables(["self", ...params], reading?.unit.root ?? null, ctx, {
      node: child,
      unscoped: true,
      places,
    });
    for (const name of free) addCapturePlaces(reads, name, places.get(name) ?? []);
  }
  return reads;
}

function reportMethodSyntaxErrors(
  node: SyntaxNode,
  content: SyntaxNode,
  headerIsRead: boolean,
  ctx: LowerContext,
): void {
  let bodyStart = content.firstChild;
  while (bodyStart && METHOD_BODY_SKIP.has(bodyStart.name)) bodyStart = bodyStart.nextSibling;
  const reportFrom = headerIsRead ? node.from : bodyStart?.from;
  if (reportFrom === undefined) return;
  const errors =
    node.name === "LuauMethodDefinition"
      ? methodSyntaxErrors(node, ctx)
      : (readBlockAst([node], ctx)?.unit.errors ?? []);
  reportBodySyntaxErrors(errors, ctx, reportFrom);
}

function registerHoistedMethod(fn: Function, ctx: LowerContext): boolean {
  const stack = ctx.functionScopeStack;
  const enclosingScope = stack && stack.length > 0 ? stack[stack.length - 1] : null;
  if (enclosingScope) {
    enclosingScope.push(fn);
    return true;
  }
  if (ctx.hoistedKnots) {
    ctx.hoistedKnots.push(fn);
    return true;
  }
  return false;
}

export function lowerDefineMethod(
  methodName: string,
  node: SyntaxNode,
  ctx: LowerContext,
  headerIsRead: boolean,
  cellName: (local: string) => string,
): { closure: Expression; cells: { cell: string; local: string; capturedAt: readonly CapturePlace[] }[] } | null {
  const content = getFunctionBodyContent(node);
  if (!content) return null;

  const synthName = `__define_fn_${syntheticId(node.from, ctx)}`;
  const userArgs = lowerArguments(node, ctx);
  const params = userArgs.filter((a) => !a.isVararg).map((a) => a.identifier?.name ?? "");
  const reading = readBodyAst(content, METHOD_BODY_SKIP, ctx);
  const atTopLevel = !ctx.functionScopeStack?.length;
  const defineReads: string[] = [];
  const places: CapturePlaces = new Map();
  const upvals = freeVariables(params, reading?.unit.root ?? null, ctx, {
    node,
    defineReads: atTopLevel ? defineReads : undefined,
    outsideFunction: atTopLevel,
    places,
  }).filter((n) => n !== "self");
  recordCaptureRead(ctx, upvals);
  const finalArgs = bindingLastOfEachName([
    ...upvals.map((n) => new Argument(new Identifier(n), false, false, false, true)),
    new Argument(new Identifier("self"), false, false),
    ...userArgs,
  ]);

  const nested: ParsedObject[] = [];
  const bodyAst = reading?.unit.root ?? null;
  const bindings = functionBindings(
    [{ name: "self" }, ...params.map((name) => ({ name }))],
    bodyAst,
    ctx,
    content.from,
  );
  const hoistedDecls: ParsedObject[] = [];
  ctx.functionScopeStack?.push(nested);
  ctx.functionBindingsStack?.push(bindings);
  ctx.declaredLocalsStack?.push(declaredLocalsFrame(["self", ...params], bodyAst, bindings));
  ctx.siblingSubFlowNamesStack?.push(new Map<string, SiblingSubFlowInfo>());
  const shape = openFunctionBody(ctx, node);
  const body = lowerStatements(content, ctx, METHOD_BODY_SKIP, shape);
  if (reading) reportErasedConstErrors(reading.unit.root, node, ctx);
  reportMethodSyntaxErrors(node, content, headerIsRead, ctx);
  ctx.siblingSubFlowNamesStack?.pop();
  ctx.functionBindingsStack?.pop();
  ctx.declaredLocalsStack?.pop();
  ctx.functionScopeStack?.pop();

  const fn = new Function(new Identifier(synthName), [...hoistedDecls, ...body, ...nested], finalArgs);
  closeFunctionBody(ctx, shape, fn, node, hoistedDecls);
  fn._fieldName = methodName;
  recordFunctionReads(fn, functionBodyReads(node, bodyAst, { parameterNames: ["self", ...params] }));
  stampDebugMetadata([fn], node.from, node.to, ctx);
  if (!registerHoistedMethod(fn, ctx)) return null;

  const userArity = 1 + userArgs.filter((a) => !a.isVararg).length;
  const cells = atTopLevel ? [] : upvals.map((local) => ({ cell: cellName(local), local, capturedAt: places.get(local) ?? [] }));
  return {
    closure: buildClosureExpression(
      synthName,
      atTopLevel ? upvals : cells.map(({ cell }) => cell),
      userArity,
      undefined,
      places,
    ),
    cells,
  };
}
