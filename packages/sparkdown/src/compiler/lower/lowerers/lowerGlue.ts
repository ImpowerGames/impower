import type { CompiledBlock } from "../../documents/annotators/CompilationAnnotator";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";

export function lowerGlue(
  _nodeRef: SparkdownSyntaxNodeRef,
  _ctx: LowerContext,
): CompiledBlock {
  return {};
}
