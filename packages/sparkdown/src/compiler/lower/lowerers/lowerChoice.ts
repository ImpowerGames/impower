import { identifierAt, statementSource } from "../weave/debugMetadata";
import { nodeAfter } from "../../syntax/cstTraversal";
import { holdsLineUnderLabel, optionLabelLine } from "../../syntax/optionLabel";
import { nodeNameSet } from "../../syntax/ruleNames";
import {
  BETWEEN_STATEMENTS,
  type ChoiceText,
  choiceTextMarkerKind,
  choiceTextMarkers,
  readChoiceText,
} from "../../syntax/storyBlocks";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { Choice } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Choice";
import {
  ChoiceStartValue,
  ChoiceStartValueRead,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/ChoiceStartValue";
import { ContentList } from "../../../inkjs/compiler/Parser/ParsedHierarchy/ContentList";
import { Divert } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Divert/Divert";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Tag } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Tag";
import { Text } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import { TunnelOnwards } from "../../../inkjs/compiler/Parser/ParsedHierarchy/TunnelOnwards";
import type { CompiledBlock, InkDiagnostic } from "../types";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import { lowerExpressionFromContainer } from "../expression/lowerExpression";
import {
  buildDivert,
  divertLoadShapeProblem,
  withDivertLoad,
} from "../weave/diverts";
import {
  buildDisplayCall,
  buildOrderedDisplayCall,
  displayText,
} from "../display/displayCall";
import {
  collectStoryParts,
  writePartRange,
  type PartPiece,
} from "../display/displaySpans";
import { PartObject, pieceObjects } from "../display/partObjects";
import {
  inlineGluedAlternatorFrom,
  isInlineGluedAlternator,
  lowerInlineGluedAlternator,
} from "../display/displaySegments";
import { interpolationsIn } from "../display/alternators";
import { refusesGluedOptionDivert, refusingShownTargets } from "../display/choiceTargets";
import { readCueNode } from "../display/cueSource";
import type { StoryCue } from "../../../display/storyParts";
import { lowerTagContent } from "../display/tagContent";
import { recordAlternatorSource, recordEndsFlow } from "../memo/statementShape";
import { wrapInWeave } from "../weave/blockWrappers";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import messages from "./lowerChoice.diagnostics.ts";

function isInsideChoose(node: SyntaxNode): boolean {
  let cur: SyntaxNode | null = node.parent;
  while (cur) {
    if (
      cur.name === "LuauSparkdownChooseBlock" ||
      cur.name === "LuauSparkdownChooseThenClause"
    ) {
      return true;
    }
    cur = cur.parent;
  }
  return false;
}

interface ChoiceEchoRequest {
  start: ParsedObject[];
  inner: ContentList;
  tail: ParsedObject[];
  endsFlow: boolean;
  onward: boolean;
  cue: StoryCue | undefined;
  ctx: LowerContext;
}

function buildChoiceTail(
  node: SyntaxNode,
  divertNode: SyntaxNode | undefined,
  hasVisibleText: boolean,
  innerContent: ContentList,
  endsFlow: boolean,
  ctx: LowerContext,
): ParsedObject[] {
  const divertObjects = divertNode ? buildDivert(divertNode, ctx) : [];
  if (divertObjects.length > 0) {
    if (hasVisibleText) {
      const divertMark = getDescendent("DivertMark", divertNode!);
      const pivot = divertMark ? divertMark.from : divertNode!.from;
      const whitespaceBeforeDivert = collectTrailingWhitespace(node, pivot, ctx);
      if (whitespaceBeforeDivert.length > 0) {
        innerContent.AddContent(new Text(whitespaceBeforeDivert));
      }
    }
    return withDivertLoad(divertNode!, divertObjects, ctx, { ownLine: false });
  }
  return !divertNode && !endsFlow ? [new Text("\n")] : [];
}

function collectChoiceDiagnostics(
  node: SyntaxNode,
  startContent: ContentList,
  choiceOnlyContent: ContentList,
  innerContent: ContentList,
  opts: {
    hasWeaveStyleInlineBrackets: boolean;
    divertNode: SyntaxNode | undefined;
    ctx: LowerContext;
  },
): InkDiagnostic[] {
  const { hasWeaveStyleInlineBrackets, divertNode, ctx } = opts;
  const diagnostics: InkDiagnostic[] = [];
  if (!isInsideChoose(node)) {
    diagnostics.push({
      report: report(messages["choice-outside-choose"]),
      source: statementSource(node, ctx),
    });
  }
  const onlyHasAutoNewline =
    innerContent.content.length === 1 &&
    innerContent.content[0] instanceof Text &&
    (innerContent.content[0] as Text).text === "\n";
  const headerEmpty =
    startContent.content.length === 0 && choiceOnlyContent.content.length === 0;
  const allContentEmpty =
    headerEmpty && (innerContent.content.length === 0 || onlyHasAutoNewline);
  const labelLine = optionLabelLine(node);
  const hasNoTextLine = labelLine !== null && !holdsLineUnderLabel(labelLine);
  if (allContentEmpty && !divertNode && !hasNoTextLine) {
    diagnostics.push({
      report: report(messages["empty-choice"]),
      source: statementSource(node, ctx),
    });
  }
  if (headerEmpty && hasWeaveStyleInlineBrackets) {
    diagnostics.push({
      report: report(messages["blank-choice"]),
      source: statementSource(node, ctx),
    });
  }
  const loadProblem = divertNode ? divertLoadShapeProblem(divertNode) : null;
  if (loadProblem) {
    diagnostics.push({
      report: loadProblem,
      source: statementSource(divertNode!, ctx),
    });
  }
  return diagnostics;
}

function populateChoiceContent(
  text: ChoiceText,
  ctx: LowerContext,
): {
  startContent: ContentList;
  choiceOnlyContent: ContentList;
  innerContent: ContentList;
  carry: SyntaxNode | undefined;
} {
  const startContent = new ContentList();
  const choiceOnlyContent = new ContentList();
  const innerContent = new ContentList();
  for (const part of text.start) {
    appendNodeContent(part.node, ctx, startContent, true, part.node.from, part.to);
  }
  const carry = text.inner ? getDescendent("Carry", text.inner) : undefined;
  if (text.inner) {
    if (text.only) {
      appendNodeContent(text.only, ctx, choiceOnlyContent, false, text.only.from, text.only.to);
    }
    if (carry) {
      appendNodeContent(text.inner, ctx, innerContent, false, text.inner.from + 1, carry.from);
      appendNodeContent(text.inner, ctx, innerContent, false, carry.to, text.inner.to);
    } else {
      appendNodeContent(text.inner, ctx, innerContent, false, text.inner.from + 1, text.inner.to);
    }
  }
  return { startContent, choiceOnlyContent, innerContent, carry };
}

export function lowerChoice(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const markNode = getDescendent("ChoiceMark", nodeRef.node);
  const markText = markNode ? ctx.read(markNode.from, markNode.to) : "";
  // value-level: the ChoiceMark token encodes whether this choice is once-only.
  const onceOnly = markText.includes("*");
  // value-level: count nesting marks in the isolated ChoiceMark token.
  const depth = (markText.match(/[*+]/g) ?? []).length || 1;
  const labelLine = optionLabelLine(nodeRef.node);
  const labelName = labelLine && getDescendent("LabelDeclarationName", labelLine);
  const identifier = labelName ? identifierAt(labelName, ctx) : null;

  const text = readChoiceText(nodeRef.node);
  const hasWeaveStyleInlineBrackets = text.inner !== null;
  const populated = populateChoiceContent(text, ctx);
  const { startContent, choiceOnlyContent, carry } = populated;
  let { innerContent } = populated;

  const divertAfterText = getDescendent("Divert", nodeRef.node);
  const divertNode =
    divertAfterText && !refusesGluedOptionDivert(nodeRef.node, divertAfterText, ctx)
      ? divertAfterText
      : undefined;
  const endsFlow = !divertNode && nextSignificantSiblingIsTerminator(nodeRef.node);
  recordEndsFlow(ctx, endsFlow);
  const hasVisibleText =
    startContent.content.length > 0 ||
    choiceOnlyContent.content.length > 0 ||
    innerContent.content.length > 0;
  const chosenTail = buildChoiceTail(
    nodeRef.node,
    divertNode,
    hasVisibleText,
    innerContent,
    endsFlow,
    ctx,
  );

  const cue = getDescendent("ChoiceCue", nodeRef.node);
  const start = evaluatedOnce(startContent);
  const echo = chosenTextAsDisplayCall({
    start: start.repeated,
    inner: innerContent,
    tail: chosenTail,
    endsFlow,
    onward: Boolean(carry),
    cue: (cue && echoWritesWords(text) && readCueNode(cue, ctx)) || undefined,
    ctx,
  });
  if (echo) {
    innerContent = new ContentList();
    for (const obj of echo) innerContent.AddContent(obj);
  } else {
    for (const obj of chosenTail) innerContent.AddContent(obj);
  }

  const choice = new Choice(
    new ContentList(start.offered),
    confinedContent(choiceOnlyContent),
    innerContent,
  );
  recordAlternatorSource(ctx, choice, nodeRef.node);
  choice.onceOnly = onceOnly;
  choice.hasWeaveStyleInlineBrackets = hasWeaveStyleInlineBrackets;
  choice.indentationDepth = depth;
  if (identifier) choice.identifier = identifier;

  if (startContent.content.length === 0 && choiceOnlyContent.content.length === 0) {
    choice.isInvisibleDefault = true;
  }

  const diagnostics = collectChoiceDiagnostics(
    nodeRef.node,
    startContent,
    choiceOnlyContent,
    innerContent,
    { hasWeaveStyleInlineBrackets, divertNode, ctx },
  );
  const block = wrapInWeave([choice]);
  if (diagnostics.length > 0) block.diagnostics = diagnostics;
  return block;
}

function chosenTextAsDisplayCall({
  start,
  inner,
  tail,
  endsFlow,
  onward,
  cue,
  ctx,
}: ChoiceEchoRequest): ParsedObject[] | null {
  const words = endsInSpace(start)
    ? withoutLeadingSpace(inner.content.slice())
    : inner.content.slice();
  const body = [...start, ...words];
  if (body.length === 0) return null;
  const tagged = body.some((obj) => obj instanceof Tag);
  const arrow = tail.filter((obj) => !(obj instanceof Text && obj.text === "\n"));
  const open =
    endsFlow ||
    (arrow.length > 0 &&
      arrow.every(
        (obj) => obj instanceof Divert || obj instanceof TunnelOnwards,
      ));
  const target = cue ? "dialogue" : undefined;
  const routesIfShown = Boolean(cue);
  const call = tagged
    ? buildOrderedDisplayCall(body, ctx, {
        target,
        cue,
        open,
        onward,
        routesIfShown,
      })
    : buildDisplayCall(target, cue, body, null, ctx, [], {
        open,
        onward,
        routesIfShown,
      });
  return arrow.length > 0 ? [call, ...tail] : [call];
}

function evaluatedOnce(start: ContentList): {
  offered: ParsedObject[];
  repeated: ParsedObject[];
} {
  const offered: ParsedObject[] = [];
  const repeated: ParsedObject[] = [];
  let inTag = false;
  for (const obj of start.content) {
    if (obj instanceof Tag) {
      inTag = obj.isStart;
      offered.push(obj);
      repeated.push(new Tag(obj.isStart, obj.inChoice));
    } else if (obj instanceof Text) {
      offered.push(obj);
      repeated.push(new Text(obj.text));
    } else if (obj instanceof PartObject) {
      offered.push(obj);
      repeated.push(new PartObject(obj.part));
    } else {
      const value = new ChoiceStartValue(inTag ? [obj] : displayText([obj]), inTag);
      offered.push(value);
      repeated.push(new ChoiceStartValueRead(value));
    }
  }
  return { offered, repeated };
}

const ECHO_BLANK: ReadonlySet<string> = nodeNameSet([
  "Space",
  "Whitespace",
  "OptionalWhitespace",
  "RequiredWhitespace",
  "ExtraWhitespace",
  "Newline",
]);

const ECHO_SILENT: ReadonlySet<string> = nodeNameSet([
  "AudioCommand",
  "ImageCommand",
  "TextCommand",
  "Carry",
  "Divert",
  "Thread",
  "SpanOpenMark",
  "SpanCloseMark",
]);

function echoWritesWords(text: ChoiceText): boolean {
  const writes = (node: SyntaxNode, from: number, to: number): boolean => {
    if (node.from === node.to || node.to <= from || node.from >= to) return false;
    if (ECHO_SILENT.has(node.name)) return false;
    const marker = choiceTextMarkerKind(node);
    if (marker === "tag" || marker === "comment") return false;
    if (marker === "expr" || isInlineGluedAlternator(node)) return true;
    if (!node.firstChild) return !ECHO_BLANK.has(node.name);
    for (let child: SyntaxNode | null = node.firstChild; child; child = child.nextSibling) {
      if (writes(child, from, to)) return true;
    }
    return false;
  };
  return (
    text.start.some((part) => writes(part.node, part.node.from, part.to)) ||
    (text.inner !== null && writes(text.inner, text.inner.from + 1, text.inner.to))
  );
}

const isSpace = (c: string) => c === " " || c === "\t";

function endsInSpace(objects: readonly ParsedObject[]): boolean {
  const last = objects.at(-1);
  return last instanceof Text && isSpace(last.text.at(-1) ?? "");
}

function withoutLeadingSpace(words: ParsedObject[]): ParsedObject[] {
  const first = words[0];
  if (!(first instanceof Text)) return words;
  let i = 0;
  while (i < first.text.length && isSpace(first.text[i]!)) i += 1;
  if (i === 0) return words;
  const rest = first.text.slice(i);
  return rest ? [new Text(rest), ...words.slice(1)] : words.slice(1);
}

function isChoiceTextOpaque(node: SyntaxNode): boolean {
  return choiceTextMarkerKind(node) !== null || isInlineGluedAlternator(node);
}

function appendNodeContent(
  captureNode: SyntaxNode,
  ctx: LowerContext,
  list: ContentList,
  trimStart = false,
  from = captureNode.from,
  to = captureNode.to,
): boolean {
  const spans = collectStoryParts(captureNode, from, to, ctx, isChoiceTextOpaque);
  const spanCursor = { code: 0, mark: 0 };
  const alternators: SyntaxNode[] = [];
  const findAlternators = (node: SyntaxNode): void => {
    if (choiceTextMarkerKind(node)) return;
    if (isInlineGluedAlternator(node)) {
      alternators.push(node);
      return;
    }
    for (let child = node.firstChild; child; child = child.nextSibling) {
      findAlternators(child);
    }
  };
  findAlternators(captureNode);
  const inRange = [
    ...choiceTextMarkers(captureNode, to).map((m) => ({ ...m, from: m.node.from })),
    ...alternators
      .filter((node) => node.from < to)
      .map((node) => ({ kind: "alt" as const, node, from: inlineGluedAlternatorFrom(node) })),
  ].sort((a, b) => a.from - b.from);

  let appended = false;
  let cursor = from;
  let buffer: PartPiece[] = [];
  const flushBuffer = (): void => {
    const leading = trimStart && list.content.length === 0;
    const pieces = leading ? withoutLeadingWhitespace(buffer) : buffer;
    buffer = [];
    for (const obj of pieceObjects(pieces)) {
      list.AddContent(obj);
      appended = true;
    }
  };
  const flushText = (until: number): void => {
    buffer.push(...writePartRange(spans, cursor, until, ctx, spanCursor));
    cursor = Math.max(cursor, until);
  };
  for (const m of inRange) {
    if (m.from < cursor) continue;
    flushText(m.from);
    flushBuffer();
    if (m.kind === "alt") {
      const interpolations = interpolationsIn(m.node);
      for (const obj of refusingShownTargets(interpolations, ctx, () => lowerInlineGluedAlternator(m.node, ctx))) {
        list.AddContent(obj);
        appended = true;
      }
    } else if (m.kind === "expr") {
      const expr = refusingShownTargets([m.node], ctx, () => lowerExpressionFromContainer(m.node, ctx, "expression"));
      if (expr) {
        expr.outputWhenComplete = true;
        list.AddContent(expr);
        appended = true;
      }
    } else if (m.kind === "tag") {
      const tagContent = getDescendent(["TagContent", "SparkdownExplicitTagContent"], m.node);
      list.AddContent(new Tag(true, true));
      if (tagContent) {
        if (appendTagContent(tagContent, ctx, list)) {
          appended = true;
        }
      }
      list.AddContent(new Tag(false, true));
    }
    cursor = m.node.to;
  }
  flushText(to);
  flushBuffer();
  return appended;
}

function withoutLeadingWhitespace(pieces: readonly PartPiece[]): PartPiece[] {
  const out = [...pieces];
  while (typeof out[0] === "string") {
    const text = out[0].trimStart();
    if (text) {
      out[0] = text;
      break;
    }
    out.shift();
  }
  return out;
}

function confinedContent(list: ContentList): ContentList {
  const out: ParsedObject[] = [];
  let inTag = false;
  for (const obj of list.content) {
    if (obj instanceof Tag) inTag = obj.isStart;
    out.push(...(inTag || obj instanceof Tag ? [obj] : displayText([obj])));
  }
  return new ContentList(out);
}

function appendTagContent(
  tagContent: SyntaxNode,
  ctx: LowerContext,
  list: ContentList,
): boolean {
  let appended = false;
  for (const obj of lowerTagContent(tagContent, ctx)) {
    list.AddContent(obj);
    appended = true;
  }
  return appended;
}

function collectTrailingWhitespace(
  choiceNode: SyntaxNode,
  pivot: number,
  ctx: LowerContext,
): string {
  let i = pivot;
  while (i > choiceNode.from) {
    const ch = ctx.read(i - 1, i);
    if (ch === " " || ch === "\t") {
      i--;
      continue;
    }
    break;
  }
  return ctx.read(i, pivot);
}


function nextSignificantSiblingIsTerminator(choiceNode: SyntaxNode): boolean {
  let cur = nodeAfter(choiceNode);
  while (cur && BETWEEN_STATEMENTS.has(cur.name)) {
    cur = nodeAfter(cur);
  }
  return cur?.name === "DoneStatement" || cur?.name === "FinStatement";
}
