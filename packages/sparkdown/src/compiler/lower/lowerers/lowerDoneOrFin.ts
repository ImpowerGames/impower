import { holdsMenuOption } from "../../syntax/alternators";
import { nodeAfter } from "../../syntax/cstTraversal";
import { nodeNameSet } from "../../syntax/ruleNames";
import { type SyntaxNode } from "@lezer/common";
import { ErrorType } from "../../../inkjs/compiler/Parser/ErrorType";
import { Divert } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Divert/Divert";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import type { CompiledBlock, InkDiagnostic } from "../types";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import { wrapInWeave } from "../weave/blockWrappers";
import { makeSource } from "../weave/debugMetadata";

const UNNECESSARY_TAG = 1;

const IGNORABLE_SIBLINGS: ReadonlySet<string> = nodeNameSet([
  "Newline",
  "Whitespace",
  "ExtraWhitespace",
  "OptionalWhitespace",
  "RequiredWhitespace",
  "EndOfLine",
  "Annotation",
  "LuauComment",
  "SparkdownLineComment",
  "SparkdownBlockComment",
]);

const REACHABLE_AGAIN_AT: ReadonlySet<string> = nodeNameSet([
  "LuauEndKeyword",
  "Scene",
  "Branch",
  "LabelAnchor",
  "Choice",
  "LuauAlternatorSeparator",
  "LuauSparkdownElseifBlock",
  "LuauSparkdownElseBlock",
  "LuauSparkdownExplicitElseifBlock",
  "LuauSparkdownExplicitElseBlock",
  "LuauElseifBlock",
  "LuauElseBlock",
]);

function findUnreachableRange(
  decl: SyntaxNode,
): { from: SyntaxNode; to: SyntaxNode } | null {
  let cur = nodeAfter(decl);
  let first: SyntaxNode | null = null;
  let last: SyntaxNode | null = null;
  while (cur) {
    if (REACHABLE_AGAIN_AT.has(cur.name) || holdsMenuOption(cur)) break;
    if (!IGNORABLE_SIBLINGS.has(cur.name)) {
      if (!first) first = cur;
      last = cur;
    }
    cur = nodeAfter(cur);
  }
  if (!first || !last) return null;
  return { from: first, to: last };
}

function readOf(
  decl: SyntaxNode,
  range: { from: SyntaxNode; to: SyntaxNode } | null,
  ctx: Pick<LowerContext, "lineNumber" | "characterNumber">,
): string {
  if (!range) return "";
  const at = (pos: number) =>
    `${ctx.lineNumber(pos) - ctx.lineNumber(decl.from)}:${ctx.characterNumber(pos)}`;
  return `${at(range.from.from)}-${at(range.to.to)}`;
}

export function unreachableRead(
  node: SyntaxNode,
  ctx: Pick<LowerContext, "lineNumber" | "characterNumber">,
): string {
  return readOf(node, findUnreachableRange(node), ctx);
}

export const UNREACHABLE_STATEMENT_MESSAGE = "Unreachable statement detected.";

export function unreachableAfter(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): InkDiagnostic | undefined {
  const unreachable = findUnreachableRange(nodeRef.node);
  ctx.recordRead?.({
    kind: "unreachable",
    value: readOf(nodeRef.node, unreachable, ctx),
    node: nodeRef.node.name,
    from: nodeRef.node.from,
  });
  if (!unreachable) {
    return undefined;
  }
  return {
    message: UNREACHABLE_STATEMENT_MESSAGE,
    severity: ErrorType.Hint,
    source: makeSource(unreachable.from.from, unreachable.to.to, ctx),
    tags: [UNNECESSARY_TAG],
  };
}

function lower(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
  target: "DONE" | "END",
): CompiledBlock {
  const divert = new Divert([new Identifier(target)], []);
  const block = wrapInWeave([divert]);
  const diagnostic = unreachableAfter(nodeRef, ctx);
  if (diagnostic) {
    block.diagnostics = [diagnostic];
  }
  return block;
}

export function lowerDoneStatement(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  return lower(nodeRef, ctx, "DONE");
}

export function lowerFinStatement(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  return lower(nodeRef, ctx, "END");
}
