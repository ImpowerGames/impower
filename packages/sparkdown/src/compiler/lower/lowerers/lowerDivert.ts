import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { ErrorType } from "../../../inkjs/compiler/Parser/ErrorType";
import type { CompiledBlock, InkDiagnostic } from "../types";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import {
  buildDivert,
  divertLoadShapeProblem,
  withDivertLoad,
} from "../weave/diverts";
import { statementSource } from "../weave/debugMetadata";
import { wrapInWeave } from "../weave/blockWrappers";

export function emptyDivertDiagnostic(
  node: { from: number; to: number },
  ctx: LowerContext,
): InkDiagnostic {
  return {
    message: "Empty diverts (->) are only valid on choices (e.g. `* ->`).",
    severity: ErrorType.Warning,
    source: statementSource(node, ctx),
  };
}

export function lowerDivert(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const objects = buildDivert(nodeRef.node, ctx);
  const block = wrapInWeave(withDivertLoad(nodeRef.node, objects, ctx));
  const source = statementSource(nodeRef, ctx);
  if (objects.length === 0) {
    const hasTarget = !!getDescendent("DivertTarget", nodeRef.node);
    const hasTunnelMark = !!getDescendent("TunnelMark", nodeRef.node);
    const hasStrayText = !!getDescendent(
      ["DivertUnknown", "DivertBracketClose", "ArmUnknown"],
      nodeRef.node,
    );
    if (!hasTarget && !hasTunnelMark && !hasStrayText) {
      block.diagnostics = [emptyDivertDiagnostic(nodeRef, ctx)];
    }
  }
  const loadProblem = divertLoadShapeProblem(nodeRef.node);
  if (loadProblem) {
    block.diagnostics = [
      ...(block.diagnostics ?? []),
      { message: loadProblem, severity: ErrorType.Warning, source },
    ];
  }
  return block;
}
