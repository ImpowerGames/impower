import type { CompiledBlock } from "../types";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import { statementSource } from "../weave/debugMetadata";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import diagnostics from "./lowerInclude.diagnostics.ts";

export function lowerInclude(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  return {
    diagnostics: [
      {
        report: report(diagnostics["stray-include"]),
        source: statementSource(nodeRef, ctx),
      },
    ],
  };
}
