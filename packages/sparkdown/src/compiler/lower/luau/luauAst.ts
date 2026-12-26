import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import type { SyntaxNode } from "@lezer/common";
import { ErrorType } from "../../types/Error";
import {
  lookupStdLibBuiltin,
  lookupStdLibDeprecation,
} from "../../../program/stdlib/StdLibSignatures";
import { findChildByName } from "../../syntax/cstTraversal";
import {
  AstExprFunction,
  type AstExpr,
  type AstExprError,
  type AstStatBlock,
  type AstStatError,
} from "../../typecheck/luau/Ast";
import { Location, Position } from "../../typecheck/luau/Location";
import {
  luauOffsetPosition,
  luauPositionOffset,
  nextLuauToken,
  readLuauBlock,
  readLuauExpression,
  readLuauMethod,
  readLuauPlainValue,
  readLuauStatements,
  readLuauStoryStatements,
  type LuauAstUnit,
  type LuauSyntaxError,
} from "../../typecheck/bridge/readLuauAst";
import type { LowerContext } from "../context";
import { reportNestedAlternators } from "../display/alternators";
import { makeSource } from "../weave/debugMetadata";

export interface LuauSource<N extends SyntaxNodeLike = SyntaxNode> {
  top: N;
  errors: readonly LuauSyntaxError[];
}

const READ_ARMS = { arms: "children" } as const;

export function documentText(ctx: LowerContext): string {
  const text = ctx.documentText?.();
  if (text === undefined) {
    throw new Error("The lowering context has no document text to read Luau from");
  }
  return text;
}

export function offsetAt(position: Position, ctx: LowerContext): number {
  return luauPositionOffset(position, documentText(ctx), ctx.luauCache);
}

export function nodeAfterAttributes(
  func: { location: Location; attributes: readonly { location: Location }[] },
  source: LuauSource,
  names: ReadonlySet<string>,
  ctx: LowerContext,
): SyntaxNode | null | undefined {
  const last = func.attributes[func.attributes.length - 1];
  if (!last) return undefined;
  const from = offsetAt(last.location.end, ctx);
  const to = offsetAt(func.location.end, ctx);
  let found: SyntaxNode | null = null;
  for (
    let node: SyntaxNode | null = source.top.resolveInner(from, 1);
    node && node.from >= from;
    node = node.parent
  ) {
    if (names.has(node.name) && node.to <= to) found = node;
  }
  return found ?? nodeWithin(source, from, to, names);
}

export function rangeOf(
  location: Location,
  ctx: LowerContext,
): { from: number; to: number } {
  return { from: offsetAt(location.begin, ctx), to: offsetAt(location.end, ctx) };
}

export function topOf<N extends SyntaxNodeLike>(node: N): N {
  let top: SyntaxNodeLike = node;
  while (top.parent) top = top.parent;
  return top as N;
}

export function positionAt(offset: number, ctx: LowerContext): Position {
  return luauOffsetPosition(offset, documentText(ctx), ctx.luauCache);
}

export function readExpressionAst<N extends SyntaxNodeLike>(
  nodes: readonly N[],
  ctx: LowerContext,
  end?: number,
): { expr: AstExpr; source: LuauSource<N> } | null {
  const first = nodes[0];
  if (!first) return null;
  const { expr, errors } = readLuauExpression(nodes, documentText(ctx), ctx.luauCache, READ_ARMS);
  reportNestedAlternators(expr, ctx);
  return {
    expr,
    source: { top: topOf(first), errors: endingAt(errors, end, ctx) },
  };
}

export function readAlternatorAst(node: SyntaxNode, ctx: LowerContext): AstExpr {
  return readLuauExpression(node, documentText(ctx), ctx.luauCache, READ_ARMS).expr;
}

export function readPlainValueAst<N extends SyntaxNodeLike>(
  nodes: readonly N[],
  ctx: LowerContext,
): { expr: AstExpr; source: LuauSource<N> } | null {
  const plain = readLuauPlainValue(nodes, documentText(ctx), ctx.luauCache);
  return plain ? { expr: plain.expr, source: { top: topOf(plain.node), errors: [] } } : null;
}

// value-level: a reading error's message, naming the token it found
const GOT_EOF = /got <eof>(?=;|$)/;

export function endingAt(
  errors: readonly LuauSyntaxError[],
  end: number | undefined,
  ctx: LowerContext,
): readonly LuauSyntaxError[] {
  if (end === undefined) return errors;
  const text = documentText(ctx);
  const token = nextLuauToken(end, text, text.length, ctx.luauCache);
  if (!token || token.from !== end) return errors;
  const begin = positionAt(token.from, ctx);
  const location = new Location(begin, positionAt(token.from + token.text.length, ctx));
  return errors.map((error) => {
    // value-level: a reading error's message, naming the token it found
    if (!GOT_EOF.test(error.message)) return error;
    const message = error.message.replace(GOT_EOF, `got '${token.text}'`);
    const from = offsetAt(error.location.begin, ctx);
    const to = offsetAt(error.location.end, ctx);
    const atEnd = nextLuauToken(to, text, text.length, ctx.luauCache)?.from === token.from;
    if (from === to && atEnd) return { ...error, message, location };
    return {
      ...error,
      message,
      location: atEnd ? new Location(error.location.begin, begin) : error.location,
    };
  });
}

export function readBlockAst(
  nodes: readonly SyntaxNode[],
  ctx: LowerContext,
  afterType = false,
): { unit: LuauAstUnit; source: LuauSource } | null {
  const first = nodes[0];
  if (!first) return null;
  const unit = readLuauBlock(nodes, documentText(ctx), afterType, READ_ARMS, ctx.luauCache);
  reportNestedAlternators(unit.root, ctx);
  return { unit, source: { top: topOf(first), errors: unit.errors } };
}

export function readStoryStatementsAst(
  nodes: readonly SyntaxNode[],
  ctx: LowerContext,
): { unit: LuauAstUnit; source: LuauSource } | null {
  const first = nodes[0];
  if (!first) return null;
  const top = topOf(first);
  const unit = readLuauStoryStatements(nodes, top, documentText(ctx), ctx.luauCache);
  reportNestedAlternators(unit.root, ctx);
  return { unit, source: { top, errors: unit.errors } };
}

export function methodSyntaxErrors(
  node: SyntaxNode,
  ctx: LowerContext,
): readonly LuauSyntaxError[] {
  return readLuauMethod(node, documentText(ctx), ctx.luauCache).errors;
}

export function closureSyntaxErrors(
  content: SyntaxNode,
  ctx: LowerContext,
): readonly LuauSyntaxError[] {
  return readLuauStatements([content], documentText(ctx), ctx.luauCache).errors;
}

export function closureBodyAst(
  content: SyntaxNode,
  ctx: LowerContext,
): AstStatBlock | null {
  const { expr } = readLuauStatements([content], documentText(ctx), ctx.luauCache, READ_ARMS);
  reportNestedAlternators(expr, ctx);
  return expr instanceof AstExprFunction ? expr.body : null;
}

export function errorMessage(
  node: AstExprError | AstStatError,
  source: LuauSource,
): string | undefined {
  return source.errors[node.messageIndex]?.message;
}

export function testHasSyntaxError(
  source: LuauSource,
  test: Location,
  following: Position | undefined,
): boolean {
  return source.errors.some(
    ({ location, opener, sparkdown, pastChunkEnd }) =>
      !sparkdown &&
      !pastChunkEnd &&
      ((location.begin.ge(test.begin) && location.begin.lt(test.end)) ||
        test.encloses(location) ||
        (!!opener && test.encloses(opener)) ||
        (!!following && location.begin.equals(following))),
  );
}

export function nextTokenOnLine(
  position: Position,
  ctx: LowerContext,
): { at: Position; text: string } | null {
  const text = documentText(ctx);
  const from = offsetAt(position, ctx);
  const token = nextLuauToken(from, text, text.length, ctx.luauCache);
  if (!token) return null;
  const at = positionAt(token.from, ctx);
  return at.line === position.line ? { at, text: token.text } : null;
}

export function nodeWithin(
  source: LuauSource,
  from: number,
  to: number,
  names: ReadonlySet<string>,
): SyntaxNode | null {
  let scope: SyntaxNode = source.top.resolveInner(from, 1);
  while (scope.parent && (scope.from > from || scope.to < to)) {
    scope = scope.parent;
  }
  const search = (node: SyntaxNode): SyntaxNode | null => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.to <= from) continue;
      if (child.from >= to) break;
      if (names.has(child.name) && child.from >= from) return child;
      const found = search(child);
      if (found) return found;
    }
    return null;
  };
  return search(scope);
}

export function enclosingNode(
  source: LuauSource,
  offset: number,
  names: ReadonlySet<string>,
): SyntaxNode | null {
  for (
    let node: SyntaxNode | null = source.top.resolveInner(offset, 1);
    node;
    node = node.parent
  ) {
    if (names.has(node.name)) return node;
  }
  return null;
}

export function nodeBeginsAt(node: SyntaxNode, offset: number, ctx: LowerContext): boolean {
  return node.from <= offset && documentText(ctx).slice(node.from, offset).trim() === "";
}

export function unescapeString(s: string): string {
  // value-level: the body of an already-isolated string literal
  return s.replace(/\\(.)/g, (_m, c: string) => {
    switch (c) {
      case "n":
        return "\n";
      case "r":
        return "\r";
      case "t":
        return "\t";
      case "b":
        return "\b";
      case "f":
        return "\f";
      case "v":
        return "\v";
      case "0":
        return "\0";
      default:
        return c;
    }
  });
}

export function mapStdLibCallToBuiltin(
  receiverName: string,
  methodName: string,
  argCount: number,
): string | null {
  return lookupStdLibBuiltin(receiverName, methodName, argCount);
}

const DIAGNOSTIC_TAG_DEPRECATED = 2;

export function validateStdLibDeprecation(
  resolvedName: string,
  range: { from: number; to: number },
  ctx: LowerContext,
): void {
  const message = lookupStdLibDeprecation(resolvedName);
  if (!message || !ctx.diagnostics) return;
  ctx.diagnostics.push({
    message,
    severity: ErrorType.Information,
    source: makeSource(range.from, range.to, ctx),
    tags: [DIAGNOSTIC_TAG_DEPRECATED],
  });
}

export function getFunctionBodyContent(
  fnDefNode: SyntaxNode,
): SyntaxNode | null {
  const content =
    findChildByName(fnDefNode, "LuauFunctionDefinition_content") ??
    findChildByName(fnDefNode, "LuauMethodDefinition_content");
  if (!content) return null;
  const bodyWrapper = findChildByName(content, "LuauFunctionBody");
  if (bodyWrapper) {
    return (
      findChildByName(bodyWrapper, "LuauFunctionBody_content") ?? bodyWrapper
    );
  }
  return content;
}
