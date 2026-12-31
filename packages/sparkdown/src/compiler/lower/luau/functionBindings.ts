import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { getDescendents } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendents";
import { type SyntaxNode } from "@lezer/common";
import { Argument } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Argument";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { documentTag } from "../../syntax/parser";
import {
  AstExprFunction,
  AstStatBlock,
  AstStatFor,
  AstStatForIn,
  AstStatLocal,
  AstStatLocalFunction,
  AstStatRepeat,
  AstStatSparkdownExplicit,
  visitAst,
  type AstNode,
  type AstStat,
} from "../../typecheck/luau/Ast";
import { ERROR_NAME, readLuauParameters } from "../../typecheck/bridge/readLuauAst";
import type { LowerContext } from "../context";
import { VARARGS_LOCAL_NAME } from "../../../program/ProgramSymbols";
import { documentText, offsetAt } from "./luauAst";
import { NilAdmission, recordedDeclarations } from "./nilAdmission";
import { makeSource } from "../weave/debugMetadata";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import diagnostics from "./functionBindings.diagnostics.ts";

const UNNAMED_BINDING = "_";

export function bindingName(name: string): string {
  return name === ERROR_NAME ? UNNAMED_BINDING : name;
}

export function syntheticId(from: number, ctx: LowerContext): string {
  return `${documentTag(ctx.filePath)}$${from}`;
}

const isHiddenByLaterParameter = (args: readonly Argument[], at: number): boolean =>
  args.some((later, i) => i > at && later.identifier?.name === args[at]!.identifier?.name);

export const bindingLastOfEachName = (args: readonly Argument[]): Argument[] =>
  args.map((arg, at) => {
    if (!isHiddenByLaterParameter(args, at)) return arg;
    const hidden = new Argument(new Identifier(`__hidden_parameter$${at}`), false, false);
    hidden.admitsNil = arg.admitsNil;
    return hidden;
  });

export const parameterNodes = (header: SyntaxNode | null | undefined): SyntaxNode[] => {
  const list = header && getDescendent("LuauFunctionParameters", header);
  return list ? getDescendents("LuauFunctionParameter", list) : [];
};

export function reportRepeatedParameters(header: SyntaxNode | null | undefined, ctx: LowerContext): void {
  const seen = new Set<string>();
  for (const { from, to } of parameterNodes(header)) {
    const name = ctx.read(from, to).trim();
    if (seen.has(name) && name !== UNNAMED_BINDING) {
      ctx.diagnostics?.push({
        report: report(diagnostics["repeated-parameter"], { name }),
        source: makeSource(from, to, ctx),
      });
    }
    seen.add(name);
  }
}

export function lowerArguments(
  parent: SyntaxNode,
  ctx: LowerContext,
): Argument[] {
  const paramsNode = getDescendent("LuauFunctionParameters", parent);
  if (!paramsNode) {
    return [];
  }
  const args: Argument[] = [];
  const annotations = new Map(
    readLuauParameters(paramsNode, documentText(ctx), ctx.luauCache).map(
      (param) => [offsetAt(param.location.begin, ctx), param.annotation],
    ),
  );
  const nil = new NilAdmission(recordedDeclarations(ctx, paramsNode.from));
  for (const node of getDescendents("LuauFunctionParameter", paramsNode)) {
    const name = ctx.read(node.from, node.to);
    const arg = new Argument(new Identifier(name), false, false);
    arg.admitsNil = nil.admitsNil(annotations.get(node.from));
    args.push(arg);
  }
  if (getDescendent("LuauVariadicParameter", paramsNode)) {
    args.push(new Argument(new Identifier(VARARGS_LOCAL_NAME), false, false, true));
  }
  return args;
}

export interface FunctionBinding {
  name: string;
  isConst: boolean;
  from: number;
  blockFrom: number;
  blockTo: number;
}

export function functionBindings(
  params: readonly { name: string }[],
  body: AstStatBlock | null,
  ctx: LowerContext,
  bodyFrom?: number,
): FunctionBinding[] {
  const out: FunctionBinding[] = [];
  if (!body) return out;
  const blockFrom = bodyFrom ?? offsetAt(body.location.begin, ctx);
  const blockTo = offsetAt(body.location.end, ctx);
  for (const param of params) {
    out.push({ name: param.name, isConst: false, from: blockFrom, blockFrom, blockTo });
  }
  const bind = (name: string, isConst: boolean, from: number, range: { from: number; to: number }) => {
    out.push({ name, isConst, from, blockFrom: range.from, blockTo: range.to });
  };
  const walkBlock = (block: AstStatBlock, range: { from: number; to: number }): void => {
    for (const stat of block.body) walkStat(stat, range);
  };
  const blockRange = (block: AstStatBlock) => ({
    from: offsetAt(block.location.begin, ctx),
    to: offsetAt(block.location.end, ctx),
  });
  const walkStat = (stat: AstStat, range: { from: number; to: number }): void => {
    const s = stat instanceof AstStatSparkdownExplicit ? stat.statement : stat;
    if (s instanceof AstStatBlock) {
      walkBlock(s, blockRange(s));
      return;
    }
    if (s instanceof AstStatLocal) {
      const from = offsetAt(s.location.end, ctx);
      for (const v of s.vars) bind(v.name, s.isConst, from, range);
      nested(s);
      return;
    }
    if (s instanceof AstStatLocalFunction) {
      bind(s.name.name, s.isConst, offsetAt(s.location.begin, ctx), range);
      return;
    }
    if (s instanceof AstStatFor || s instanceof AstStatForIn) {
      const bodyRange = blockRange(s.body);
      const vars = s instanceof AstStatFor ? [s.variable] : s.vars;
      for (const v of vars) bind(v.name, false, bodyRange.from, bodyRange);
      walkBlock(s.body, bodyRange);
      return;
    }
    if (s instanceof AstStatRepeat) {
      walkBlock(s.body, { from: offsetAt(s.body.location.begin, ctx), to: offsetAt(s.location.end, ctx) });
      return;
    }
    nested(s);
  };
  const nested = (stat: AstNode): void => {
    visitAst(stat, {
      visit: (node) => {
        if (node === stat) return true;
        if (node instanceof AstExprFunction) return false;
        if (node instanceof AstStatBlock) {
          walkBlock(node, blockRange(node));
          return false;
        }
        if (node instanceof AstStatFor || node instanceof AstStatForIn || node instanceof AstStatRepeat) {
          walkStat(node, blockRange(node.body));
          return false;
        }
        return true;
      },
    });
  };
  walkBlock(body, { from: blockFrom, to: blockTo });
  return out;
}

export function resolveFunctionBinding(
  name: string,
  at: number,
  ctx: LowerContext,
): FunctionBinding | undefined {
  const stack = ctx.functionBindingsStack;
  if (!stack) return undefined;
  for (let i = stack.length - 1; i >= 0; i--) {
    let found: FunctionBinding | undefined;
    for (const b of stack[i]!) {
      if (b.name !== name || b.from > at || at < b.blockFrom || at > b.blockTo) continue;
      if (!found || b.from >= found.from) found = b;
    }
    if (found) return found;
  }
  return undefined;
}
