import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { getDescendents } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendents";
import { type SyntaxNode } from "@lezer/common";
import { Argument } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Argument";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { ROOT_IN_BLOCK, ROOT_MAYBE, ROOT_NONE, ROOT_ONLY } from "../../syntax/rootLocals";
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
} from "../../typecheck/Ast";
import type { LowerContext } from "../context";
import { alternatorScopesOf } from "../display/alternators";
import { offsetAt } from "./luauAst";

export const VARARGS_LOCAL_NAME = "__varargs$";

export function documentTag(filePath: string | undefined | null): string {
  if (!filePath) {
    return "";
  }
  let tag = "";
  for (const ch of filePath) {
    // value-level: one character of a file path
    if (/[A-Za-z0-9]/.test(ch)) {
      tag += ch;
    } else {
      const code = ch.codePointAt(0)!;
      tag +=
        code <= 0xff
          ? `_${code.toString(16).padStart(2, "0")}`
          : `_u${code.toString(16).padStart(6, "0")}`;
    }
  }
  return `${tag}__`;
}

export function syntheticId(from: number, ctx: LowerContext): string {
  return `${documentTag(ctx.filePath)}$${from}`;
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
  for (const node of getDescendents("LuauFunctionParameter", paramsNode)) {
    const name = ctx.read(node.from, node.to);
    args.push(new Argument(new Identifier(name), false, false));
  }
  if (getDescendent("LuauVariadicParameter", paramsNode)) {
    args.push(new Argument(new Identifier(VARARGS_LOCAL_NAME), false, false, true));
  }
  return args;
}

export function rootLocalAnswer(name: string, at: number, ctx: LowerContext): string {
  const answer = ctx.rootLocals?.answer(name, at) ?? "";
  ctx.recordRead?.({ kind: "rootLocal", value: `${name}=${answer}`, node: name, from: at });
  return answer;
}

export function rootLocalAnswerIgnoringBlocks(name: string, at: number, ctx: LowerContext): string {
  const answer = ctx.rootLocals?.answerIgnoringBlocks(name, at) ?? "";
  ctx.recordRead?.({ kind: "rootLocalIgnoringBlocks", value: `${name}=${answer}`, node: name, from: at });
  return answer;
}

export function rootDeclarationAnswer(name: string, at: number, ctx: LowerContext): string {
  const answer = ctx.rootLocals?.declared(name, at) ?? "";
  ctx.recordRead?.({ kind: "rootDeclaration", value: `${name}=${answer}`, node: name, from: at });
  return answer;
}

export function answersDeclaration(answer: string): boolean {
  return answer !== "" && answer !== ROOT_NONE && answer !== ROOT_IN_BLOCK && answer !== ROOT_MAYBE;
}

export function mayAnswerDeclaration(answer: string): boolean {
  return answer === ROOT_MAYBE || answersDeclaration(answer);
}

export function rootFlowAnswer(
  name: string,
  at: number,
  ctx: LowerContext,
  answer: string = rootLocalAnswer(name, at, ctx),
): string {
  return answer === ROOT_IN_BLOCK ? rootLocalAnswerIgnoringBlocks(name, at, ctx) : answer;
}

export function rootSlotName(name: string, answer: string, ctx: LowerContext): string | null {
  if (!answersDeclaration(answer) || answer === ROOT_ONLY) return null;
  return `${name}$${answer}$${documentTag(ctx.filePath)}`;
}

export function rootDeclarationSlot(name: string, at: number, ctx: LowerContext): string | null {
  if (ctx.functionScopeStack?.length || ctx.scopeDepth) return null;
  return rootSlotName(name, rootDeclarationAnswer(name, at, ctx), ctx);
}

export function markRootParameters(
  header: SyntaxNode,
  args: readonly Argument[],
  ctx: LowerContext,
): void {
  const params = getDescendent("LuauFunctionParameters", header);
  const nodes = params ? getDescendents("LuauFunctionParameter", params) : [];
  nodes.forEach((node, i) => {
    const arg = args[i];
    const name = arg?.identifier?.name;
    if (arg && name && !arg.isVararg) {
      arg.rootSlot = rootDeclarationSlot(name, node.from, ctx);
    }
  });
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
        const scopes = alternatorScopesOf(node, ctx);
        if (scopes) {
          for (const scope of scopes) {
            for (const part of scope.parts) {
              if (part instanceof AstStatBlock) walkBlock(part, scope);
              else nested(part);
            }
          }
          return false;
        }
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
