import { report } from "../../diagnostics/defineDiagnostics.ts";
import { DiagnosticTag } from "../../types/diagnosticTypes";
import type { LowerContext } from "../context";
import { makeSource } from "../weave/debugMetadata";
import diagnostics from "./libraryDeprecations.diagnostics.ts";

type Deprecation = (typeof diagnostics)[keyof typeof diagnostics];

const DEPRECATED_FUNCTIONS: ReadonlyMap<string, Deprecation> = new Map<string, Deprecation>([
  ["math.atan2", diagnostics["deprecated-math-atan2"]],
  ["math.pow", diagnostics["deprecated-math-pow"]],
  ["table.foreach", diagnostics["deprecated-table-foreach"]],
  ["table.foreachi", diagnostics["deprecated-table-foreachi"]],
  ["table.getn", diagnostics["deprecated-table-getn"]],
  ["table.maxn", diagnostics["deprecated-table-maxn"]],
  ["unpack", diagnostics["deprecated-unpack"]],
]);

export const libraryDeprecation = (name: string): Deprecation | undefined => DEPRECATED_FUNCTIONS.get(name);

export function validateStdLibDeprecation(
  resolvedName: string,
  range: { from: number; to: number },
  ctx: LowerContext,
): void {
  const deprecated = libraryDeprecation(resolvedName);
  if (!deprecated) return;
  ctx.diagnostics?.push({
    report: report(deprecated),
    source: makeSource(range.from, range.to, ctx),
    tags: [DiagnosticTag.Deprecated],
  });
}
