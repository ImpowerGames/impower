import type { SyntaxNode } from "@lezer/common";
import type { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import type { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import type { AstExpr, AstExprSparkdownStoryText } from "../../typecheck/Ast";
import { appendPart, type StoryPart } from "../../../display/storyParts";
import type { LowerContext } from "../context";
import {
  applyDisplayEscapes,
  collectStoryParts,
  writePartRange,
  type PartCursor,
} from "../display/displaySpans";
import { PartsExpression, pieceObjects, valueObjects } from "../display/partObjects";

export const STORY_TEXT_INTERPOLATION = "LuauStoryTextInterpolation";

const isInterpolation = (node: SyntaxNode): boolean => node.name === STORY_TEXT_INTERPOLATION;

function interpolationNodes(node: SyntaxNode, found: SyntaxNode[] = []): SyntaxNode[] {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (isInterpolation(child)) found.push(child);
    else interpolationNodes(child, found);
  }
  return found;
}

export function storyTextContent(node: SyntaxNode): { from: number; to: number } {
  let from = node.from;
  let to = node.to;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === `${node.name}_begin`) from = child.to;
    else if (child.name === `${node.name}_end`) to = child.from;
  }
  return { from, to };
}

export function storyTextRun(
  node: SyntaxNode,
  ctx: Pick<LowerContext, "read">,
): { from: number; to: number; text: string } | undefined {
  if (interpolationNodes(node).length > 0) return undefined;
  const { from, to } = storyTextContent(node);
  const positions: number[] = [];
  const pieces = writePartRange(collectStoryParts(node, from, to, ctx), from, to, ctx, undefined, positions);
  if (pieces.some((piece) => typeof piece !== "string" && piece.kind !== "tag")) return undefined;
  const text = pieces.filter((piece): piece is string => typeof piece === "string").join("");
  // value-level: the literal's text the grammar isolated, refused when an escape would make its shown text differ from its source
  if (!text || text.includes("\\") || positions.length !== text.length) return undefined;
  const start = positions[0]!;
  if (positions.some((position, index) => position !== start + index)) return undefined;
  return { from: start, to: start + text.length, text };
}

export function lowerStoryText(
  expr: AstExprSparkdownStoryText,
  lower: (expr: AstExpr) => Expression | null,
  ctx: LowerContext,
): Expression {
  const node = expr.source.node as SyntaxNode;
  const { from, to } = storyTextContent(node);
  const codes = collectStoryParts(node, from, to, ctx, isInterpolation);
  const cursor: PartCursor = { code: 0, mark: 0 };
  const objects: ParsedObject[] = [];
  let at = from;
  const writeText = (end: number) => {
    const pieces = writePartRange(codes, at, end, ctx, cursor);
    objects.push(...pieceObjects(pieces.map((piece) => (typeof piece === "string" ? applyDisplayEscapes(piece) : piece))));
  };
  interpolationNodes(node).forEach((interpolation, index) => {
    writeText(interpolation.from);
    const inner = expr.expressions[index];
    const lowered = inner ? lower(inner) : null;
    if (lowered) {
      lowered.outputWhenComplete = true;
      objects.push(...valueObjects(lowered));
    }
    at = interpolation.to;
  });
  writeText(to);
  return new PartsExpression(objects);
}

export function staticStoryText(
  expr: AstExprSparkdownStoryText,
  ctx: Pick<LowerContext, "read">,
): StoryPart[] | undefined {
  const node = expr.source.node as SyntaxNode;
  if (interpolationNodes(node).length > 0) return undefined;
  const { from, to } = storyTextContent(node);
  const parts: StoryPart[] = [];
  for (const piece of writePartRange(collectStoryParts(node, from, to, ctx), from, to, ctx)) {
    appendPart(parts, typeof piece === "string" ? { kind: "text", text: applyDisplayEscapes(piece) } : piece);
  }
  return parts;
}
