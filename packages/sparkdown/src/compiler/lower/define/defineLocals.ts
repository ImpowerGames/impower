import { type SyntaxNode } from "@lezer/common";
import { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import {
  ObjectExpression,
  ObjectExpressionEntry,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import {
  StashAndRereadExpression,
  StashedTempReadExpression,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/StashAndRereadExpression";
import { DefineTableExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/DefineTableExpression";
import { StorePropertyAssignment } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/StorePropertyAssignment";
import { VariableAssignment } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import { VARARGS_LOCAL_NAME } from "../../../program/ProgramSymbols";
import { definePropertyNodes, propertyExpressions, readsLineVarargs } from "../../syntax/defineSyntax";
import {
  AstExprFunction,
  AstExprVarargs,
  AstStatBlock,
  AstStatReturn,
  visitAst,
} from "../../typecheck/luau/Ast";
import { readLuauExpression } from "../../typecheck/bridge/readLuauAst";
import type { LowerContext } from "../context";
import { readsLocalAt } from "../expression/bindings";
import { addCapturePlaces, freeVariables, type CapturePlaces } from "../expression/lowerFunction";
import { syntheticId } from "../luau/functionBindings";
import { documentText } from "../luau/luauAst";

function propertyReads(property: SyntaxNode, ctx: LowerContext): CapturePlaces {
  const reads: CapturePlaces = new Map();
  for (const nodes of propertyExpressions(property)) {
    const { expr } = readLuauExpression(nodes, documentText(ctx), ctx.luauCache, { arms: "children" });
    const body = new AstStatBlock(expr.location, [new AstStatReturn(expr.location, [expr])]);
    const names = new Set(nodes.flatMap((node) => freeVariables([], body, ctx, { node, unscoped: true })));
    const places: CapturePlaces = new Map();
    freeVariables([], body, ctx, { unscoped: true, places });
    for (const name of names) addCapturePlaces(reads, name, places.get(name) ?? []);
    visitAst(expr, {
      visit: (node) => {
        if (node instanceof AstExprVarargs) addCapturePlaces(reads, VARARGS_LOCAL_NAME, []);
        return !(node instanceof AstExprFunction);
      },
    });
  }
  return reads;
}

export function definePropertyReads(define: SyntaxNode, ctx: LowerContext): CapturePlaces {
  const reads: CapturePlaces = new Map();
  for (const property of definePropertyNodes(define)) {
    for (const [name, at] of propertyReads(property, ctx)) if (name !== VARARGS_LOCAL_NAME) addCapturePlaces(reads, name, at);
  }
  return reads;
}

export function localsReadByProperty(property: SyntaxNode, ctx: LowerContext): Set<string> {
  const locals = new Set<string>();
  if (!ctx.functionScopeStack?.length) return locals;
  for (const name of propertyReads(property, ctx).keys()) {
    const isLocal =
      name === VARARGS_LOCAL_NAME
        ? readsLineVarargs(property, (from, to) => ctx.read(from, to), ctx.builtinTypeNames)
        : readsLocalAt(name, ctx, property.from);
    if (isLocal) locals.add(name);
  }
  return locals;
}

export const storeDefineProperty = (
  declaration: VariableAssignment,
  key: Expression,
  value: Expression,
  keptNames: readonly Expression[],
  property: SyntaxNode,
  ctx: LowerContext,
): StorePropertyAssignment => {
  if (keptNames.length === 0) {
    return new StorePropertyAssignment(new DefineTableExpression(declaration), key, value);
  }
  const temp = `__pa_key_${syntheticId(property.from, ctx)}`;
  const kept = new ObjectExpression(
    keptNames.map((name) => new ObjectExpressionEntry(name, new ObjectExpression([]))),
  );
  const table = new DefineTableExpression(declaration, {
    kept,
    key: new StashAndRereadExpression(key, temp),
  });
  return new StorePropertyAssignment(table, new StashedTempReadExpression(temp), value);
};
