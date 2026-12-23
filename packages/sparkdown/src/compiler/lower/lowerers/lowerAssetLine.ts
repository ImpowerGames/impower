import { type SyntaxNode } from "@lezer/common";
import { getDescendents } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendents";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import type { CompiledBlock } from "../types";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import { buildDisplayCall } from "../display/displayCall";
import { directivePart } from "../display/displaySpans";
import { PartObject } from "../display/partObjects";
import { wrapInWeave } from "../weave/blockWrappers";

export function lowerImageLine(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  return buildAssetContent(nodeRef.node, ctx);
}

export function lowerAudioLine(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  return buildAssetContent(nodeRef.node, ctx);
}

export function lowerImageAndAudioLine(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  return buildAssetContent(nodeRef.node, ctx);
}

function buildAssetContent(node: SyntaxNode, ctx: LowerContext): CompiledBlock {
  const content: ParsedObject[] = [];
  const commands = getDescendents(["ImageCommand", "AudioCommand"], node);
  for (const cmd of commands) {
    const run = directivePart(cmd, ctx);
    if (run?.kind === "directive") content.push(new PartObject(run));
  }
  if (content.length === 0) {
    return wrapInWeave(content);
  }
  return wrapInWeave([
    buildDisplayCall(undefined, undefined, content, node, ctx),
  ]);
}
