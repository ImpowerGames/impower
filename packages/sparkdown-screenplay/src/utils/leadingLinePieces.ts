import type { SyntaxNode, SyntaxNodeRef } from "@lezer/common";
import { isControlledTextDirective } from "@impower/sparkdown/src/compiler/syntax";

const LINE_PIECE = "LuauInterpolatedStringExpression";

const LINE_BODIES = new Set([
  "ActionLineEnd_content",
  "BlockActionLineContinue_content",
  "BlockLineContinue_content",
  "LineEnd_content",
]);

const LINE_COMMENTS = new Set(["SparkdownBlockComment", "SparkdownBlockCommentOnLine"]);

const IGNORED_STANDALONE_NODES = new Set([
  "Whitespace",
  "Space",
  "OptionalWhitespace",
  "ExtraWhitespace",
  "RequiredWhitespace",
  "TextCommand",
  "ImageCommand",
  "AudioCommand",
  "Annotation",
  "SparkdownInlineComment",
  "SparkdownBlockComment",
  "SparkdownBlockCommentOnLine",
]);

const opensLine = (node: SyntaxNode) => node.name.endsWith("_begin") || LINE_COMMENTS.has(node.name);

const closesLine = (node: SyntaxNode) =>
  node.name.endsWith("_end") || LINE_COMMENTS.has(node.name);

const LINE_BOUNDARY_NODES = new Set(["Break", "BreakLeadingGlue", "Carry", "Chain"]);

const opensStandaloneParenthetical = (node: SyntaxNode) =>
  opensLine(node) || IGNORED_STANDALONE_NODES.has(node.name);

const closesStandaloneParenthetical = (node: SyntaxNode) =>
  closesLine(node) || IGNORED_STANDALONE_NODES.has(node.name) || node.name === "EndOfLine";

const startsWithPiecesOnly = (node: SyntaxNode): boolean => {
  for (let before = node.prevSibling; before; before = before.prevSibling) {
    if (before.name !== LINE_PIECE && !opensLine(before)) return false;
  }
  return true;
};

const endsLine = (node: SyntaxNode): boolean => {
  for (let after = node.nextSibling; after; after = after.nextSibling) {
    if (!closesLine(after)) return false;
  }
  return true;
};

const isLinePieceWords = (node: SyntaxNode): boolean =>
  LINE_BODIES.has(node.parent?.name ?? "") && endsLine(node) && startsWithPiecesOnly(node);

export const isLineWords = (node: SyntaxNodeRef): boolean =>
  node.name === "TextChunk" || (node.name === LINE_PIECE && isLinePieceWords(node.node));

export const printedLineStart = (node: SyntaxNode): number => {
  if (!LINE_BODIES.has(node.parent?.name ?? "") || !startsWithPiecesOnly(node)) return node.from;
  let start = node.from;
  for (let before = node.prevSibling; before; before = before.prevSibling) {
    if (before.name === LINE_PIECE) start = before.from;
  }
  return start;
};

const isStandaloneWrapper = (name: string): boolean =>
  name === "TextChunk" ||
  name === "TextChunk_begin" ||
  name === "TextChunk_content" ||
  name === "TextChunk_end";

export const isStandaloneBareParenthetical = (node: SyntaxNode): boolean => {
  if (node.name !== "TextChunk") return false;
  if (LINE_BODIES.has(node.parent?.name ?? "")) {
    for (let before = node.prevSibling; before; before = before.prevSibling) {
      if (LINE_BOUNDARY_NODES.has(before.name)) break;
      if (!opensStandaloneParenthetical(before)) return false;
    }
    for (let after = node.nextSibling; after; after = after.nextSibling) {
      if (LINE_BOUNDARY_NODES.has(after.name)) break;
      if (!closesStandaloneParenthetical(after)) return false;
    }
  }
  let bareCount = 0;
  const walk = (parent: SyntaxNode): boolean => {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (child.from === child.to) continue;
      if (IGNORED_STANDALONE_NODES.has(child.name)) continue;
      if (child.name === "TextDirective") {
        if (isControlledTextDirective(child)) continue;
        bareCount += 1;
        if (bareCount > 1) return false;
        continue;
      }
      if (isStandaloneWrapper(child.name)) {
        if (!walk(child)) return false;
        continue;
      }
      return false;
    }
    return true;
  };
  return walk(node) && bareCount === 1;
};
