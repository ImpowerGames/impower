import { identifierAt } from "../weave/debugMetadata";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { Stitch } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Stitch";
import type { CompiledBlock } from "../types";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import { lowerArguments, reportRepeatedParameters } from "../luau/functionBindings";

export function lowerBranch(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const nameNode = getDescendent("BranchDeclarationName", nodeRef.node);
  if (!nameNode) {
    return {};
  }
  const identifier = identifierAt(nameNode, ctx);
  const args = lowerArguments(nodeRef.node, ctx);
  reportRepeatedParameters(nodeRef.node, ctx);
  const stitch = new Stitch(identifier, [], args, false);
  return { content: [stitch] };
}
