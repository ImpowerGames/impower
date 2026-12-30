import type { SyntaxNode } from "@lezer/common";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { amendFormOf, amendHeaderOf } from "../../syntax/amendHeaders";
import { blockIsClosed } from "../../syntax/braceBlocks";
import { defineBody } from "../../syntax/defineSyntax";
import type { InkDiagnostic } from "../../types/diagnosticTypes";
import type { LowerContext } from "../context";
import { makeSource } from "../weave/debugMetadata";
import diagnostics from "./validateAmendStructure.diagnostics.ts";

export function amendStructureProblems(
  node: SyntaxNode,
  ctx: LowerContext,
  headerLine: { from: number; to: number },
): InkDiagnostic[] | undefined {
  const header = amendHeaderOf(node, headerLine, (from, to) => ctx.read(from, to));
  if (!header) return undefined;
  const body = defineBody(node);
  if (!body || blockIsClosed(body)) return [];
  return [
    {
      report: report(diagnostics["unclosed-amendment"], { mode: header.mode, form: amendFormOf(header) }),
      source: makeSource(headerLine.from, headerLine.to, ctx),
    },
  ];
}
