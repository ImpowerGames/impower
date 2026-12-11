import { type SyntaxNode } from "@lezer/common";
import { carryDirective, compileTag, type DisplayRun } from "../../../display/displayRuns";
import { markTags } from "../../../display/shorthandTags";
import { nodeNameSet } from "../../utils/nodeNameSet";
import { readDirectiveNode } from "../../utils/readDirective";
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

const DIRECTIVE_NODES: ReadonlySet<string> = new Set(["ImageCommand", "AudioCommand"]);

export type RunPiece = string | DisplayRun;

export interface RunCode {
  at: number;
  run: DisplayRun;
  closes: boolean;
  depth: number;
  textFrom?: number;
}

export interface DisplayRunCodes {
  codes: RunCode[];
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

export function directiveRun(node: SyntaxNode, ctx: SourceReader): DisplayRun | undefined {
  const reading = readDirectiveNode(node, (from, to) => ctx.read(from, to));
  return reading ? { kind: "directive", directive: carryDirective(reading) } : undefined;
}

export function isDirectiveNode(node: SyntaxNode): boolean {
  return DIRECTIVE_NODES.has(node.name);
}

const DIRECTIVE_END_MARKS: ReadonlySet<string> = new Set(["ImageEndMark", "AudioEndMark"]);

const directiveEnd = (node: SyntaxNode): number => {
  let end = node.to;
  const cursor = node.cursor();
  while (cursor.next() && cursor.from < node.to) {
    if (DIRECTIVE_END_MARKS.has(cursor.name)) end = cursor.to;
  }
  return end;
};

export function collectDisplayRuns(
  root: SyntaxNode,
  from: number,
  to: number,
  ctx: SourceReader,
  isOpaque: (node: SyntaxNode) => boolean = () => false,
): DisplayRunCodes {
  const codes: RunCode[] = [];
  const marks: { from: number; to: number }[] = [];
  const hide = (start: number, end: number) => {
    const clipped = { from: Math.max(start, from), to: Math.min(end, to) };
    if (clipped.from < clipped.to) marks.push(clipped);
  };
  const visit = (node: SyntaxNode, depth: number): void => {
    if (node.to <= from || node.from >= to) return;
    if (node !== root && isOpaque(node)) return;
    if (DIRECTIVE_NODES.has(node.name) && node.from >= from && node.to <= to) {
      hide(node.from, directiveEnd(node));
      const run = directiveRun(node, ctx);
      if (run) codes.push({ at: node.from, run, closes: false, depth });
      return;
    }
    if (node.name === "TextCommand" && node.from >= from && node.to <= to) {
      hide(node.from, node.to);
      const content = ctx.read(node.from + 1, node.to - 1);
      // value-level: an unknown tag's isolated written content, whose escapes are read as text
      const tag = compileTag(content) ?? { name: content.replace(/\\(.?)/gsu, "$1") };
      codes.push({ at: node.from, run: { kind: "tag", tag }, closes: false, depth });
      return;
    }
    if (SPAN_NODES.has(node.name)) {
      const begin = spanMark(node, "SpanOpenMark");
      const end = spanMark(node, "SpanCloseMark");
      if (begin) {
        const contentFrom = Math.max(begin.to, from);
        const contentTo = Math.min(end?.from ?? node.to, to);
        if (RAW_SPANS.has(node.name)) {
          hide(node.from, node.to);
          if (contentFrom < contentTo) {
            codes.push({
              at: Math.max(node.from, from),
              run: { kind: "raw", text: ctx.read(contentFrom, contentTo) },
              closes: false,
              depth,
              textFrom: contentFrom,
            });
          }
          return;
        }
        hide(node.from, begin.to);
        if (end) hide(end.from, node.to);
        const tags = markTags(ctx.read(begin.from, begin.to));
        const open = tags && compileTag(tags.open);
        const close = tags && compileTag(tags.close);
        if (open && close && contentFrom < contentTo) {
          codes.push({ at: contentFrom, run: { kind: "tag", tag: open }, closes: false, depth });
          codes.push({ at: contentTo, run: { kind: "tag", tag: close }, closes: true, depth });
          depth += 1;
        }
      }
    }
    for (let child = node.firstChild; child; child = child.nextSibling) {
      visit(child, depth);
    }
  };
  visit(root, 0);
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

export interface RunCursor {
  code: number;
  mark: number;
}

export function appendPiece(pieces: RunPiece[], piece: RunPiece): void {
  if (typeof piece === "string") {
    if (!piece) return;
    const last = pieces.length - 1;
    if (typeof pieces[last] === "string") {
      pieces[last] += piece;
      return;
    }
  }
  pieces.push(piece);
}

export function writeRunRange(
  { codes, marks }: DisplayRunCodes,
  from: number,
  to: number,
  ctx: SourceReader,
  cursor: RunCursor = { code: 0, mark: 0 },
  positions?: number[],
): RunPiece[] {
  const pieces: RunPiece[] = [];
  let pos = from;
  const writeCode = (code: RunCode) => {
    pieces.push(code.run);
    if (positions && code.run.kind === "raw") {
      for (let index = 0; index < code.run.text.length; index++) positions.push((code.textFrom ?? -1) + index);
    }
  };
  while (pos < to) {
    while (cursor.code < codes.length && codes[cursor.code]!.at <= pos) {
      writeCode(codes[cursor.code++]!);
    }
    while (cursor.mark < marks.length && marks[cursor.mark]!.to <= pos) {
      cursor.mark++;
    }
    const hidden = marks[cursor.mark];
    if (hidden && hidden.from <= pos) {
      pos = hidden.to;
      continue;
    }
    const next = Math.min(to, codes[cursor.code]?.at ?? to, hidden?.from ?? to);
    appendPiece(pieces, ctx.read(pos, next));
    for (let index = pos; positions && index < next; index++) positions.push(index);
    pos = next;
  }
  while (cursor.code < codes.length && codes[cursor.code]!.at <= to) {
    writeCode(codes[cursor.code++]!);
  }
  return pieces;
}

export function readDisplayRuns(
  root: SyntaxNode,
  from: number,
  to: number,
  ctx: SourceReader,
): RunPiece[] {
  return writeRunRange(collectDisplayRuns(root, from, to, ctx), from, to, ctx);
}

export function piecesText(pieces: readonly RunPiece[]): string {
  return pieces.map((piece) => (typeof piece === "string" ? piece : piece.kind === "raw" ? piece.text : "")).join("");
}
