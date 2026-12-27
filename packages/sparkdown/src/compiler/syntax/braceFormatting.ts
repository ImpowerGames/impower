import type { SyntaxNode } from "@lezer/common";
import { keywordBraceBody, STRUCT_KEYWORD_BLOCK_NAMES } from "./braceBlocks";
import { defineBody } from "./defineSyntax";
import { nodeNameSet } from "./ruleNames";
import { ALL_INLINE_ALTERNATOR_NAMES, isInsideOneLineAlternator } from "./alternators";
import GRAMMAR_DEFINITION from "../../../language/sparkdown.language-grammar.json";

export interface BraceSpacingMark {
  type: "keyword_separator" | "extra";
  from: number;
  to: number;
}

type Read = (from: number, to: number) => string;

const BLOCK_NAMES = nodeNameSet([
  "LuauSparkleElementBlock",
  "LuauSparkleBraceBody",
  "LuauSparkleSlotList",
  "LuauDefineBody",
  "LuauDefineBlock",
]);

const HANDLER_CLOSURE = "LuauSparkleHandlerClosure";

const BRACE_LINE_NAMES = nodeNameSet([
  "LuauSparkleBraceBody",
]);

const isBlank = (c: string) => c === " " || c === "\t";
const isLineBreak = (c: string) => c === "\n" || c === "\r" || c === "";

function blankRunStart(pos: number, read: Read): number {
  let from = pos;
  while (from > 0 && isBlank(read(from - 1, from))) from -= 1;
  return from;
}

function blankRunEnd(pos: number, read: Read): number {
  let to = pos;
  while (isBlank(read(to, to + 1))) to += 1;
  return to;
}

function startsLine(pos: number, read: Read): boolean {
  const from = blankRunStart(pos, read);
  return from === 0 || isLineBreak(read(from - 1, from));
}

function isInsideBraceLine(node: SyntaxNode): boolean {
  for (let p = node.parent; p; p = p.parent) {
    if (BRACE_LINE_NAMES.has(p.name)) return true;
  }
  return false;
}

function innerSpacing(
  open: number,
  close: number,
  read: Read,
  marks: BraceSpacingMark[],
) {
  const inside = read(open + 1, close);
  if (/[\r\n]/.test(inside)) return;
  if (!inside.trim()) {
    if (inside) marks.push({ type: "extra", from: open + 1, to: close });
    return;
  }
  marks.push(
    {
      type: "keyword_separator",
      from: open + 1,
      to: blankRunEnd(open + 1, read),
    },
    {
      type: "keyword_separator",
      from: blankRunStart(close, read),
      to: close,
    },
  );
}

function spacingBeforeBlock(open: number, read: Read, marks: BraceSpacingMark[]) {
  if (startsLine(open, read)) return;
  const gapFrom = blankRunStart(open, read);
  const before = read(gapFrom - 1, gapFrom);
  if (before === "=") {
    marks.push({ type: "keyword_separator", from: gapFrom, to: open });
    const eq = gapFrom - 1;
    if (!startsLine(eq, read)) {
      marks.push({
        type: "keyword_separator",
        from: blankRunStart(eq, read),
        to: eq,
      });
    }
    return;
  }
  if ("{[(;,".includes(before)) return;
  marks.push({ type: "keyword_separator", from: gapFrom, to: open });
}

function spacingAroundSeparator(
  node: SyntaxNode,
  read: Read,
  marks: BraceSpacingMark[],
) {
  if (read(node.from, node.from + 1) !== ";") return;
  const from = blankRunStart(node.from, read);
  if (
    from < node.from &&
    !startsLine(node.from, read) &&
    read(from - 1, from) !== "{"
  ) {
    marks.push({ type: "extra", from, to: node.from });
  }
  const after = node.from + 1;
  const to = blankRunEnd(after, read);
  if (!isLineBreak(read(to, to + 1))) {
    marks.push({ type: "keyword_separator", from: after, to });
  }
}

function spacingAroundBar(
  bar: SyntaxNode,
  read: Read,
  marks: BraceSpacingMark[],
) {
  const from = blankRunStart(bar.from, read);
  if (!startsLine(bar.from, read) && read(from - 1, from) !== "{") {
    marks.push({ type: "keyword_separator", from, to: bar.from });
  }
  const to = blankRunEnd(bar.to, read);
  const after = read(to, to + 1);
  if (!isLineBreak(after) && after !== "}") {
    marks.push({ type: "keyword_separator", from: bar.to, to });
  }
}

export function braceBodySpacing(
  node: SyntaxNode,
  read: Read,
): BraceSpacingMark[] {
  const marks: BraceSpacingMark[] = [];
  if (BLOCK_NAMES.has(node.name)) {
    if (read(node.from, node.from + 1) !== "{") return marks;
    spacingBeforeBlock(node.from, read, marks);
    const close = closingBrace(node, read);
    if (close != null) innerSpacing(node.from, close, read, marks);
  } else if (node.name === HANDLER_CLOSURE) {
    if (read(node.from, node.from + 1) !== "{") return marks;
    if (!isInsideBraceLine(node)) return marks;
    const close = closingBrace(node, read);
    if (close != null) innerSpacing(node.from, close, read, marks);
  } else if (node.name === "LuauSparkleSlotListBar") {
    spacingAroundBar(node, read, marks);
  } else if (node.name === "LuauStructBlockSeparator") {
    spacingAroundSeparator(node, read, marks);
  }
  return marks;
}

export function precedesKeywordBraceBody(node: SyntaxNode): boolean {
  for (let p = node.parent; p; p = p.parent) {
    if (STRUCT_KEYWORD_BLOCK_NAMES.has(p.name)) {
      return keywordBraceBody(p)?.from === node.to;
    }
    if (p.name === "LuauDefineBlockAssignment") {
      return p.getChild("LuauDefineBlockAssignment_content")?.getChild("LuauDefineBlock")?.from === node.to;
    }
    if (p.name === "LuauDefine") {
      return defineBody(p)?.from === node.to;
    }
  }
  return false;
}

export function isInDefineParenKey(node: SyntaxNode): boolean {
  for (let p = node.parent; p; p = p.parent) {
    if (p.name === "LuauDefineParenKeyText") return true;
    if (BRACE_LINE_NAMES.has(p.name)) return false;
  }
  return false;
}

export function isSpacedBraceEdge(node: SyntaxNode, read: Read): boolean {
  if (
    node.from === node.to &&
    (blankRunStart(node.from, read) < node.from || blankRunEnd(node.to, read) > node.to)
  ) {
    return false;
  }
  for (let p = node.parent; p; p = p.parent) {
    const spaced =
      BLOCK_NAMES.has(p.name) ||
      (p.name === HANDLER_CLOSURE && isInsideBraceLine(p));
    if (!spaced) {
      if (BRACE_LINE_NAMES.has(p.name)) return false;
      continue;
    }
    if (read(p.from, p.from + 1) !== "{") return false;
    const close = closingBrace(p, read);
    if (close == null) return false;
    const atEdge =
      blankRunStart(node.from, read) === p.from + 1 ||
      blankRunEnd(node.to, read) === close;
    if (!atEdge) return false;
    const inside = read(p.from + 1, close);
    return !/[\r\n]/.test(inside) && inside.trim() !== "";
  }
  return false;
}

const PAREN_VALUE_ENDS = nodeNameSet([
  "LuauSparkleEventParenAttribute_end",
  "LuauSparklePropParenAttribute_end",
]);

export function endsParenValue(node: SyntaxNode): boolean {
  for (let p = node.parent; p; p = p.parent) {
    if (PAREN_VALUE_ENDS.has(p.name)) return true;
    if (BRACE_LINE_NAMES.has(p.name)) return false;
  }
  return false;
}

export function keepsSpaceBeforeClass(node: SyntaxNode): boolean {
  const next = node.nextSibling;
  if (next?.name !== "LuauSparkleElementClass") return false;
  let parts: SyntaxNode | null = node.parent;
  while (parts && parts.name !== "LuauSparkleElementParts") {
    parts = parts.parent;
  }
  if (!parts) return false;
  const prev = node.prevSibling;
  if (prev) return prev.name !== "LuauSparkleElementClass";
  const content = parts.parent;
  if (parts.prevSibling || content?.name !== "LuauSparkleElement_content") {
    return true;
  }
  const begin = content.prevSibling;
  if (begin?.name !== "LuauSparkleElement_begin" || begin.to !== node.from) {
    return true;
  }
  const name = begin.firstChild;
  return !name || name.to !== begin.to;
}

const SPACED_TABLE_NAMES = nodeNameSet(["LuauTable", "LuauTypeTableStruct"]);

export function closingBrace(
  node: SyntaxNode,
  read: (from: number, to: number) => string,
): number | null {
  for (let child = node.lastChild; child; child = child.prevSibling) {
    if (child.name === `${node.name}_end`) {
      return read(child.from, child.from + 1) === "}" ? child.from : null;
    }
  }
  return null;
}

function isSpacedTable(
  node: SyntaxNode,
  read: (from: number, to: number) => string,
): boolean {
  return (
    SPACED_TABLE_NAMES.has(node.name) &&
    read(node.from, node.from + 1) === "{" &&
    !isInsideOneLineAlternator(node, read, ALL_INLINE_ALTERNATOR_NAMES)
  );
}

export function oneLineTableBraces(
  node: SyntaxNode,
  read: (from: number, to: number) => string,
): { open: number; close: number } | null {
  if (!isSpacedTable(node, read)) return null;
  const close = closingBrace(node, read);
  if (close == null) return null;
  const inside = read(node.from + 1, close);
  if (!inside.trim() || /[\r\n]/.test(inside)) return null;
  return { open: node.from, close };
}

function isTableBrace(
  node: SyntaxNode,
  pos: number,
  read: (from: number, to: number) => string,
): boolean {
  for (
    let owner: SyntaxNode | null = node.resolveInner(pos, 1);
    owner;
    owner = owner.parent
  ) {
    if (SPACED_TABLE_NAMES.has(owner.name)) {
      return owner.from === pos || closingBrace(owner, read) === pos;
    }
  }
  return false;
}

export function tableOuterGaps(
  node: SyntaxNode,
  read: (from: number, to: number) => string,
): { before: number | null; after: number | null } {
  const gaps = { before: null as number | null, after: null as number | null };
  if (!isSpacedTable(node, read)) return gaps;
  let prev = node.from - 1;
  while (prev >= 0 && /[ \t]/.test(read(prev, prev + 1))) prev -= 1;
  if (prev >= 0 && read(prev, prev + 1) === "{" && !isTableBrace(node, prev, read)) {
    gaps.before = node.from;
  }
  const close = gaps.before == null ? null : closingBrace(node, read);
  if (close != null) {
    let next = close + 1;
    while (/[ \t]/.test(read(next, next + 1))) next += 1;
    if (read(next, next + 1) === "}" && !isTableBrace(node, next, read)) {
      gaps.after = close + 1;
    }
  }
  return gaps;
}

export const calculateIndent = (text: string): number => {
  let tabCount = 0;
  let spaceCount = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (c === "\t") {
      tabCount += 1;
    }
    if (c === " ") {
      spaceCount += 1;
    }
  }
  const indentUnit = GRAMMAR_DEFINITION.indentUnit;
  const spaceMultiplier = indentUnit?.[0] === " " ? 1 / indentUnit.length : 0;
  return tabCount + spaceCount * spaceMultiplier;
};
