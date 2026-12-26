import { CHOICE_OUTSIDE_CHOOSE_MESSAGE } from "../../diagnostics/compilerDiagnostics";
import { identifierAt, statementSource } from "../weave/debugMetadata";
import { nodeAfter } from "../../syntax/cstTraversal";
import { nodeNameSet } from "../../syntax/ruleNames";
import {
  type ChoiceText,
  choiceTextMarkerKind,
  choiceTextMarkers,
  readChoiceText,
} from "../../syntax/storyBlocks";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { ErrorType } from "../../../inkjs/compiler/Parser/ErrorType";
import {
  Choice,
  ChoiceStartEcho,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Choice";
import { ContentList } from "../../../inkjs/compiler/Parser/ParsedHierarchy/ContentList";
import { Divert } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Divert/Divert";
import { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { NumberExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NumberExpression";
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
import { pieceObjects } from "../display/partObjects";
import {
  inlineGluedAlternatorFrom,
  isInlineGluedAlternator,
  lowerInlineGluedAlternator,
} from "../display/displaySegments";
import { readCueNode } from "../display/cueSource";
import type { StoryCue } from "../../../display/storyParts";
import { lowerTagContent } from "../display/tagContent";
import { currentStatement, recordAlternatorSource } from "../memo/statementShape";
import { wrapInWeave } from "../weave/blockWrappers";

const UNREADABLE_CHOICE_CONDITION_MESSAGE =
  "This condition cannot be read here, so the choice is never offered. Close any bracket left open, or compute the condition into a variable on an earlier line and test that, as in `* if ready Text`.";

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
  start: ContentList;
  inner: ContentList;
  tail: ParsedObject[];
  relowerStart: () => ContentList;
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
    unreadableOpen: SyntaxNode | undefined;
    ctx: LowerContext;
  },
): InkDiagnostic[] {
  const { hasWeaveStyleInlineBrackets, divertNode, unreadableOpen, ctx } = opts;
  const diagnostics: InkDiagnostic[] = [];
  if (!isInsideChoose(node)) {
    diagnostics.push({
      message: CHOICE_OUTSIDE_CHOOSE_MESSAGE,
      severity: ErrorType.Error,
      source: statementSource(node, ctx),
    });
  }
  if (unreadableOpen) {
    diagnostics.push({
      message: UNREADABLE_CHOICE_CONDITION_MESSAGE,
      severity: ErrorType.Error,
      source: statementSource(unreadableOpen, ctx),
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
  if (allContentEmpty && !divertNode && !unreadableOpen) {
    diagnostics.push({
      message:
        "Choice is completely empty. Interpreting as a default fallback choice. Add a divert arrow to remove this warning: * ->",
      severity: ErrorType.Warning,
      source: statementSource(node, ctx),
    });
  }
  if (headerEmpty && hasWeaveStyleInlineBrackets && !unreadableOpen) {
    diagnostics.push({
      message:
        "Blank choice - if you intended a default fallback choice, use the `* ->` syntax",
      severity: ErrorType.Warning,
      source: statementSource(node, ctx),
    });
  }
  const loadProblem = divertNode ? divertLoadShapeProblem(divertNode) : null;
  if (loadProblem) {
    diagnostics.push({
      message: loadProblem,
      severity: ErrorType.Warning,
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
  appendStart: (list: ContentList) => void;
} {
  const startContent = new ContentList();
  const choiceOnlyContent = new ContentList();
  const innerContent = new ContentList();
  const appendStart = (list: ContentList): void => {
    for (const part of text.start) {
      appendNodeContent(part.node, ctx, list, true, part.node.from, part.to);
    }
  };
  appendStart(startContent);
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
  return { startContent, choiceOnlyContent, innerContent, carry, appendStart };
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
  const labelName = getDescendent("LabelDeclarationName", nodeRef.node);
  const identifier = labelName ? identifierAt(labelName, ctx) : null;

  const text = readChoiceText(nodeRef.node);
  const hasWeaveStyleInlineBrackets = text.inner !== null;
  const populated = populateChoiceContent(text, ctx);
  const { startContent, choiceOnlyContent, carry, appendStart } = populated;
  let { innerContent } = populated;

  const divertNode = getDescendent("Divert", nodeRef.node);
  const endsFlow = !divertNode && nextSignificantSiblingIsTerminator(nodeRef.node);
  currentStatement(ctx)?.reads.other.push(`endsFlow:${endsFlow}`);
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
  const echo = chosenTextAsDisplayCall({
    start: startContent,
    inner: innerContent,
    tail: chosenTail,
    relowerStart: () => {
      const fresh = new ContentList();
      appendStart(fresh);
      return fresh;
    },
    endsFlow,
    onward: Boolean(carry),
    cue: (cue && echoWritesWords(text) && readCueNode(cue, ctx)) || undefined,
    ctx,
  });
  if (echo) {
    innerContent = new ContentList();
    for (const obj of echo.inner) innerContent.AddContent(obj);
  } else {
    for (const obj of chosenTail) innerContent.AddContent(obj);
  }

  const choice = new Choice(
    confinedContent(startContent),
    confinedContent(choiceOnlyContent),
    innerContent,
  );
  choice.startEcho = echo?.startEcho ?? null;
  if (choice.startEcho) choice.startEcho.choice = choice;
  recordAlternatorSource(ctx, choice, nodeRef.node);
  choice.repeatsStartContent = echo?.repeatsStartContent ?? true;
  choice.onceOnly = onceOnly;
  choice.hasWeaveStyleInlineBrackets = hasWeaveStyleInlineBrackets;
  choice.indentationDepth = depth;
  if (identifier) choice.identifier = identifier;

  const unreadableOpen = getDescendent("ChoiceUnreadableConditionOpen", nodeRef.node);
  const condition = unreadableOpen
    ? new NumberExpression(false, "bool")
    : collectChoiceCondition(nodeRef.node, ctx);
  if (condition) choice.condition = condition;
  if (startContent.content.length === 0 && choiceOnlyContent.content.length === 0) {
    choice.isInvisibleDefault = true;
  }

  const diagnostics = collectChoiceDiagnostics(
    nodeRef.node,
    startContent,
    choiceOnlyContent,
    innerContent,
    { hasWeaveStyleInlineBrackets, divertNode, unreadableOpen, ctx },
  );
  const block = wrapInWeave([choice]);
  if (diagnostics.length > 0) block.diagnostics = diagnostics;
  return block;
}

function chosenTextAsDisplayCall({
  start,
  inner,
  tail,
  relowerStart,
  endsFlow,
  onward,
  cue,
  ctx,
}: ChoiceEchoRequest): {
  inner: ParsedObject[];
  startEcho: ChoiceStartEcho | null;
  repeatsStartContent: boolean;
} | null {
  const words = endsInSpace(start.content)
    ? withoutLeadingSpace(inner.content.slice())
    : inner.content.slice();
  const hasStart = start.content.length > 0;
  if (!hasStart && words.length === 0) return null;
  const tagged = [...start.content, ...words].some(
    (obj) => obj instanceof Tag,
  );
  const arrow = tail.filter((obj) => !(obj instanceof Text && obj.text === "\n"));
  const open =
    endsFlow ||
    (arrow.length > 0 &&
      arrow.every(
        (obj) => obj instanceof Divert || obj instanceof TunnelOnwards,
      ));
  const target = cue ? "dialogue" : undefined;
  const routesIfShown = Boolean(cue);
  let call: ParsedObject;
  let startEcho: ChoiceStartEcho | null = null;
  if (tagged) {
    const startWords = hasStart ? relowerStart().content.slice() : [];
    call = buildOrderedDisplayCall([...startWords, ...words], ctx, {
      target,
      cue,
      open,
      onward,
      routesIfShown,
    });
  } else {
    startEcho = hasStart ? new ChoiceStartEcho() : null;
    const body = startEcho ? [startEcho, ...words] : words;
    call = buildDisplayCall(target, cue, body, null, ctx, [], {
      open,
      onward,
      routesIfShown,
    });
  }
  const out: ParsedObject[] = [call];
  if (arrow.length > 0) out.push(...tail);
  return { inner: out, startEcho, repeatsStartContent: !tagged };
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

function collectChoiceCondition(
  choiceNode: SyntaxNode,
  ctx: LowerContext,
): Expression | null {
  const condCapture = getDescendent("ChoiceCondition", choiceNode);
  if (!condCapture) return null;
  return lowerExpressionFromContainer(condCapture, ctx, "expression");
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
      for (const obj of lowerInlineGluedAlternator(m.node, ctx)) {
        list.AddContent(obj);
        appended = true;
      }
    } else if (m.kind === "expr") {
      const expr = lowerExpressionFromContainer(m.node, ctx, "expression");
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


const CHOICE_BODY_SKIP: ReadonlySet<string> = nodeNameSet([
  "Newline",
  "Whitespace",
  "ExtraWhitespace",
  "OptionalWhitespace",
  "RequiredWhitespace",
  "EndOfLine",
  "LuauComment",
  "SparkdownLineComment",
  "SparkdownBlockComment",
  "Annotation",
]);

function nextSignificantSiblingIsTerminator(choiceNode: SyntaxNode): boolean {
  let cur = nodeAfter(choiceNode);
  while (cur && CHOICE_BODY_SKIP.has(cur.name)) {
    cur = nodeAfter(cur);
  }
  return cur?.name === "DoneStatement" || cur?.name === "FinStatement";
}
