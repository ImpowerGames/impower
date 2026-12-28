import type { SyntaxNode } from "@lezer/common";
import { amendFormOf, amendHeaderOf } from "../../syntax/amendHeaders";
import { blockIsClosed } from "../../syntax/braceBlocks";
import { defineBody } from "../../syntax/defineSyntax";
import type { InkDiagnostic } from "../../types/diagnosticTypes";
import { ErrorType } from "../../types/Error";
import type { LowerContext } from "../context";
import { makeSource } from "../weave/debugMetadata";

export function amendStructureProblems(
  node: SyntaxNode,
  ctx: LowerContext,
  headerLine: { from: number; to: number },
): InkDiagnostic[] | undefined {
  const header = amendHeaderOf(node, headerLine, (from, to) => ctx.read(from, to));
  if (!header) return undefined;
  const body = defineBody(node);
  if (!body || blockIsClosed(body)) return [];
  const { mode } = header;
  return [
    {
      message: `This \`${mode}\` is missing its closing \`}\`: \`${amendFormOf(header)}\`. Without it, every line up to the next \`scene\` or \`branch\`, or the end of the file, is read as part of this \`${mode}\`.`,
      severity: ErrorType.Warning,
      source: makeSource(headerLine.from, headerLine.to, ctx),
    },
  ];
}
