import { ErrorType } from "../../../inkjs/compiler/Parser/ErrorType";
import type { CompiledBlock } from "../types";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import {
  buildDivert,
  divertLoadShapeProblem,
  withDivertLoad,
} from "../weave/diverts";
import { statementSource } from "../weave/debugMetadata";
import { wrapInWeave } from "../weave/blockWrappers";

export function lowerThread(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const objects = buildDivert(nodeRef.node, ctx, { isThread: true });
  const block = wrapInWeave(withDivertLoad(nodeRef.node, objects, ctx));
  const loadProblem = divertLoadShapeProblem(nodeRef.node);
  if (loadProblem) {
    block.diagnostics = [
      {
        message: loadProblem,
        severity: ErrorType.Warning,
        source: statementSource(nodeRef, ctx),
      },
    ];
  }
  return block;
}
