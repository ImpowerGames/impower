import { identifierAt } from "../weave/debugMetadata";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { Knot } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Knot";
import type { CompiledBlock } from "../types";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import { lowerArguments, reportRepeatedParameters } from "../luau/functionBindings";

export function lowerScene(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const nameNode = getDescendent("SceneDeclarationName", nodeRef.node);
  if (!nameNode) {
    return {};
  }
  const identifier = identifierAt(nameNode, ctx);
  const args = lowerArguments(nodeRef.node, ctx);
  reportRepeatedParameters(nodeRef.node, ctx);
  const knot = new Knot(identifier, [], args, false);
  return { content: [knot] };
}
