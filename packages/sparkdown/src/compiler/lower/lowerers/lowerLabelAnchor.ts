import { buildDebugMetadata, identifierAt, statementBounds } from "../weave/debugMetadata";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { Gather } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Gather/Gather";
import type { CompiledBlock } from "../types";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import { wrapInWeave } from "../weave/blockWrappers";

export function lowerLabelAnchor(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const nameNode = getDescendent("LabelDeclarationName", nodeRef.node);
  if (!nameNode) return {};
  const identifier = identifierAt(nameNode, ctx);
  const gather = new Gather(identifier, 0);
  const { from, to } = statementBounds(nodeRef.from, nodeRef.to, ctx);
  gather.debugMetadata = buildDebugMetadata(from, to, ctx);
  return wrapInWeave([gather]);
}
