import { pastCommentLine } from "./commentLines";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { ErrorType } from "../../../inkjs/compiler/Parser/ErrorType";
import { Conditional } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Conditional/Conditional";
import { ConditionalSingleBranch } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Conditional/ConditionalSingleBranch";
import { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Tag } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Tag";
import { Text } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import { opensAlternator } from "../../syntax/alternators";
import {
  classifyTextDirective,
  resolveBareTextDirective,
} from "../../syntax/directives";
import { findExplicitChild, isExplicitRuleName, nodeNameSet } from "../../syntax/ruleNames";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import {
  FUNCTION_CALL_SHORTHAND_NODES,
  ifClauseValueNodes,
  lowerExpressionFromContainer,
  lowerExpressionFromNodes,
  reportInlineIfReading,
} from "../expression/lowerExpression";
import { lowerSparkdownConditionalAlternatorBlock } from "../lowerers/lowerSparkdownConditionalAlternatorBlock";
import { lowerSparkdownSequentialAlternatorBlock } from "../lowerers/lowerSparkdownSequentialAlternatorBlock";
import { forwardBlockDiagnostics } from "../weave/blockWrappers";
import { makeSource } from "../weave/debugMetadata";
import {
  buildDivert,
  divertLoadShapeProblem,
  withDivertLoad,
} from "../weave/diverts";
import { authoredAlternator } from "./displayCall";
import {
  appendPiece,
  applyDisplayEscapes,
  collectStoryParts,
  type PartPiece,
} from "./displaySpans";
import { PartObject, pieceObjects } from "./partObjects";
import { lowerTagContent } from "./tagContent";

export type SourceReader = Pick<LowerContext, "read" | "characterNumber">;

export class GlueMark extends ParsedObject {
  protected override Prepare(): boolean {
    return false;
  }
}

export class LeadMark extends ParsedObject {
  protected override Prepare(): boolean {
    return false;
  }

  constructor(public readonly range: { from: number; to: number }) {
    super();
  }
}

export class LoadMark extends Text {}

export interface BeatRange {
  from: number;
  to: number;
  pause: boolean;
  onward: boolean;
  leads: boolean;
}

export interface BodyInjection {
  kind:
    | "load"
    | "expr"
    | "textDirective"
    | "divert"
    | "inlineGluedAlt"
    | "tag"
    | "comment"
    | "glue"
    | "leadingGlue"
    | "break"
    | "carry";
  node: SyntaxNode;
  from: number;
  to: number;
}

export type BodySegment =
  | { kind: "text"; pieces: PartPiece[]; start: number }
  | { kind: "load"; node: SyntaxNode }
  | { kind: "expr"; node: SyntaxNode }
  | { kind: "textDirective"; node: SyntaxNode }
  | { kind: "divert"; node: SyntaxNode }
  | { kind: "inlineGluedAlt"; node: SyntaxNode }
  | { kind: "tag"; node: SyntaxNode }
  | { kind: "glue" }
  | { kind: "lead"; from: number; to: number };

export const BODY_MARKS: ReadonlySet<BodyInjection["kind"]> = new Set([
  "tag",
  "comment",
  "break",
  "carry",
  "glue",
  "leadingGlue",
]);

const CHAIN_MARKS: ReadonlySet<BodyInjection["kind"]> = new Set([
  "glue",
  "leadingGlue",
  "break",
  "carry",
  "tag",
]);

const INLINE_GLUED_ALTERNATOR_NAMES = nodeNameSet([
  "LuauSparkdownInlineGluedSequentialAlternatorBlock",
  "LuauSparkdownInlineGluedConditionalAlternatorBlock",
]);

export function makeAltNodeRef(node: SyntaxNode): SparkdownSyntaxNodeRef {
  return {
    from: node.from,
    to: node.to,
    name: node.name,
    type: node.type,
    node,
  } as unknown as SparkdownSyntaxNodeRef;
}

function findFirstDirectChild(
  parent: SyntaxNode,
  name: string,
): SyntaxNode | null {
  const contentName = `${parent.name}_content`;
  let scan = parent.firstChild;
  while (scan) {
    if (scan.name === contentName) {
      let c = scan.firstChild;
      while (c) {
        if (isExplicitRuleName(c.name, name)) return c;
        c = c.nextSibling;
      }
      return null;
    }
    if (isExplicitRuleName(scan.name, name)) return scan;
    scan = scan.nextSibling;
  }
  return null;
}

function injectionKind(
  node: SyntaxNode,
): BodyInjection["kind"] | "opaque" | null {
  if (node.name === "DisplayLoadKeyword") return "load";
  if (node.name === "TextDirective") return "textDirective";
  if (node.name === "LuauInterpolatedString") return "opaque";
  if (
    isExplicitRuleName(node.name, "LuauInterpolatedStringExpression") ||
    isExplicitRuleName(node.name, "LuauFunctionCallShorthand")
  ) {
    return "expr";
  }
  if (node.name === "Divert") return "divert";
  if (INLINE_GLUED_ALTERNATOR_NAMES.has(node.name)) return "inlineGluedAlt";
  if (isExplicitRuleName(node.name, "Tags")) return "tag";
  if (
    node.name === "SparkdownLineComment" ||
    node.name === "SparkdownInlineComment" ||
    node.name === "SparkdownBlockComment"
  ) {
    return "comment";
  }
  if (node.name === "Glue") return "glue";
  if (node.name === "LeadingGlue") return "leadingGlue";
  if (node.name === "Break") return "break";
  if (node.name === "Carry") return "carry";
  return null;
}

function injectionFrom(node: SyntaxNode, kind: BodyInjection["kind"]): number {
  if (kind === "divert") {
    return getDescendent("DivertMark", node)?.from ?? node.from;
  }
  if (kind === "inlineGluedAlt") {
    const begin = findExplicitChild(node, `${node.name}_begin`);
    return (begin && getDescendent("AlternatorGlue", begin)?.from) ?? node.from;
  }
  if (kind === "glue") return node.to - 2;
  return node.from;
}

function isBodyInjection(node: SyntaxNode): boolean {
  return injectionKind(node) !== null;
}

export function collectTopLevelInjections(
  parent: SyntaxNode,
  bodyStart: number,
  bodyEnd: number,
): BodyInjection[] {
  const out: BodyInjection[] = [];
  const visit = (node: SyntaxNode): void => {
    if (node.to <= bodyStart || node.from >= bodyEnd) return;
    const kind = node === parent ? null : injectionKind(node);
    if (kind === "opaque") return;
    if (kind) {
      const from = injectionFrom(node, kind);
      const start = kind === "divert" ? from : node.from;
      if (start >= bodyStart && node.to <= bodyEnd) {
        out.push({ kind, node, from, to: node.to });
      }
      return;
    }
    let child = node.firstChild;
    while (child) {
      visit(child);
      child = child.nextSibling;
    }
  };
  visit(parent);
  out.sort((a, b) => a.from - b.from);
  return out;
}

export function hasBodyContent(
  parent: SyntaxNode,
  from: number,
  to: number,
  ctx: SourceReader,
  marks: ReadonlySet<BodyInjection["kind"]> = BODY_MARKS,
): boolean {
  let pos = from;
  for (const injection of collectTopLevelInjections(parent, from, to)) {
    if (!marks.has(injection.kind)) continue;
    if (injection.from > pos && ctx.read(pos, injection.from).trim()) {
      return true;
    }
    pos = Math.max(pos, injection.to);
  }
  return pos < to && ctx.read(pos, to).trim().length > 0;
}

function collectBreaksInRange(
  parent: SyntaxNode,
  from: number,
  to: number,
): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  const visit = (node: SyntaxNode): void => {
    if (node.to <= from || node.from >= to) return;
    if (node !== parent && (node.name === "Break" || node.name === "Carry")) {
      out.push(node);
      return;
    }
    let child = node.firstChild;
    while (child) {
      visit(child);
      child = child.nextSibling;
    }
  };
  visit(parent);
  out.sort((a, b) => a.from - b.from);
  return out;
}

export function splitBodyRangeAtBreaks(
  parent: SyntaxNode,
  bodyStart: number,
  bodyEnd: number,
  ctx: SourceReader,
  mode: "inline" | "block",
): BeatRange[] {
  const breaks = collectBreaksInRange(parent, bodyStart, bodyEnd);
  const ranges: BeatRange[] = [];
  let segStart = bodyStart;
  let leads = false;
  for (const brk of breaks) {
    const newline = ctx.read(brk.to, bodyEnd).indexOf("\n");
    const lineEnd = newline < 0 ? bodyEnd : brk.to + newline;
    const endsLine =
      !hasBodyContent(parent, brk.to, lineEnd, ctx) &&
      !breaks.some((other) => other.from >= brk.to && other.from < lineEnd);
    const to = endsLine
      ? ctx.read(lineEnd - 1, lineEnd) === "\r"
        ? lineEnd - 1
        : lineEnd
      : brk.from;
    const onward = brk.name === "Carry";
    ranges.push({ from: segStart, to, pause: !onward, onward, leads });
    if (endsLine) {
      segStart = Math.min(lineEnd + 1, bodyEnd);
      leads = false;
      continue;
    }
    const mark = collectTopLevelInjections(parent, brk.to, lineEnd).find(
      (injection) => injection.kind === "leadingGlue" && injection.from === brk.to,
    );
    segStart = brk.to;
    leads = mark != null;
  }
  ranges.push({ from: segStart, to: bodyEnd, pause: false, onward: false, leads });
  const kept = ranges.filter(
    (range, i) =>
      hasBodyContent(parent, range.from, range.to, ctx) ||
      (mode === "inline" && i < ranges.length - 1),
  );
  return kept.length > 0
    ? kept
    : [{ from: bodyStart, to: bodyEnd, pause: false, onward: false, leads: false }];
}

export function startsItsLine(node: SyntaxNode, ctx: LowerContext): boolean {
  const column = ctx.characterNumber(node.from);
  return !ctx.read(node.from - column, node.from).trim();
}

export function isBlankPieces(pieces: readonly PartPiece[]): boolean {
  return pieces.every((piece) => typeof piece === "string" && piece.trim().length === 0);
}

function editLastText(pieces: PartPiece[], edit: (text: string) => string): void {
  const last = pieces.length - 1;
  if (typeof pieces[last] === "string") pieces[last] = edit(pieces[last]);
}

function followsChainMark(node: SyntaxNode): boolean {
  let before: SyntaxNode | null = node.resolveInner(node.from, -1);
  while (before && before.to === node.from && before.name !== "Chain") before = before.parent;
  return before?.name === "Chain" && before.to === node.from;
}

function withoutLineIndents(
  pieces: readonly PartPiece[],
  startsSourceLine: boolean,
): PartPiece[] {
  const out: PartPiece[] = [];
  let lineStart = startsSourceLine;
  for (const piece of pieces) {
    if (typeof piece !== "string") {
      out.push(piece);
      lineStart = false;
      continue;
    }
    let text = "";
    for (let i = 0; i < piece.length; i++) {
      const c = piece[i]!;
      if (c === "\r" && piece[i + 1] === "\n") continue;
      if (c === "\n") {
        text += c;
        lineStart = true;
      } else if (lineStart && (c === " " || c === "\t")) {
        continue;
      } else {
        text += c;
        lineStart = false;
      }
    }
    out.push(text);
  }
  return out;
}

function injectionToSegment(injection: BodyInjection): BodySegment | null {
  switch (injection.kind) {
    case "load":
      return { kind: "load", node: injection.node };
    case "expr":
      return { kind: "expr", node: injection.node };
    case "textDirective":
      return { kind: "textDirective", node: injection.node };
    case "divert":
      return { kind: "divert", node: injection.node };
    case "tag":
      return { kind: "tag", node: injection.node };
    case "glue":
      return { kind: "glue" };
    case "inlineGluedAlt":
      return { kind: "inlineGluedAlt", node: injection.node };
    default:
      return null;
  }
}

interface PositionedCode {
  at: number;
  run: PartPiece;
  beforeSpace: boolean;
}

function alignSpanCodes(
  parent: SyntaxNode,
  bodyStart: number,
  bodyEnd: number,
  injections: readonly BodyInjection[],
  ctx: LowerContext,
): { codes: PositionedCode[]; marks: { from: number; to: number }[] } {
  const spans = collectStoryParts(parent, bodyStart, bodyEnd, ctx, isBodyInjection);
  const codes = spans.codes.map((code) => {
    const chain = code.closes
      ? injections.find(
          (injection) =>
            CHAIN_MARKS.has(injection.kind) &&
            injection.from < code.at &&
            code.at <= injection.to,
        )
      : undefined;
    return chain
      ? { at: chain.from, run: code.part, beforeSpace: true }
      : { at: code.at, run: code.part, beforeSpace: false };
  });
  return { codes, marks: spans.marks };
}

function advanceAtInjection(
  next: BodyInjection,
  injections: readonly BodyInjection[],
  idx: number,
  range: { from: number; to: number },
  ctx: LowerContext,
  flush: () => void,
  out: BodySegment[],
): { nextIndex: number; nextPos: number } {
  const { from: bodyStart, to: bodyEnd } = range;
  if (next.kind === "break" || next.kind === "carry") {
    let nextIndex = idx + 1;
    let nextPos = next.to;
    const after = injections[nextIndex];
    if (after && after.kind === "glue" && after.from === next.to) {
      nextIndex++;
      nextPos = after.to;
    }
    return { nextIndex, nextPos };
  }
  if (next.kind === "leadingGlue") {
    if (next.from !== bodyStart && !startsItsLine(next.node, ctx)) {
      return { nextIndex: idx + 1, nextPos: next.from };
    }
    flush();
    out.push({ kind: "lead", from: next.from, to: next.to });
    let nextPos = next.to;
    while (nextPos < bodyEnd && /[ \t]/.test(ctx.read(nextPos, nextPos + 1))) nextPos++;
    return { nextIndex: idx + 1, nextPos };
  }
  flush();
  if (next.kind === "comment") {
    const startsLine = next.from <= bodyStart || ctx.read(next.from - 1, next.from) === "\n";
    const pastLine = startsLine ? pastCommentLine(injections, idx, bodyEnd, ctx) : undefined;
    return pastLine ?? { nextIndex: idx + 1, nextPos: next.to };
  }
  const segment = injectionToSegment(next);
  if (segment) out.push(segment);
  return { nextIndex: idx + 1, nextPos: next.to };
}

export function collectBodySegments(
  parent: SyntaxNode,
  bodyStart: number,
  bodyEnd: number,
  ctx: LowerContext,
): BodySegment[] {
  const injections = collectTopLevelInjections(parent, bodyStart, bodyEnd);
  const { codes, marks } = alignSpanCodes(parent, bodyStart, bodyEnd, injections, ctx);
  const out: BodySegment[] = [];
  let textBuf: PartPiece[] = [];
  let textStart = bodyStart;
  let i = bodyStart;
  let idx = 0;
  let codeIdx = 0;
  let markIdx = 0;

  const flush = () => {
    if (textBuf.length > 0) {
      out.push({ kind: "text", pieces: textBuf, start: textStart });
      textBuf = [];
    }
  };

  const addCodes = (at: number) => {
    while (codeIdx < codes.length && codes[codeIdx]!.at <= at) {
      const { run, beforeSpace } = codes[codeIdx++]!;
      if (textBuf.length === 0) textStart = at;
      const last = textBuf[textBuf.length - 1];
      // value-level: the buffered text, whose trailing spaces precede the glue
      const space = beforeSpace && typeof last === "string" ? /[ \t]*$/.exec(last)![0] : "";
      if (space) {
        textBuf[textBuf.length - 1] = (last as string).slice(0, -space.length);
        textBuf.push(run, space);
      } else {
        textBuf.push(run);
      }
    }
  };

  while (i < bodyEnd) {
    addCodes(i);
    const next = injections[idx];
    if (next && next.from === i) {
      if (next.kind === "comment" && followsChainMark(next.node) && pastCommentLine(injections, idx, bodyEnd, ctx)) {
        editLastText(textBuf, (text) => text.trimEnd());
      }
      const step = advanceAtInjection(
        next,
        injections,
        idx,
        { from: bodyStart, to: bodyEnd },
        ctx,
        flush,
        out,
      );
      idx = step.nextIndex;
      i = step.nextPos;
      continue;
    }
    if (next && next.from < i) {
      idx++;
      continue;
    }
    while (markIdx < marks.length && marks[markIdx]!.to <= i) markIdx++;
    const mark = marks[markIdx];
    if (mark && mark.from <= i) {
      i = mark.to;
      continue;
    }
    if (textBuf.length === 0) textStart = i;
    appendPiece(textBuf, ctx.read(i, i + 1));
    i++;
  }
  addCodes(bodyEnd);
  flush();
  return out;
}

function normalizeDisplaySegments(
  segments: BodySegment[],
  mode: "inline" | "block",
  ctx: LowerContext,
): BodySegment[] {
  if (mode === "block") {
    for (const seg of segments) {
      if (seg.kind === "text") {
        const startsSourceLine = seg.start <= 0 || ctx.read(seg.start - 1, seg.start) === "\n";
        seg.pieces = withoutLineIndents(seg.pieces, startsSourceLine);
      }
    }
    const last = segments[segments.length - 1];
    if (last && last.kind === "text") {
      // value-level: the block's last text, whose closing line breaks and the blanks after its last chain mark play nothing
      editLastText(last.pieces, (text) => text.replace(/\n+$/, "").replace(/\\[ \t]+$/, "\\"));
    }
  } else {
    const first = segments[0];
    if (first && first.kind === "text" && typeof first.pieces[0] === "string") {
      first.pieces[0] = first.pieces[0].replace(/^\s+/, "");
    }
    const last = segments[segments.length - 1];
    if (last && last.kind === "text") {
      editLastText(last.pieces, (text) => text.trimEnd());
    } else if (last?.kind === "load") {
      segments[segments.length - 1] = {
        kind: "text",
        pieces: [ctx.read(last.node.from, last.node.to).trimEnd()],
        start: last.node.from,
      };
    }
  }
  return segments.filter(
    (s) => !(s.kind === "text" && s.pieces.every((piece) => piece === "")),
  );
}

function appendExprSegment(node: SyntaxNode, ctx: LowerContext, out: ParsedObject[]): void {
  const inlineCond = tryLowerInlineConditional(node, ctx);
  if (inlineCond) {
    reportInlineIfReading(node, ctx);
    out.push(inlineCond);
    return;
  }
  const inlineAlt = tryLowerInlineAlternator(node, ctx);
  if (inlineAlt) {
    out.push(...inlineAlt);
    return;
  }
  const expr = lowerExpressionFromContainer(node, ctx, "expression");
  if (expr) {
    expr.outputWhenComplete = true;
    out.push(expr);
  }
}

function appendTextDirectiveSegment(
  node: SyntaxNode,
  ctx: LowerContext,
  out: ParsedObject[],
): void {
  const classified = classifyTextDirective(
    node,
    ctx.read,
    (name) => ctx.layoutElementNames?.has(name) ?? false,
  );
  if (!classified) {
    out.push(new Text(applyDisplayEscapes(ctx.read(node.from, node.to))));
    return;
  }
  const bare = resolveBareTextDirective(
    classified,
    ctx.textFallback,
    (name) => ctx.layoutElementNames?.has(name) ?? false,
  );
  if (bare) {
    const bodyObjects = processDisplayBody(node, bare.range.from, bare.range.to, ctx, "inline", {
      divertTail: { objects: [], bodyIndex: -1 },
    });
    if (!bodyObjects.some((obj) => !(obj instanceof Text) || obj.text.trim().length > 0)) return;
    const directive = {
      kind: "text" as const,
      control: "write",
      target: bare.target,
      assets: [],
      clauses: {},
      ...(bare.declared ? {} : { inline: true as const }),
    };
    out.push(new PartObject({ kind: "directiveOpen", directive }), ...bodyObjects, new PartObject("directiveClose"));
    return;
  }
  if (classified.kind === "erase-with-body") {
    if (!classified.body) {
      out.push(new Text(applyDisplayEscapes(ctx.read(node.from, node.to))));
      return;
    }
    const prefix = ctx.read(node.from, classified.body.from);
    if (prefix) out.push(new Text(applyDisplayEscapes(prefix)));
    out.push(
      ...processDisplayBody(node, classified.body.from, classified.body.to, ctx, "inline", {
        divertTail: { objects: [], bodyIndex: -1 },
      }),
    );
    const suffix = ctx.read(classified.body.to, node.to);
    if (suffix) out.push(new Text(applyDisplayEscapes(suffix)));
    return;
  }
  if (classified.kind === "erase") {
    out.push(
      new PartObject({
        kind: "directive",
        directive: {
          kind: "text",
          control: "erase",
          target: classified.target!.text,
          assets: [],
          clauses: {},
        },
      }),
    );
    return;
  }
  if (classified.kind === "empty-write" || !classified.body) {
    return;
  }
  const bodyObjects = processDisplayBody(node, classified.body.from, classified.body.to, ctx, "inline", {
    divertTail: { objects: [], bodyIndex: -1 },
  });
  out.push(
    new PartObject({
      kind: "directiveOpen",
      directive: {
        kind: "text",
        control: "write",
        target: classified.target!.text,
        assets: [],
        clauses: {},
      },
    }),
    ...bodyObjects,
    new PartObject("directiveClose"),
  );
}

function appendDivertSegment(
  node: SyntaxNode,
  ctx: LowerContext,
  out: ParsedObject[],
  divertTail: { objects: ParsedObject[]; bodyIndex: number },
): void {
  const divertObjects = buildDivert(node, ctx);
  const loadProblem = divertLoadShapeProblem(node);
  if (loadProblem && ctx.diagnostics) {
    ctx.diagnostics.push({
      message: loadProblem,
      severity: ErrorType.Warning,
      source: makeSource(node.from, node.to, ctx),
    });
  }
  divertTail.bodyIndex = out.length;
  divertTail.objects.push(...withDivertLoad(node, divertObjects, ctx, { ownLine: false }));
}

export function processDisplayBody(
  parent: SyntaxNode,
  bodyStart: number,
  bodyEnd: number,
  ctx: LowerContext,
  mode: "inline" | "block",
  options: {
    divertTail: { objects: ParsedObject[]; bodyIndex: number };
  },
): ParsedObject[] {
  const segments = normalizeDisplaySegments(
    collectBodySegments(parent, bodyStart, bodyEnd, ctx),
    mode,
    ctx,
  );
  const out: ParsedObject[] = [];
  for (const seg of segments) {
    switch (seg.kind) {
      case "text":
        out.push(
          ...pieceObjects(
            seg.pieces.map((piece) =>
              typeof piece === "string" ? applyDisplayEscapes(piece) : piece,
            ),
          ),
        );
        break;
      case "load":
        out.push(new LoadMark(ctx.read(seg.node.from, seg.node.to)));
        break;
      case "glue":
        out.push(new GlueMark());
        break;
      case "lead":
        out.push(new LeadMark({ from: seg.from, to: seg.to }));
        break;
      case "inlineGluedAlt":
        out.push(...lowerInlineGluedAlternator(seg.node, ctx));
        break;
      case "tag":
        appendDisplayTags(seg.node, ctx, out);
        break;
      case "expr":
        appendExprSegment(seg.node, ctx, out);
        break;
      case "textDirective":
        appendTextDirectiveSegment(seg.node, ctx, out);
        break;
      case "divert":
        appendDivertSegment(seg.node, ctx, out, options.divertTail);
        break;
    }
  }
  return out;
}

function appendDisplayTags(
  tagsNode: SyntaxNode,
  ctx: LowerContext,
  out: ParsedObject[],
): void {
  const contentNode = findExplicitChild(tagsNode, "Tags_content") ?? tagsNode;
  let child = contentNode.firstChild;
  while (child) {
    if (isExplicitRuleName(child.name, "Tag")) {
      out.push(new Tag(true));
      const tagContent = getDescendent(["TagContent", "SparkdownExplicitTagContent"], child);
      if (tagContent) {
        for (const obj of lowerTagContent(tagContent, ctx)) {
          out.push(obj);
        }
      }
      out.push(new Tag(false));
    }
    child = child.nextSibling;
  }
}

export function joinMidBodyGlue(
  body: ParsedObject[],
): { from: number; to: number }[] {
  const unjoined: { from: number; to: number }[] = [];
  for (let i = body.length - 1; i >= 0; i--) {
    if (body[i] instanceof LeadMark) {
      let before = i - 1;
      while (isBlankText(body[before])) before--;
      if (body[before] instanceof GlueMark) {
        body.splice(before, i - before + 1);
        i = before;
      } else {
        unjoined.unshift((body[i] as LeadMark).range);
        body.splice(i, 1);
      }
    } else if (body[i] instanceof GlueMark) {
      body.splice(i, 1);
      let next = i;
      while (body[next] instanceof Text && /^[ \t]*$/.test((body[next] as Text).text)) {
        next++;
      }
      const after = body[next];
      if (after instanceof Text && /^[ \t]*\n/.test(after.text)) {
        body.splice(i, next - i, new Text(after.text.replace(/^[ \t]+/, "")));
        body.splice(i + 1, 1);
        const prev = body[i - 1];
        if (prev instanceof Text) {
          body[i - 1] = new Text(prev.text.replace(/[ \t]+$/, ""));
        }
      }
    }
  }
  return unjoined;
}

function isBlankText(obj: ParsedObject | undefined): boolean {
  return obj instanceof Text && !/[^ \t\n]/.test(obj.text);
}

function tryLowerInlineAlternator(
  interpNode: SyntaxNode,
  ctx: LowerContext,
): ParsedObject[] | null {
  if (FUNCTION_CALL_SHORTHAND_NODES.has(interpNode.name)) return null;
  const content = findFirstDirectChild(
    interpNode,
    "LuauInterpolatedStringExpression_content",
  );
  const host = content ?? interpNode;
  const seq =
    findFirstDirectChild(host, "LuauSequentialAlternatorBlock") ??
    findFirstDirectChild(host, "LuauSparkdownSequentialAlternatorBlock");
  if (seq && opensAlternator(seq)) {
    const lowered = lowerSparkdownSequentialAlternatorBlock(makeAltNodeRef(seq), ctx);
    forwardBlockDiagnostics(lowered, ctx);
    return lowered.content ?? null;
  }
  const cond =
    findFirstDirectChild(host, "LuauConditionalAlternatorBlock") ??
    findFirstDirectChild(host, "LuauSparkdownConditionalAlternatorBlock");
  if (cond && opensAlternator(cond)) {
    const lowered = lowerSparkdownConditionalAlternatorBlock(makeAltNodeRef(cond), ctx);
    forwardBlockDiagnostics(lowered, ctx);
    return lowered.content ?? null;
  }
  return null;
}

export function isInlineGluedAlternator(node: SyntaxNode): boolean {
  return INLINE_GLUED_ALTERNATOR_NAMES.has(node.name);
}

export function inlineGluedAlternatorFrom(node: SyntaxNode): number {
  return injectionFrom(node, "inlineGluedAlt");
}

export function lowerInlineGluedAlternator(
  node: SyntaxNode,
  ctx: LowerContext,
): ParsedObject[] {
  const lowered =
    node.name === "LuauSparkdownInlineGluedSequentialAlternatorBlock"
      ? lowerSparkdownSequentialAlternatorBlock(makeAltNodeRef(node), ctx)
      : lowerSparkdownConditionalAlternatorBlock(makeAltNodeRef(node), ctx);
  forwardBlockDiagnostics(lowered, ctx);
  return authoredAlternator(lowered.content ?? []);
}

export function tryLowerInlineConditional(
  interpNode: SyntaxNode,
  ctx: LowerContext,
  wrapBranch?: (body: ParsedObject[]) => ParsedObject[],
): Conditional | null {
  if (FUNCTION_CALL_SHORTHAND_NODES.has(interpNode.name)) return null;
  const ifExpr = findFirstDirectChild(interpNode, "LuauTernaryExpression");
  if (!ifExpr) return null;
  const firstCondContent = getDescendent("LuauTernaryExpressionCondition_content", ifExpr);
  if (!firstCondContent) return null;

  type Branch = { cond: Expression | null; body: SyntaxNode[] };
  const branches: Branch[] = [];
  const firstCond = lowerExpressionFromContainer(firstCondContent, ctx, null);
  if (!firstCond) return null;
  let current: Branch = { cond: firstCond, body: [] };
  let elseifCondNodes: SyntaxNode[] = [];
  let phase: "wait-then" | "wait-next" | "in-elseif-cond" = "wait-then";

  const isWhitespaceNode = (name: string): boolean =>
    name === "ExtraWhitespace" ||
    name === "Whitespace" ||
    name === "OptionalWhitespace" ||
    name === "RequiredWhitespace" ||
    name === "Newline";

  const ifContent = findExplicitChild(ifExpr, "LuauTernaryExpression_content") ?? ifExpr;
  let elseifCondNode: SyntaxNode | null = null;
  let child = ifContent.firstChild;
  while (child) {
    if (isExplicitRuleName(child.name, "LuauThenExpression")) {
      if (phase === "in-elseif-cond") {
        const cond = elseifCondNode
          ? lowerExpressionFromContainer(
              getDescendent("LuauTernaryExpressionCondition_content", elseifCondNode) ??
                elseifCondNode,
              ctx,
              null,
            )
          : lowerExpressionFromNodes(elseifCondNodes, ctx, null);
        current = { cond: cond ?? null, body: ifClauseValueNodes(child) };
        elseifCondNodes = [];
        elseifCondNode = null;
      } else {
        current.body.push(...ifClauseValueNodes(child));
      }
      phase = "wait-next";
    } else if (isExplicitRuleName(child.name, "LuauElseExpression")) {
      branches.push(current);
      current = { cond: null, body: ifClauseValueNodes(child) };
      phase = "wait-next";
    } else if (isExplicitRuleName(child.name, "LuauTernaryElseifClause")) {
      branches.push(current);
      phase = "in-elseif-cond";
      elseifCondNode = findFirstDirectChild(child, "LuauTernaryExpressionCondition");
      elseifCondNodes = [];
    } else if (isWhitespaceNode(child.name)) {
    } else if (phase === "in-elseif-cond") {
      elseifCondNodes.push(child);
    }
    child = child.nextSibling;
  }
  branches.push(current);

  const initial = branches[0]!.cond;
  if (!initial) return null;
  const out: ConditionalSingleBranch[] = [];
  for (let i = 0; i < branches.length; i++) {
    const b = branches[i]!;
    if (b.body.length === 0) continue;
    const bodyExpr = lowerExpressionFromNodes(b.body, ctx, null);
    if (!bodyExpr) continue;
    bodyExpr.outputWhenComplete = true;
    const branch = new ConditionalSingleBranch(
      wrapBranch ? wrapBranch([bodyExpr]) : [bodyExpr],
    );
    branch.isInline = true;
    if (i === 0) {
      branch.isTrueBranch = true;
    } else if (b.cond === null) {
      branch.isElse = true;
    } else {
      branch.ownExpression = b.cond;
    }
    out.push(branch);
  }
  if (out.length === 0) return null;
  return new Conditional(initial, out);
}
