import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import type { StoryCue } from "../../../display/storyParts";
import { Divert } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Divert/Divert";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Text } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import { TunnelOnwards } from "../../../inkjs/compiler/Parser/ParsedHierarchy/TunnelOnwards";
import { nodeBefore } from "../../syntax/cstTraversal";
import { findExplicitChild, nodeNameSet } from "../../syntax/ruleNames";
import type { SparkdownNodeName, SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import { reportInlineIfReading } from "../expression/lowerExpression";
import { makeSource } from "../weave/debugMetadata";
import { readCueNode } from "./cueSource";
import {
  buildDisplayCall,
  buildLoadCall,
  buildUnjoinedWarning,
  separateTags,
  speakerEntries,
} from "./displayCall";
import type { ResumedLine } from "./leavableTable";
import {
  BODY_MARKS,
  type BeatRange,
  GlueMark,
  LeadMark,
  LoadMark,
  type SourceReader,
  collectBodySegments,
  collectTopLevelInjections,
  hasBodyContent,
  isBlankPieces,
  joinMidBodyGlue,
  makeAltNodeRef,
  processDisplayBody,
  splitBodyRangeAtBreaks,
  startsItsLine,
  tryLowerInlineConditional,
} from "./displaySegments";
import { applyDisplayEscapes } from "./displaySpans";
import { PartObject } from "./partObjects";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import diagnostics from "./displayCalls.diagnostics.ts";

export interface DisplayCallRequest {
  readonly parent: SyntaxNode;
  readonly bodyStart: number;
  readonly bodyEnd: number;
  readonly ctx: LowerContext;
  readonly mode: "inline" | "block";
  readonly lineType: string;
  readonly identifier: string | null;
  readonly cueOfLine?: StoryCue | null;
}

export const DISPLAY_LINE_TYPES: Readonly<Record<string, string>> = {
  InlineDialogue: "dialogue",
  BlockDialogue: "dialogue",
  InlineAction: "action",
  BlockAction: "action",
  ImplicitAction: "action",
  InlineHeading: "heading",
  BlockHeading: "heading",
  InlineTitle: "title",
  BlockTitle: "title",
  InlineTransitional: "transitional",
  BlockTransitional: "transitional",
  InlineWrite: "write",
  BlockWrite: "write",
};

const BLOCK_STATEMENTS: ReadonlySet<string> = nodeNameSet([
  "BlockAction",
  "BlockDialogue",
  "BlockHeading",
  "BlockTitle",
  "BlockTransitional",
  "BlockWrite",
]);

const ACTION_STATEMENTS: ReadonlySet<string> = nodeNameSet([
  "ImplicitAction",
  "InlineAction",
  "BlockAction",
]);

function resolveDisplayTarget(
  lineType: string,
  identifier: string | null,
  cueOfLine: StoryCue | null | undefined,
  isContinuation: boolean,
): { target: string | undefined; cue: StoryCue | undefined } {
  if (isContinuation) return { target: undefined, cue: undefined };
  if (lineType === "dialogue") return { target: "dialogue", cue: cueOfLine ?? undefined };
  if (lineType === "write") return { target: identifier || undefined, cue: undefined };
  return { target: lineType, cue: undefined };
}

function soleExpressionSegment(
  parent: SyntaxNode,
  range: { from: number; to: number },
  ctx: LowerContext,
): SyntaxNode | null {
  const segments = collectBodySegments(parent, range.from, range.to, ctx).filter(
    (seg) => !(seg.kind === "text" && isBlankPieces(seg.pieces)),
  );
  const only = segments.length === 1 ? segments[0]! : null;
  return only?.kind === "expr" ? only.node : null;
}

function reportLoadGlue(
  parent: SyntaxNode,
  range: { from: number; to: number },
  ctx: LowerContext,
): void {
  const mark = collectTopLevelInjections(parent, range.from, range.to)
    .filter((injection) => injection.kind === "glue")
    .at(-1);
  if (!mark) return;
  ctx.diagnostics?.push({
    report: report(diagnostics["glue-after-load"]),
    source: makeSource(mark.from, mark.to, ctx),
  });
}

interface BeatLoweringContext {
  readonly request: DisplayCallRequest;
  readonly target: string | undefined;
  readonly cue: StoryCue | undefined;
  readonly leads: boolean;
  readonly isContinuation: boolean;
  readonly cueDirectives: boolean;
  readonly totalRanges: number;
  readonly joinedRouting: () => ReturnType<typeof lexicalRouting>;
}

function resumedLine(state: BeatLoweringContext, index: number): ResumedLine {
  if (index > 0) return { flags: [] };
  const repeats = state.cueDirectives ? ["repeats"] : [];
  if (!state.isContinuation) return { flags: repeats };
  const routed = state.joinedRouting();
  return { routing: speakerEntries(routed?.target, routed?.cue), flags: ["inherit"] };
}

function appendBeatCall(
  range: BeatRange,
  index: number,
  body: ParsedObject[],
  tags: ParsedObject[][],
  opts: {
    state: BeatLoweringContext;
    trailingGlue: GlueMark | null;
    divertJoins: boolean;
    beatLeads: boolean;
  },
  calls: ParsedObject[],
): void {
  const { state, trailingGlue, divertJoins, beatLeads } = opts;
  const { parent, ctx, lineType } = state.request;
  const firstContent = body.findIndex(
    (part) => !(part instanceof Text) || part.text.trim().length > 0,
  );
  const loadArgs =
    lineType === "action" && body[firstContent] instanceof LoadMark
      ? body.slice(firstContent + 1).filter((obj) => !(obj instanceof PartObject))
      : null;
  if (loadArgs) {
    if (trailingGlue) {
      reportLoadGlue(parent, range, ctx);
      const last = loadArgs.at(-1);
      if (last instanceof Text) {
        loadArgs[loadArgs.length - 1] = new Text(last.text.trimEnd());
      }
    }
    calls.push(buildLoadCall(loadArgs, range, ctx, tags, { open: divertJoins }));
    return;
  }
  const stamped =
    body.length > 0 || range.pause || range.onward || state.totalRanges > 1
      ? range
      : { from: parent.from, to: parent.from };
  const inheritRouting = state.isContinuation && index > 0;
  const routed = inheritRouting ? state.joinedRouting() : undefined;
  calls.push(
    buildDisplayCall(
      inheritRouting ? routed?.target : state.target,
      inheritRouting ? routed?.cue : state.cue,
      body,
      stamped,
      ctx,
      tags,
      {
        pause: range.pause,
        onward: range.onward,
        extend: trailingGlue != null && (range.pause || range.onward),
        glue: trailingGlue != null && !range.pause && !range.onward && !divertJoins,
        group: state.isContinuation ? `${ctx.filePath ?? ""}#${parent.from}` : undefined,
        inherit: inheritRouting,
        repeats: state.cueDirectives && index > 0,
        open: divertJoins,
        continues: beatLeads,
        resumed: () => resumedLine(state, index),
      },
    ),
  );
}

function lowerBeatRange(
  range: BeatRange,
  index: number,
  state: BeatLoweringContext,
  calls: ParsedObject[],
): void {
  const { parent, ctx, mode } = state.request;
  const divertTail = { objects: [] as ParsedObject[], bodyIndex: -1 };
  const walked = processDisplayBody(parent, range.from, range.to, ctx, mode, { divertTail });
  const { tags, rest: body } = separateTags(walked);
  if (divertTail.bodyIndex >= 0) {
    const before = separateTags(walked.slice(0, divertTail.bodyIndex)).rest;
    body.splice(before.length);
  }
  let beatLeads = (index === 0 && state.leads) || range.leads;
  if (body[0] instanceof LeadMark) {
    body.shift();
    beatLeads = true;
  }
  let end = body.length;
  while (end > 0) {
    const last = body[end - 1];
    if (!(last instanceof Text) || last.text.trim()) break;
    end--;
  }
  const trailingGlue = body[end - 1] instanceof GlueMark ? (body[end - 1] as GlueMark) : null;
  if (trailingGlue) body.splice(end - 1);
  for (const mark of joinMidBodyGlue(body)) {
    calls.push(buildUnjoinedWarning(mark, ctx));
  }
  const divertJoins =
    divertTail.objects.length > 0 &&
    divertTail.objects.every((obj) => obj instanceof Divert || obj instanceof TunnelOnwards);
  appendBeatCall(range, index, body, tags, { state, trailingGlue, divertJoins, beatLeads }, calls);
  if (divertTail.objects.length > 0) {
    calls.push(...divertTail.objects);
    calls.push(new Text("\n"));
  }
}

export function buildDisplayCalls(request: DisplayCallRequest): ParsedObject[] {
  const { parent, bodyStart, bodyEnd, ctx, mode, lineType, identifier, cueOfLine } = request;
  const leads = statementLeads(parent, ctx);
  const isContinuation = leads && lineType === "action";
  const { target, cue } = resolveDisplayTarget(lineType, identifier, cueOfLine, isContinuation);

  let joined: ReturnType<typeof lexicalRouting> | undefined;
  const joinedRouting = () => {
    if (joined === undefined) {
      joined = lexicalRouting(parent, ctx);
      ctx.recordRead?.({
        kind: "routing",
        value: JSON.stringify(joined),
        node: parent.name,
        from: parent.from,
      });
    }
    return joined;
  };
  const ranges = splitBodyRangeAtBreaks(parent, bodyStart, bodyEnd, ctx, mode);
  const cueDirectives =
    cue !== undefined &&
    [...cue.name, ...(cue.parenthetical ?? [])].some((run) => run.kind === "directive");
  if (
    ranges.length === 1 &&
    !ranges[0]!.pause &&
    !ranges[0]!.onward &&
    !ranges[0]!.leads &&
    !leads
  ) {
    const only = soleExpressionSegment(parent, ranges[0]!, ctx);
    const conditional =
      only &&
      tryLowerInlineConditional(only, ctx, (body) => [
        buildDisplayCall(target, cue, body, ranges[0]!, ctx),
      ]);
    if (conditional) {
      reportInlineIfReading(only!, ctx);
      return [conditional];
    }
  }
  const state: BeatLoweringContext = {
    request,
    target,
    cue,
    leads,
    isContinuation,
    cueDirectives,
    totalRanges: ranges.length,
    joinedRouting,
  };
  const calls: ParsedObject[] = [];
  for (let i = 0; i < ranges.length; i++) {
    lowerBeatRange(ranges[i]!, i, state, calls);
  }
  return calls;
}

export function extractInlineBodyRange(nodeRef: SparkdownSyntaxNodeRef): {
  from: number;
  to: number;
} {
  const colon = getDescendent(["ColonSeparator", "ColonOperator"], nodeRef.node);
  const glue = leadingGlue(nodeRef.node);
  if (glue) return { from: glue.to, to: nodeRef.to };
  if (colon) return { from: colon.to, to: nodeRef.to };
  return { from: nodeRef.from, to: nodeRef.to };
}

export function extractBlockBodyRange(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: SourceReader,
): { from: number; to: number } {
  const { from: start, to, node } = nodeRef;
  const fullText = ctx.read(start, to);
  const lineEndFrom = (pos: number) => {
    const newline = fullText.indexOf("\n", pos - start);
    return newline === -1 ? to : start + newline;
  };
  let headEnd = lineEndFrom(start);
  while (headEnd < to) {
    const comment = blockCommentAround(node, headEnd);
    if (!comment) return { from: headEnd + 1, to };
    headEnd = lineEndFrom(comment.to);
    if (hasBodyContent(node, comment.to, headEnd, ctx)) return { from: comment.to, to };
  }
  return { from: to, to };
}

function blockCommentAround(node: SyntaxNode, pos: number): SyntaxNode | null {
  for (
    let at: SyntaxNode | null = node.resolveInner(pos, 1);
    at && at.from >= node.from && at.name !== node.name;
    at = at.parent
  ) {
    if (at.name === "SparkdownBlockComment") return at;
  }
  return null;
}

export function leadingGlue(node: SyntaxNode): SyntaxNode | null {
  const begin = findExplicitChild(node, `${node.name}_begin`);
  return (begin && getDescendent("LeadingGlue", begin)) ?? null;
}

export function beginsItsText(node: SyntaxNode, ctx: SourceReader): boolean {
  const column = ctx.characterNumber(node.from);
  return /^[ \t]*(?:\|[ \t]*)?$/.test(ctx.read(node.from - column, node.from));
}

function statementLeads(node: SyntaxNode, ctx: LowerContext): boolean {
  const glue = leadingGlue(node);
  if (glue) return !ACTION_STATEMENTS.has(node.name) || beginsItsText(glue, ctx);
  if (!BLOCK_STATEMENTS.has(node.name)) return false;
  const body = extractBlockBodyRange(makeAltNodeRef(node), ctx);
  const first = collectTopLevelInjections(node, body.from, body.to).find(
    (injection) => injection.kind === "leadingGlue",
  );
  return (
    first != null &&
    startsItsLine(first.node, ctx) &&
    !hasBodyContent(node, body.from, first.from, ctx)
  );
}

export function continuationRoutingRead(node: SyntaxNode, ctx: LowerContext): string {
  return JSON.stringify(lexicalRouting(node, ctx));
}

function lexicalRouting(
  node: SyntaxNode,
  ctx: LowerContext,
): { target?: string; cue?: StoryCue } | null {
  let sib = precedingConstruct(node);
  while (sib) {
    const lineType = DISPLAY_LINE_TYPES[sib.name];
    if (!lineType) return null;
    if (lineType === "action" && statementLeads(sib, ctx)) {
      sib = precedingConstruct(sib);
      continue;
    }
    const read = (name: SparkdownNodeName) => {
      const found = getDescendent(name, sib!);
      return found ? ctx.read(found.from, found.to).trim() : undefined;
    };
    if (lineType === "dialogue") {
      const cue = readCueNode(sib, ctx);
      return cue ? { target: "dialogue", cue } : { target: "dialogue" };
    }
    if (lineType === "write") {
      return { target: read("WriteTarget") || undefined };
    }
    return { target: lineType };
  }
  return null;
}

const GLUE_SKIP_SIBLINGS: ReadonlySet<string> = nodeNameSet([
  "Newline",
  "Whitespace",
  "ExtraWhitespace",
  "OptionalWhitespace",
  "RequiredWhitespace",
  "TrailingWhitespace",
  "SparkdownLineComment",
  "SparkdownInlineComment",
  "SparkdownBlockComment",
  "SparkdownBlockCommentOnLine",
  "Tags",
]);

const BRANCH_OPENERS: ReadonlySet<string> = nodeNameSet([
  "LuauIfBlockCondition",
  "LuauElseifBlockCondition",
  "LuauSparkdownExplicitIfCondition",
  "LuauAlternatorSeparator",
]);

const BRANCH_BODIES: ReadonlySet<string> = nodeNameSet([
  "LuauSparkdownIfBlock_content",
  "LuauSparkdownElseifBlock_content",
  "LuauSparkdownElseBlock_content",
  "LuauSparkdownSequentialAlternatorBlock_content",
  "LuauSparkdownAlternatorArmLines_content",
]);

const BRANCHING_BLOCKS: ReadonlySet<string> = nodeNameSet([
  "LuauSparkdownIfBlock",
  "LuauSparkdownSequentialAlternatorBlock",
  "LuauSparkdownConditionalAlternatorBlock",
]);

function precedingConstruct(node: SyntaxNode): SyntaxNode | null {
  let current = node;
  for (;;) {
    let sib = nodeBefore(current);
    while (sib && GLUE_SKIP_SIBLINGS.has(sib.name)) sib = nodeBefore(sib);
    if (sib && !BRANCH_OPENERS.has(sib.name)) return sib;
    if (!current.parent || !BRANCH_BODIES.has(current.parent.name)) {
      return null;
    }
    let block: SyntaxNode | null = current.parent;
    while (block && !BRANCHING_BLOCKS.has(block.name)) block = block.parent;
    if (!block) return null;
    current = block;
  }
}

function displayBeatRanges(node: SyntaxNode, ctx: SourceReader): BeatRange[] | undefined {
  if (!Object.hasOwn(DISPLAY_LINE_TYPES, node.name)) return undefined;
  const nodeRef = {
    node,
    name: node.name,
    from: node.from,
    to: node.to,
  } as unknown as SparkdownSyntaxNodeRef;
  const block = BLOCK_STATEMENTS.has(node.name);
  let { from, to } =
    node.name === "ImplicitAction"
      ? { from: node.from, to: node.to }
      : block
        ? extractBlockBodyRange(nodeRef, ctx)
        : extractInlineBodyRange(nodeRef);
  if (node.name === "InlineAction") {
    const glue = leadingGlue(node);
    if (glue && beginsItsText(glue, ctx)) {
      if (!hasBodyContent(node, from, to, ctx)) return undefined;
    } else if (glue) {
      from = glue.from;
    }
  }
  return splitBodyRangeAtBreaks(node, from, to, ctx, block ? "block" : "inline");
}

export function displayCaptionText(node: SyntaxNode, ctx: SourceReader): string | undefined {
  const ranges = displayBeatRanges(node, ctx);
  if (!ranges) return undefined;
  const last = ranges[ranges.length - 1]!;
  let text = "";
  let pos = last.from;
  for (const injection of collectTopLevelInjections(node, last.from, last.to)) {
    if (!BODY_MARKS.has(injection.kind)) continue;
    if (injection.from > pos) {
      text += applyDisplayEscapes(ctx.read(pos, injection.from));
    }
    pos = Math.max(pos, injection.to);
  }
  if (pos < last.to) text += applyDisplayEscapes(ctx.read(pos, last.to));
  return text;
}
