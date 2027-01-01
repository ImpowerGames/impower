import { type SyntaxNode } from "@lezer/common";
import { markTags } from "../../../display/shorthandTags";
import { compileCandidateTag, compileDirective, compileTag, trimParts, type PrintedPart, type StoryPart } from "../../../display/storyParts";
import {
  classifyTextDirective,
  readDirectiveNode,
  resolveBareTextDirective,
} from "../../syntax/directives";
import { nodeNameSet } from "../../syntax/ruleNames";
import type { SparkdownNodeName } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import { blanksEndingLineAfterChainMark } from "./chainMarks";

type SourceReader = Pick<LowerContext, "read"> &
  Pick<Partial<LowerContext>, "layoutElementNames" | "textFallback"> & {
    readonly rawTextDirectives?: boolean;
  };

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
  SPAN_NAMES.flatMap((span) =>
    (span === "Raw" ? [span] : [span, `Nested${span}`]).flatMap((name) => [
      name,
      `ChoiceStart${name}`,
      `ChoiceOnly${name}`,
      `ChoiceInner${name}`,
      ...(span === "Raw" ? [] : [`Arm${name}`, `GluedArm${name}`, `StoryText${name}`]),
    ]),
  ) as SparkdownNodeName[],
);

const STORY_COMMENTS: ReadonlySet<string> = nodeNameSet(["SparkdownBlockComment", "SparkdownInlineComment"]);

const RAW_SPANS: ReadonlySet<string> = nodeNameSet([
  "Raw",
  "ChoiceStartRaw",
  "ChoiceOnlyRaw",
  "ChoiceInnerRaw",
]);

const DIRECTIVE_NODES: ReadonlySet<string> = new Set(["ImageCommand", "AudioCommand"]);

export type PartPiece = string | StoryPart;

export interface PartCode<P = StoryPart> {
  at: number;
  part: P;
  closes: boolean;
  depth: number;
  textFrom?: number;
  mark?: { from: number; to: number };
}

export interface StoryPartCodes<P = StoryPart> {
  codes: PartCode<P>[];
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

export function spanTags(
  node: SyntaxNode,
  ctx: SourceReader,
): { open: string; close: string } | undefined {
  if (!SPAN_NODES.has(node.name)) return undefined;
  const begin = spanMark(node, "SpanOpenMark");
  return begin ? markTags(ctx.read(begin.from, begin.to)) : undefined;
}

export function directivePart(node: SyntaxNode, ctx: SourceReader): StoryPart | undefined {
  const reading = readDirectiveNode(node, (from, to) => ctx.read(from, to));
  return reading ? { kind: "directive", directive: compileDirective(reading) } : undefined;
}

function textDirectivePart(
  node: SyntaxNode,
  ctx: SourceReader,
): { hide: boolean; part?: StoryPart } {
  if (ctx.rawTextDirectives) return { hide: false };
  const classified = classifyTextDirective(
    node,
    ctx.read,
    (name) => ctx.layoutElementNames?.has(name) ?? false,
  );
  if (!classified || classified.kind === "erase-with-body") {
    return { hide: false };
  }
  const bare = resolveBareTextDirective(
    classified,
    ctx.textFallback,
    (name) => ctx.layoutElementNames?.has(name) ?? false,
  );
  if (bare) {
    const rawParts: StoryPart[] = [];
    for (const piece of readStoryParts(node, bare.range.from, bare.range.to, ctx)) {
      rawParts.push(
        typeof piece === "string" ? { kind: "text", text: applyDisplayEscapes(piece) } : piece,
      );
    }
    const innerParts = trimParts(rawParts);
    if (innerParts.length === 0) return { hide: true };
    return {
      hide: true,
      part: {
        kind: "directive",
        directive: {
          kind: "text",
          control: "write",
          target: bare.target,
          assets: [],
          clauses: {},
          text: innerParts,
          ...(bare.declared ? {} : { inline: true as const }),
        },
      },
    };
  }
  if (classified.kind === "erase") {
    return {
      hide: true,
      part: {
        kind: "directive",
        directive: {
          kind: "text",
          control: "erase",
          target: classified.target!.text,
          assets: [],
          clauses: {},
        },
      },
    };
  }
  if (classified.kind === "empty-write" || !classified.body) {
    return { hide: true };
  }
  const innerParts: StoryPart[] = [];
  for (const piece of readStoryParts(node, classified.body.from, classified.body.to, ctx)) {
    innerParts.push(
      typeof piece === "string" ? { kind: "text", text: applyDisplayEscapes(piece) } : piece,
    );
  }
  return {
    hide: true,
    part: {
      kind: "directive",
      directive: {
        kind: "text",
        control: "write",
        target: classified.target!.text,
        assets: [],
        clauses: {},
        text: innerParts,
      },
    },
  };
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

interface SpanCollector {
  readonly from: number;
  readonly to: number;
  readonly ctx: SourceReader;
  readonly codes: PartCode[];
  readonly hide: (start: number, end: number) => void;
}

function collectSpanNode(
  node: SyntaxNode,
  depth: number,
  collector: SpanCollector,
): { descend: boolean; nextDepth: number } {
  const begin = spanMark(node, "SpanOpenMark");
  if (!begin) return { descend: true, nextDepth: depth };
  const end = spanMark(node, "SpanCloseMark");
  const contentFrom = Math.max(begin.to, collector.from);
  const contentTo = Math.min(end?.from ?? node.to, collector.to);
  if (RAW_SPANS.has(node.name)) {
    collector.hide(node.from, node.to);
    if (contentFrom < contentTo) {
      collector.codes.push({
        at: Math.max(node.from, collector.from),
        part: { kind: "raw", text: collector.ctx.read(contentFrom, contentTo) },
        closes: false,
        depth,
        textFrom: contentFrom,
      });
    }
    return { descend: false, nextDepth: depth };
  }
  collector.hide(node.from, begin.to);
  if (end) collector.hide(end.from, node.to);
  const tags = markTags(collector.ctx.read(begin.from, begin.to));
  const open = tags && compileTag(tags.open);
  const close = tags && compileTag(tags.close);
  if (open && close && contentFrom < contentTo) {
    collector.codes.push({ at: contentFrom, part: { kind: "tag", tag: open }, closes: false, depth, mark: begin });
    collector.codes.push({ at: contentTo, part: { kind: "tag", tag: close }, closes: true, depth, ...(end ? { mark: end } : {}) });
    return { descend: true, nextDepth: depth + 1 };
  }
  return { descend: true, nextDepth: depth };
}

export function collectStoryParts(
  root: SyntaxNode,
  from: number,
  to: number,
  ctx: SourceReader,
  isOpaque: (node: SyntaxNode) => boolean = () => false,
): StoryPartCodes {
  const codes: PartCode[] = [];
  const marks: { from: number; to: number }[] = [];
  const hide = (start: number, end: number) => {
    const clipped = { from: Math.max(start, from), to: Math.min(end, to) };
    if (clipped.from < clipped.to) marks.push(clipped);
  };
  const collector: SpanCollector = { from, to, ctx, codes, hide };
  const visit = (node: SyntaxNode, depth: number): void => {
    if (node.to <= from || node.from >= to) return;
    if (node !== root && isOpaque(node)) return;
    if (STORY_COMMENTS.has(node.name)) {
      hide(node.from, node.to);
      return;
    }
    if (node.name === "TextDirective" && node.from >= from && node.to <= to) {
      const resolved = textDirectivePart(node, ctx);
      if (resolved.hide) {
        hide(node.from, node.to);
        if (resolved.part) codes.push({ at: node.from, part: resolved.part, closes: false, depth });
        return;
      }
    }
    if (DIRECTIVE_NODES.has(node.name) && node.from >= from && node.to <= to) {
      hide(node.from, directiveEnd(node));
      const part = directivePart(node, ctx);
      if (part) codes.push({ at: node.from, part, closes: false, depth });
      return;
    }
    if (node.name === "TextCommand" && node.from >= from && node.to <= to) {
      hide(node.from, node.to);
      const content = ctx.read(node.from + 1, node.to - 1);
      const tag = compileTag(content) ?? compileCandidateTag(content) ?? { name: content };
      codes.push({ at: node.from, part: { kind: "tag", tag }, closes: false, depth });
      return;
    }
    const blanks = blanksEndingLineAfterChainMark(node, ctx.read);
    if (blanks) hide(blanks.from, blanks.to);
    let nextDepth = depth;
    if (SPAN_NODES.has(node.name)) {
      const span = collectSpanNode(node, depth, collector);
      if (!span.descend) return;
      nextDepth = span.nextDepth;
    }
    for (let child = node.firstChild; child; child = child.nextSibling) {
      visit(child, nextDepth);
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

export interface PartCursor {
  code: number;
  mark: number;
}

export function appendPiece<P>(pieces: (string | P)[], piece: string | P): void {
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

export function writePartRange<P extends PrintedPart = StoryPart>(
  { codes, marks }: StoryPartCodes<P>,
  from: number,
  to: number,
  ctx: SourceReader,
  cursor: PartCursor = { code: 0, mark: 0 },
  positions?: number[],
): (string | P)[] {
  const pieces: (string | P)[] = [];
  let pos = from;
  const writeCode = (code: PartCode<P>) => {
    pieces.push(code.part);
    if (positions && code.part.kind === "raw") {
      for (let index = 0; index < code.part.text.length; index++) {
        positions.push((code.textFrom ?? -1) + index);
      }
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

export function readStoryParts(
  root: SyntaxNode,
  from: number,
  to: number,
  ctx: SourceReader,
): PartPiece[] {
  return writePartRange(collectStoryParts(root, from, to, ctx), from, to, ctx);
}

export function applyDisplayEscapes(raw: string): string {
  // value-level: a text piece the grammar isolated, whose line endings this normalizes
  const input = raw.replace(/\r\n?/g, "\n");
  let out = "";
  let i = 0;
  while (i < input.length) {
    const c = input[i]!;
    if (c === "\\") {
      const next = input[i + 1];
      if (next === undefined) {
        out += "\\";
        i++;
      } else if (next === " " || next === "\t" || next === "\n") {
        out += "\n";
        i += 2;
        while (i < input.length && (input[i] === " " || input[i] === "\t")) {
          i++;
        }
      } else {
        out += "\\" + next;
        i += 2;
      }
    } else if (c === "\n") {
      out += "\n";
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}
