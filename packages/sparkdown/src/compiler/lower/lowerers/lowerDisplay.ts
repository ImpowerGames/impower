import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { SparkdownNodeName, SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import { readCueNode } from "../display/cueSource";
import {
  DISPLAY_LINE_TYPES,
  beginsItsText,
  buildDisplayCalls,
  continuationRoutingRead,
  displayCaptionText,
  extractBlockBodyRange,
  extractInlineBodyRange,
  leadingGlue,
} from "../display/displayCalls";
import {
  hasBodyContent,
  inlineGluedAlternatorFrom,
  isInlineGluedAlternator,
  lowerInlineGluedAlternator,
} from "../display/displaySegments";
import type { CompiledBlock } from "../types";
import { wrapInWeave } from "../weave/blockWrappers";

export {
  DISPLAY_LINE_TYPES,
  continuationRoutingRead,
  displayCaptionText,
  inlineGluedAlternatorFrom,
  isInlineGluedAlternator,
  lowerInlineGluedAlternator,
};

function readIdentifier(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
  name: SparkdownNodeName,
): string | null {
  const node = getDescendent(name, nodeRef.node);
  if (!node) return null;
  return ctx.read(node.from, node.to).trim();
}

export function lowerInlineDialogue(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const cue = readCueNode(nodeRef.node, ctx);
  const { from, to } = extractInlineBodyRange(nodeRef);
  return wrapInWeave(
    buildDisplayCalls({
      parent: nodeRef.node,
      bodyStart: from,
      bodyEnd: to,
      ctx,
      mode: "inline",
      lineType: "dialogue",
      identifier: null,
      cueOfLine: cue,
    }),
  );
}

export function lowerImplicitAction(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  return wrapInWeave(
    buildDisplayCalls({
      parent: nodeRef.node,
      bodyStart: nodeRef.from,
      bodyEnd: nodeRef.to,
      ctx,
      mode: "inline",
      lineType: "action",
      identifier: null,
    }),
  );
}

export function lowerInlineAction(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  let { from, to } = extractInlineBodyRange(nodeRef);
  const glue = leadingGlue(nodeRef.node);
  if (glue && beginsItsText(glue, ctx)) {
    if (!hasBodyContent(nodeRef.node, from, to, ctx)) return {};
  } else if (glue) {
    from = glue.from;
  }
  return wrapInWeave(
    buildDisplayCalls({
      parent: nodeRef.node,
      bodyStart: from,
      bodyEnd: to,
      ctx,
      mode: "inline",
      lineType: "action",
      identifier: null,
    }),
  );
}

export function lowerInlineHeading(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const { from, to } = extractInlineBodyRange(nodeRef);
  return wrapInWeave(
    buildDisplayCalls({
      parent: nodeRef.node,
      bodyStart: from,
      bodyEnd: to,
      ctx,
      mode: "inline",
      lineType: "heading",
      identifier: null,
    }),
  );
}

export function lowerInlineTitle(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const { from, to } = extractInlineBodyRange(nodeRef);
  return wrapInWeave(
    buildDisplayCalls({
      parent: nodeRef.node,
      bodyStart: from,
      bodyEnd: to,
      ctx,
      mode: "inline",
      lineType: "title",
      identifier: null,
    }),
  );
}

export function lowerInlineTransitional(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const { from, to } = extractInlineBodyRange(nodeRef);
  return wrapInWeave(
    buildDisplayCalls({
      parent: nodeRef.node,
      bodyStart: from,
      bodyEnd: to,
      ctx,
      mode: "inline",
      lineType: "transitional",
      identifier: null,
    }),
  );
}

export function lowerInlineWrite(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const target = readIdentifier(nodeRef, ctx, "WriteTarget");
  const { from, to } = extractInlineBodyRange(nodeRef);
  return wrapInWeave(
    buildDisplayCalls({
      parent: nodeRef.node,
      bodyStart: from,
      bodyEnd: to,
      ctx,
      mode: "inline",
      lineType: "write",
      identifier: target,
    }),
  );
}

export function lowerBlockDialogue(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const cue = readCueNode(nodeRef.node, ctx);
  const { from, to } = extractBlockBodyRange(nodeRef, ctx);
  return wrapInWeave(
    buildDisplayCalls({
      parent: nodeRef.node,
      bodyStart: from,
      bodyEnd: to,
      ctx,
      mode: "block",
      lineType: "dialogue",
      identifier: null,
      cueOfLine: cue,
    }),
  );
}

export function lowerBlockAction(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const { from, to } = extractBlockBodyRange(nodeRef, ctx);
  return wrapInWeave(
    buildDisplayCalls({
      parent: nodeRef.node,
      bodyStart: from,
      bodyEnd: to,
      ctx,
      mode: "block",
      lineType: "action",
      identifier: null,
    }),
  );
}

export function lowerBlockHeading(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const { from, to } = extractBlockBodyRange(nodeRef, ctx);
  return wrapInWeave(
    buildDisplayCalls({
      parent: nodeRef.node,
      bodyStart: from,
      bodyEnd: to,
      ctx,
      mode: "block",
      lineType: "heading",
      identifier: null,
    }),
  );
}

export function lowerBlockTitle(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const { from, to } = extractBlockBodyRange(nodeRef, ctx);
  return wrapInWeave(
    buildDisplayCalls({
      parent: nodeRef.node,
      bodyStart: from,
      bodyEnd: to,
      ctx,
      mode: "block",
      lineType: "title",
      identifier: null,
    }),
  );
}

export function lowerBlockTransitional(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const { from, to } = extractBlockBodyRange(nodeRef, ctx);
  return wrapInWeave(
    buildDisplayCalls({
      parent: nodeRef.node,
      bodyStart: from,
      bodyEnd: to,
      ctx,
      mode: "block",
      lineType: "transitional",
      identifier: null,
    }),
  );
}

export function lowerBlockWrite(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const target = readIdentifier(nodeRef, ctx, "WriteTarget");
  const { from, to } = extractBlockBodyRange(nodeRef, ctx);
  return wrapInWeave(
    buildDisplayCalls({
      parent: nodeRef.node,
      bodyStart: from,
      bodyEnd: to,
      ctx,
      mode: "block",
      lineType: "write",
      identifier: target,
    }),
  );
}
