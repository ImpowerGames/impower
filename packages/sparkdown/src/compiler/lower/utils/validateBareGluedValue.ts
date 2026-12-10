import type { SyntaxNode } from "@lezer/common";
import { ErrorType } from "../../../runtime/Error";
import type { InkDiagnostic } from "../../classes/annotators/CompilationAnnotator";
import { nodeNameSet } from "../../utils/nodeNameSet";
import type { LowerContext } from "../context";
import { makeSource } from "./validateDefineStructure";

const NOT_STORY_TEXT = nodeNameSet([
  "LuauString",
  "LuauDoubleQuotedString",
  "LuauSingleQuotedString",
  "LuauMultilineString",
  "LuauInterpolatedString",
  "Raw",
  "ChoiceStartRawContent",
  "ChoiceOnlyRawContent",
  "ChoiceInnerRawContent",
]);

const KEYWORDS = new Set(["match", "plural"]);

const STRUCK_SPANS = nodeNameSet([
  "Strikethrough",
  "ChoiceStartStrikethrough",
  "ChoiceOnlyStrikethrough",
  "ChoiceInnerStrikethrough",
  "ArmStrikethrough",
  "GluedArmStrikethrough",
]);

const TEXT_UNITS = nodeNameSet(["Word", "Space", "Punctuation", "SpanOpenMark", "SpanCloseMark", "Glue"]);

const CHOICE_TEXT_RUNS = nodeNameSet([
  "ChoiceStartTextContent",
  "ChoiceOnlyTextContent",
  "ChoiceInnerTextContent",
  "ChoiceStartSpanText",
  "ChoiceOnlySpanText",
  "ChoiceInnerSpanText",
]);

const CHOICE_DOTS = nodeNameSet(["ChoiceTextDots"]);

const VALUE_MARKS = nodeNameSet(["SpanOpenMark", "SpanCloseMark", "ChoiceSpanMarkText"]);

function isMark(node: SyntaxNode | null, mark: string, ctx: LowerContext): boolean {
  return node?.name === "Punctuation" && ctx.read(node.from, node.to) === mark;
}

function isSpace(node: SyntaxNode | null, ctx: LowerContext): boolean {
  if (node?.name === "Space") return true;
  return node?.name === "Punctuation" && ctx.read(node.from, node.to).trim() === "";
}

function glueEndingAt(dot: SyntaxNode | null, ctx: LowerContext): boolean {
  const first = dot?.prevSibling ?? null;
  if (!dot || !first || !isMark(dot, ".", ctx) || !isMark(first, ".", ctx)) return false;
  return first.to === dot.from && (first.prevSibling === null || isSpace(first.prevSibling, ctx));
}

function glueStartsAt(nodes: SyntaxNode[], at: number, ctx: LowerContext): boolean {
  const [space, dot, second, after] = [nodes[at], nodes[at + 1], nodes[at + 2], nodes[at + 3]];
  if (!space || !dot || !second || !isSpace(space, ctx) || !isMark(dot, ".", ctx) || !isMark(second, ".", ctx)) return false;
  return dot.to === second.from && (!after || isSpace(after, ctx));
}

function skipSpaces(node: SyntaxNode | null, forward: boolean, ctx: LowerContext): SyntaxNode | null {
  let at = node;
  while (at && isSpace(at, ctx)) at = forward ? at.nextSibling : at.prevSibling;
  return at;
}

function textUnits(container: SyntaxNode, nodes: SyntaxNode[]): void {
  for (let child = container.firstChild; child; child = child.nextSibling) {
    if (TEXT_UNITS.has(child.name) || !child.firstChild) nodes.push(child);
    else textUnits(child, nodes);
  }
}

function textAfter(keyword: SyntaxNode): SyntaxNode[] {
  const nodes: SyntaxNode[] = [];
  const take = (first: SyntaxNode | null) => {
    for (let at = first; at; at = at.nextSibling) {
      if (STRUCK_SPANS.has(at.name) || CHOICE_TEXT_RUNS.has(at.name) || CHOICE_DOTS.has(at.name)) textUnits(at, nodes);
      else nodes.push(at);
    }
  };
  take(keyword.nextSibling);
  let run = keyword.parent;
  while (run && !CHOICE_TEXT_RUNS.has(run.name)) run = run.parent;
  if (run) take(run.nextSibling);
  return nodes;
}

function isValuePart(node: SyntaxNode, ctx: LowerContext): boolean {
  if (node.name === "Word" || VALUE_MARKS.has(node.name)) return true;
  return node.name === "Punctuation" && !isSpace(node, ctx) && !isMark(node, "|", ctx);
}

function bareGluedValue(keyword: SyntaxNode, ctx: LowerContext): { from: number; to: number } | null {
  if (!isSpace(keyword.prevSibling, ctx) || !glueEndingAt(skipSpaces(keyword.prevSibling, false, ctx), ctx)) return null;
  const nodes = textAfter(keyword);
  if (!nodes[0] || !isSpace(nodes[0], ctx)) return null;
  let at = 1;
  while (nodes[at] && isSpace(nodes[at]!, ctx)) at++;
  const value = nodes[at];
  if (!value || !isValuePart(value, ctx) || isMark(value, "(", ctx)) return null;
  let last = value;
  for (at++; nodes[at] && nodes[at]!.from === last.to && isValuePart(nodes[at]!, ctx); at++) last = nodes[at]!;
  while (nodes[at] && isSpace(nodes[at]!, ctx)) at++;
  if (!nodes[at] || !isMark(nodes[at]!, "|", ctx)) return null;
  for (at++; nodes[at]; at++) {
    const node = nodes[at]!;
    if (node.name === "Glue" || glueStartsAt(nodes, at, ctx)) {
      return { from: value.from, to: last.to };
    }
  }
  return null;
}

export function validateBareGluedValues(
  top: SyntaxNode,
  ctx: LowerContext,
): InkDiagnostic[] {
  const diagnostics: InkDiagnostic[] = [];
  const cursor = top.cursor();
  for (let more = true; more; ) {
    if (NOT_STORY_TEXT.has(cursor.name)) {
      more = cursor.next(false);
      continue;
    }
    if (cursor.name === "Word" && KEYWORDS.has(ctx.read(cursor.from, cursor.to))) {
      const keyword = ctx.read(cursor.from, cursor.to);
      const value = bareGluedValue(cursor.node, ctx);
      if (value) {
        diagnostics.push({
          message: `This line looks like a \`${keyword}\` set between \`..\` marks, but it is printed as text because its value has no brackets. If a set was meant, write \`.. ${keyword}(${ctx.read(value.from, value.to)}) | ...\``,
          severity: ErrorType.Warning,
          source: makeSource(value.from, value.to, ctx),
        });
      }
    }
    more = cursor.next();
  }
  return diagnostics;
}
