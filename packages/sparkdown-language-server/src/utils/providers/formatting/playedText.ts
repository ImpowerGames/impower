import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { nodeNameSet } from "@impower/sparkdown/src/compiler/syntax";
import { SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { type SyntaxNode, Tree } from "@lezer/common";
import { COMMENT_NODE_REGEX, insideNode } from "./nodeReads";

export const PLAYED_BLANK_REGEX = /[^\S \t\r\n]/;

export const DISPLAY_BLOCKS = nodeNameSet([
  "BlockTitle",
  "BlockHeading",
  "BlockTransitional",
  "BlockWrite",
  "BlockDialogue",
  "BlockAction",
] as SparkdownNodeName[]);

export const DISPLAY_TEXT = nodeNameSet([
  "BlockTitle_content",
  "BlockHeading_content",
  "BlockTransitional_content",
  "BlockWrite_content",
  "BlockDialogue_content",
  "BlockAction_content",
  "InlineTitle_content",
  "InlineHeading_content",
  "InlineTransitional_content",
  "InlineWrite_content",
  "InlineDialogue_content",
  "InlineAction_content",
  "ImplicitAction_content",
  "Choice_content",
  "ChoiceSuppression_content",
] as SparkdownNodeName[]);

export const TEXTLESS_NODE_REGEX =
  /^Luau|^Divert_content$|Command_(?:begin|content)$|^(?:Block|Inline)[A-Z][a-z]+_begin$|Comment$/;

function isDisplayText(document: SparkdownDocument, tree: Tree, pos: number): boolean {
  for (let node: SyntaxNode | null = tree.resolveInner(pos, 1); node; node = node.parent) {
    if (COMMENT_NODE_REGEX.test(node.name) && !document.read(node.from, pos).trim()) continue;
    if (DISPLAY_TEXT.has(node.name)) return true;
    if (TEXTLESS_NODE_REGEX.test(node.name)) return false;
  }
  return false;
}

function displayBlockOf(inner: SyntaxNode | null | undefined): SyntaxNode | undefined {
  for (let node = inner; node; node = node.parent) {
    if (DISPLAY_BLOCKS.has(node.name)) return node;
    if (TEXTLESS_NODE_REGEX.test(node.name)) return undefined;
  }
  return undefined;
}

export function displayBlockAround(tree: Tree, pos: number): SyntaxNode | undefined {
  return displayBlockOf(tree.resolveInner(pos, 1));
}

function commentEndingAt(tree: Tree, pos: number): SyntaxNode | undefined {
  let comment: SyntaxNode | undefined;
  for (let node: SyntaxNode | null = tree.resolveInner(pos, -1); node; node = node.parent) {
    if (COMMENT_NODE_REGEX.test(node.name)) comment = node;
  }
  return comment;
}

function followsOnlyComments(document: SparkdownDocument, tree: Tree, pos: number): boolean {
  let start = pos;
  for (;;) {
    const lineStart = document.offsetAt({ line: document.positionAt(start).line, character: 0 });
    const before = document.read(lineStart, start);
    if (!before.trim()) return start < pos && !PLAYED_BLANK_REGEX.test(before);
    const comment = commentEndingAt(tree, lineStart + before.trimEnd().length);
    if (!comment) return false;
    start = comment.from;
  }
}

export function endsBlockAfterComment(document: SparkdownDocument, tree: Tree, line: number): boolean {
  if (line === 0 || displayBlockAround(tree, document.offsetAt({ line, character: 0 }))) return false;
  const textBefore = document.getLineText(line - 1).trimEnd();
  const end = document.offsetAt({ line: line - 1, character: textBefore.length });
  return !!displayBlockOf(commentEndingAt(tree, end)?.parent) && followsOnlyComments(document, tree, end);
}

export function playedBlanksEnd(document: SparkdownDocument, tree: Tree, from: number, to: number): number {
  const blanks = document.read(from, to);
  if (!PLAYED_BLANK_REGEX.test(blanks) || !isDisplayText(document, tree, from) || followsOnlyComments(document, tree, from)) {
    return from;
  }
  return from + blanks.search(/[ \t\r\n]*$/);
}

export function lineTextStart(document: SparkdownDocument, tree: Tree | undefined, line: number): number {
  const text = document.getLineText(line);
  const start = text.search(/[^ \t\r\n]/);
  if (tree && start >= 0 && PLAYED_BLANK_REGEX.test(text[start]!)) {
    const lineStart = document.offsetAt({ line, character: 0 });
    const opensWithGlue = insideNode(tree, lineStart + text.search(/\S|$/) + 1, /^LeadingGlue$/);
    if (opensWithGlue || isDisplayText(document, tree, lineStart + start)) return start;
  }
  return text.search(/[\S\uFEFF]/);
}

export function isPlayedText(document: SparkdownDocument, tree: Tree | undefined, from: number, to: number): boolean {
  return !!tree && PLAYED_BLANK_REGEX.test(document.read(from, to)) && isDisplayText(document, tree, from);
}

export const isBlankLine = (document: SparkdownDocument, tree: Tree | undefined, line: number): boolean =>
  lineTextStart(document, tree, line) < 0;
