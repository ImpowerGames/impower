import type { GrammarSyntaxNode } from "@impower/textmate-grammar-tree/src/tree/types/GrammarSyntaxNode";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { isOneLineStorySet } from "../../syntax/alternators";
import { keywordBraceBody, skippedHeaderToken } from "../../syntax/braceBlocks";
import { endKeywordOf, findChildByName, nodePast, untilKeywordOf } from "../../syntax/cstTraversal";
import { ownKeywordNode } from "../../syntax/defineSyntax";
import { BRACE_HEADERS, missingParentValues, parentWordWithoutName } from "../../syntax/parentClause";
import parentDiagnostics from "../../syntax/parentClause.diagnostics.ts";
import { nodeNameSet } from "../../syntax/ruleNames";
import {
  BOUNDED_BLOCKS,
  END_BLOCKS,
  REPEAT_LOOPS,
  asBlock,
  openChain,
  skippable,
  unclosedBlockReport,
  unclosedOnLineReport,
} from "../../syntax/storyBlocks";
import blockDiagnostics from "../../syntax/storyBlocks.diagnostics.ts";
import { luauReportsOpenBlockAt } from "../../typecheck/bridge/LuauUnitNodes";
import type { InkDiagnostic } from "../../types/diagnosticTypes";
import type { SparkdownNodeName } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import { blockIsClosed, blockOpenBrace } from "../../syntax/braceBlocks";
import { isSyntaxTrivia as isTrivia, lineTextSpan } from "../../syntax/luauTreeHelpers";
import { makeSource } from "../weave/debugMetadata";
import diagnostics from "./validateBlockEnds.diagnostics.ts";

const luauReportsAt = (header: SyntaxNodeLike, ctx: LowerContext): boolean =>
  luauReportsOpenBlockAt(
    header,
    ctx.filePath,
    (from, to) => ctx.read(from, to),
    ctx.documentText,
  );

function pushUnclosed(
  found: InkDiagnostic[],
  header: SyntaxNodeLike,
  unclosed: Reported,
  ctx: LowerContext,
): void {
  const line = lineTextSpan(header.from, header.to, ctx);
  if (line) found.push({ report: unclosed, source: makeSource(line.from, line.to, ctx) });
}

const CLOSER_KEYWORDS = nodeNameSet([
  "LuauEndKeyword",
  "LuauElseKeyword",
  "LuauElseifKeyword",
  "LuauUntilKeyword",
  "LuauStrayCloser",
  "LuauStrayEnd",
]);

const STORY_BLOCKS = nodeNameSet([
  "LuauSparkdownIfBlock",
  "LuauSparkdownDoBlock",
  "LuauSparkdownRepeatLoop",
]);

function nextAfter(node: SyntaxNode): SyntaxNode | null {
  let next = nodePast(node);
  while (next && skippable(next)) next = nodePast(next);
  return next;
}

function firstToken(node: SyntaxNode): SyntaxNode | null {
  if (skippable(node)) return null;
  if (!node.firstChild) return node;
  for (let child: SyntaxNode | null = node.firstChild; child; child = child.nextSibling) {
    const token = firstToken(child);
    if (token) return token;
  }
  return null;
}

function closedBeforeOuterCloser(
  node: SyntaxNode,
  own: ReadonlySet<string>,
  chunk: SyntaxNode,
): boolean {
  if (STORY_BLOCKS.has(node.name)) return false;
  const endNode = findChildByName(node, `${node.name}_end`);
  if (!endNode || endNode.from !== endNode.to) return false;
  const next = nextAfter(endNode);
  if (!next || next.to > chunk.to) return false;
  const closer = firstToken(next);
  return !!closer && CLOSER_KEYWORDS.has(closer.name) && !own.has(closer.name);
}

const ONE_LINE_SEQUENTIAL = "LuauSparkdownSingleLineSequentialAlternatorBlock";
const ONE_LINE_CONDITIONAL = "LuauSparkdownSingleLineConditionalAlternatorBlock";
const STORY_CONDITIONAL = "LuauSparkdownConditionalAlternatorBlock";
const STARTS_OPEN_LINE = nodeNameSet([
  "LuauSparkdownAlternatorArm",
  ONE_LINE_CONDITIONAL,
  ONE_LINE_SEQUENTIAL,
]);

function isOneLineConditional(node: SyntaxNode): boolean {
  return (
    node.name === ONE_LINE_CONDITIONAL ||
    (node.name === STORY_CONDITIONAL && isOneLineStorySet(node))
  );
}

function oneLineConditionalLeftOpen(node: SyntaxNode, ctx: LowerContext): boolean {
  return node.name === STORY_CONDITIONAL
    ? !endKeywordOf(node)
    : oneLineBlockLeftOpen(node, ctx);
}

function unclosedOneLineConditional(node: SyntaxNode, ctx: LowerContext): Reported {
  const begin = findChildByName(node, `${node.name}_begin`);
  const keyword = begin ? getDescendent("LuauControlKeyword", begin) : null;
  return report(blockDiagnostics["unclosed-one-line-conditional"], { keyword: keyword ? ctx.read(keyword.from, keyword.to).trim() : "match" });
}

function oneLineBlockLeftOpen(node: SyntaxNode, ctx: LowerContext): boolean {
  const end = endKeywordOf(node);
  if (!end) return true;
  const content = findChildByName(node, `${node.name}_content`);
  const headerLine = ctx.lineNumber(node.from);
  let lastLine = headerLine;
  let continued = false;
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (isTrivia(child)) continue;
    const startsLine = ctx.lineNumber(child.from) !== lastLine;
    if (
      startsLine &&
      (STARTS_OPEN_LINE.has(child.name) ||
        (child.name === STORY_CONDITIONAL && isOneLineStorySet(child)))
    ) {
      return true;
    }
    if (startsLine && child.name === "LuauAlternatorSeparator") continued = true;
    lastLine = ctx.lineNumber(child.to);
  }
  return !continued && ctx.lineNumber(end.from) !== headerLine;
}

const OWNS_END = nodeNameSet(["LuauEndKeyword"]);
const OWNS_UNTIL = nodeNameSet(["LuauUntilKeyword"]);

function isUnclosedRepeat(
  node: SyntaxNode,
  insideOpenRepeat: boolean,
  cutOff: ReadonlySet<number>,
  chunk: SyntaxNode,
): boolean {
  return (
    REPEAT_LOOPS.has(node.name) &&
    !insideOpenRepeat &&
    !cutOff.has(node.from) &&
    !untilKeywordOf(node) &&
    (BOUNDED_BLOCKS.has(node.name) || Boolean(findChildByName(node, `${node.name}_end`))) &&
    !closedBeforeOuterCloser(node, OWNS_UNTIL, chunk)
  );
}

function checkBlockEndNode(
  node: SyntaxNode,
  insideOpenRepeat: boolean,
  cutOff: ReadonlySet<number>,
  chunk: SyntaxNode,
  ctx: LowerContext,
  found: InkDiagnostic[],
): boolean {
  if (node.name === ONE_LINE_SEQUENTIAL) {
    if (oneLineBlockLeftOpen(node, ctx) && !luauReportsAt(node, ctx)) {
      pushUnclosed(found, node, report(blockDiagnostics["unclosed-one-line-alternator"]), ctx);
    }
    return insideOpenRepeat;
  }
  if (isOneLineConditional(node)) {
    if (oneLineConditionalLeftOpen(node, ctx) && !luauReportsAt(node, ctx)) {
      pushUnclosed(found, node, unclosedOneLineConditional(node, ctx), ctx);
    }
    return insideOpenRepeat;
  }
  const block = asBlock(node);
  if (block) {
    if (
      !endKeywordOf(node) &&
      (block.bounded || findChildByName(node, `${node.name}_end`)) &&
      !closedBeforeOuterCloser(node, OWNS_END, chunk) &&
      !luauReportsAt(block.header, ctx)
    ) {
      pushUnclosed(found, block.header, block.bounded ? unclosedOnLineReport(block.kind) : unclosedBlockReport(block), ctx);
    }
    return insideOpenRepeat;
  }
  if (isUnclosedRepeat(node, insideOpenRepeat, cutOff, chunk)) {
    if (!luauReportsAt(node, ctx)) {
      const unclosed = BOUNDED_BLOCKS.has(node.name) ? "unclosed-repeat-loop-on-line" : "unclosed-repeat-loop";
      pushUnclosed(found, node, report(blockDiagnostics[unclosed]), ctx);
    }
    return true;
  }
  return insideOpenRepeat;
}

export function validateBlockEnds(
  chunk: SyntaxNode,
  ctx: LowerContext,
  skip?: (node: GrammarSyntaxNode<SparkdownNodeName>) => boolean,
): InkDiagnostic[] {
  const found: InkDiagnostic[] = [];
  const cutOff = new Set(
    openChain(chunk)
      .filter((block) => block.closer === "until")
      .map((block) => block.header.from),
  );
  const visit = (node: SyntaxNode, insideOpenRepeat: boolean) => {
    if (skip?.(node as GrammarSyntaxNode<SparkdownNodeName>)) return;
    const openRepeat = checkBlockEndNode(node, insideOpenRepeat, cutOff, chunk, ctx, found);
    for (let child = node.firstChild; child; child = child.nextSibling) {
      visit(child, openRepeat);
    }
  };
  visit(chunk, false);
  return found;
}

export function holdsCheckedBlock(node: GrammarSyntaxNode<SparkdownNodeName>): boolean {
  if (
    END_BLOCKS[node.name] ||
    REPEAT_LOOPS.has(node.name) ||
    node.name === ONE_LINE_SEQUENTIAL ||
    isOneLineConditional(node)
  ) {
    return true;
  }
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (holdsCheckedBlock(child as GrammarSyntaxNode<SparkdownNodeName>)) return true;
  }
  return false;
}

export function validateBlockStructure(
  node: GrammarSyntaxNode<SparkdownNodeName>,
  ctx: LowerContext,
): InkDiagnostic[] {
  const header = BRACE_HEADERS[node.name];
  const keywordNode = ownKeywordNode(node);
  if (!header || !keywordNode) return [];
  const keyword = ctx.read(keywordNode.from, keywordNode.to);
  const form = `${keyword} ${header}`;
  const headerLine = lineTextSpan(node.from, node.to, ctx);
  if (!headerLine) return [];
  const onHeaderLine = makeSource(headerLine.from, headerLine.to, ctx);
  const unnamedParent = parentWordWithoutName(node, headerLine.to, (from, to) => ctx.read(from, to));
  if (unnamedParent) {
    return [
      {
        report: report(parentDiagnostics["missing-parent-name"], missingParentValues(node, keyword)),
        source: makeSource(unnamedParent.from, unnamedParent.to, ctx),
      },
    ];
  }
  const braceBody = keywordBraceBody(node);
  const skipped = skippedHeaderToken(node, headerLine.to);
  const readable = skipped && lineTextSpan(node.from, skipped.from, ctx);
  if (readable) {
    return [
      {
        report: report(diagnostics["unread-element-header"], { keyword, header: readable.text, form }),
        source: makeSource(readable.from, readable.to, ctx),
      },
    ];
  }
  if (!braceBody) {
    if (!getDescendent("LuauDefineName", node)) return [];
    return [{ report: report(diagnostics["unbraced-element-body"], { keyword }), source: onHeaderLine }];
  }
  const found: InkDiagnostic[] = [];
  const open = blockOpenBrace(braceBody);
  if (open && ctx.lineNumber(open.from) !== ctx.lineNumber(headerLine.from)) {
    found.push({
      report: report(diagnostics["element-brace-on-later-line"], { keyword, form }),
      source: makeSource(open.from, open.to, ctx),
    });
  }
  if (!blockIsClosed(braceBody)) found.push({ report: report(diagnostics["unclosed-element-body"], { keyword }), source: onHeaderLine });
  return found;
}
