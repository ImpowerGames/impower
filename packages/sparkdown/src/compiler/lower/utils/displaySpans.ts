import { type SyntaxNode } from "@lezer/common";
import { SPAN_CLOSE, spanOpen, tagCode } from "../../../display/displayStyle";
import { markTags } from "../../../display/shorthandTags";
import { nodeNameSet } from "../../utils/nodeNameSet";
import type { SparkdownNodeName } from "../../types/SparkdownNodeName";
import type { LowerContext } from "../context";

type SourceReader = Pick<LowerContext, "read">;

const SPAN_NAMES = [
  "Bold",
  "Italic",
  "Underline",
  "Strikethrough",
  "Centered",
  "EmphasisTilde",
  "EmphasisColon",
  "Raw",
] as const;

const SPAN_NODES: ReadonlySet<string> = nodeNameSet(
  SPAN_NAMES.flatMap((span) => [
    span,
    `ChoiceStart${span}`,
    `ChoiceOnly${span}`,
    `ChoiceInner${span}`,
    ...(span === "Raw" ? [] : [`Arm${span}`, `GluedArm${span}`]),
  ]) as SparkdownNodeName[],
);

const RAW_SPANS: ReadonlySet<string> = nodeNameSet([
  "Raw",
  "ChoiceStartRaw",
  "ChoiceOnlyRaw",
  "ChoiceInnerRaw",
]);

const spanCodes = (mark: string): { open: string; close: string } => {
  const tags = markTags(mark);
  return tags
    ? { open: tagCode(tags.open), close: tagCode(tags.close) }
    : { open: spanOpen(mark), close: SPAN_CLOSE };
};

const LITERAL_BRACKETS: ReadonlySet<string> = new Set(["(", "["]);

export interface SpanCode {
  at: number;
  code: string;
  closes: boolean;
  depth: number;
}

export interface DisplaySpans {
  codes: SpanCode[];
  marks: { from: number; to: number }[];
}

const spanMark = (
  span: SyntaxNode,
  name: "SpanOpenMark" | "SpanCloseMark",
): SyntaxNode | null => {
  const edge = name === "SpanOpenMark" ? "from" : "to";
  const search = (parent: SyntaxNode): SyntaxNode | null => {
    for (
      let child = edge === "from" ? parent.firstChild : parent.lastChild;
      child && child[edge] === span[edge];
      child = edge === "from" ? child.nextSibling : child.prevSibling
    ) {
      if (child.name === name) return child;
      if (SPAN_NODES.has(child.name)) continue;
      const mark = search(child);
      if (mark) return mark;
    }
    return null;
  };
  return search(span);
};

export function spanTags(node: SyntaxNode, ctx: SourceReader): { open: string; close: string } | undefined {
  if (!SPAN_NODES.has(node.name)) return undefined;
  const begin = spanMark(node, "SpanOpenMark");
  return begin ? markTags(ctx.read(begin.from, begin.to)) : undefined;
}

export function collectDisplaySpans(
  root: SyntaxNode,
  from: number,
  to: number,
  ctx: SourceReader,
  isOpaque: (node: SyntaxNode) => boolean = () => false,
  escapeLiteralOpeners = false,
): DisplaySpans {
  const codes: SpanCode[] = [];
  const marks: { from: number; to: number }[] = [];
  const hide = (start: number, end: number) => {
    const clipped = { from: Math.max(start, from), to: Math.min(end, to) };
    if (clipped.from < clipped.to) marks.push(clipped);
  };
  const visit = (node: SyntaxNode, depth: number, raw: boolean): void => {
    if (node.to <= from || node.from >= to) return;
    if (node !== root && isOpaque(node)) return;
    if (
      escapeLiteralOpeners &&
      !raw &&
      node.name === "Punctuation" &&
      node.from >= from &&
      // value-level: the one character a Punctuation node holds
      LITERAL_BRACKETS.has(ctx.read(node.from, node.to))
    ) {
      codes.push({ at: node.from, code: "\\", closes: false, depth });
      return;
    }
    if (node.name === "LiteralDirectiveOpener") {
      if (!escapeLiteralOpeners) return;
      for (let at = Math.max(node.from, from); at < Math.min(node.to, to); at += 1) {
        codes.push({ at, code: "\\", closes: false, depth });
      }
      return;
    }
    if (node.name === "TextCommand" && node.from >= from && node.to <= to) {
      hide(node.from, node.to);
      codes.push({
        at: node.from,
        code: tagCode(ctx.read(node.from + 1, node.to - 1)),
        closes: false,
        depth,
      });
      return;
    }
    let childDepth = depth;
    if (SPAN_NODES.has(node.name)) {
      const begin = spanMark(node, "SpanOpenMark");
      const end = spanMark(node, "SpanCloseMark");
      if (begin) {
        hide(node.from, begin.to);
        if (end) hide(end.from, node.to);
        const contentFrom = Math.max(begin.to, from);
        const contentTo = Math.min(end?.from ?? node.to, to);
        const { open, close } = spanCodes(ctx.read(begin.from, begin.to));
        if (contentFrom < contentTo) {
          codes.push({ at: contentFrom, code: open, closes: false, depth });
          codes.push({ at: contentTo, code: close, closes: true, depth });
          childDepth = depth + 1;
        }
      }
    }
    const childRaw = raw || RAW_SPANS.has(node.name);
    let child = node.firstChild;
    while (child) {
      visit(child, childDepth, childRaw);
      child = child.nextSibling;
    }
  };
  visit(root, 0, RAW_SPANS.has(root.name));
  codes.sort((a, b) =>
    a.at !== b.at
      ? a.at - b.at
      : a.closes !== b.closes
        ? a.closes
          ? -1
          : 1
        : a.closes
          ? b.depth - a.depth
          : a.depth - b.depth,
  );
  marks.sort((a, b) => a.from - b.from);
  return { codes, marks };
}

export interface StyledCursor {
  code: number;
  mark: number;
}

export function writeStyledRange(
  { codes, marks }: DisplaySpans,
  from: number,
  to: number,
  ctx: SourceReader,
  cursor: StyledCursor = { code: 0, mark: 0 },
  positions?: number[],
): string {
  let out = "";
  let pos = from;
  const writeCode = (code: string) => {
    out += code;
    for (let index = 0; positions && index < code.length; index++) positions.push(-1);
  };
  while (pos < to) {
    while (cursor.code < codes.length && codes[cursor.code]!.at <= pos) {
      writeCode(codes[cursor.code++]!.code);
    }
    while (cursor.mark < marks.length && marks[cursor.mark]!.to <= pos) {
      cursor.mark++;
    }
    const hidden = marks[cursor.mark];
    if (hidden && hidden.from <= pos) {
      pos = hidden.to;
      continue;
    }
    const next = Math.min(
      to,
      codes[cursor.code]?.at ?? to,
      hidden?.from ?? to,
    );
    out += ctx.read(pos, next);
    for (let index = pos; positions && index < next; index++) positions.push(index);
    pos = next;
  }
  while (cursor.code < codes.length && codes[cursor.code]!.at <= to) {
    writeCode(codes[cursor.code++]!.code);
  }
  return out;
}

export function readStyledSource(
  root: SyntaxNode,
  from: number,
  to: number,
  ctx: SourceReader,
  escapeLiteralOpeners = false,
): string {
  return writeStyledRange(collectDisplaySpans(root, from, to, ctx, undefined, escapeLiteralOpeners), from, to, ctx);
}
