import type { SparkdownDocument } from "../classes/SparkdownDocument";
import type { DiagnosticOrigin } from "../types/DiagnosticOrigin";
import { FAST_TIER_ORIGIN } from "../types/DiagnosticOrigin";
import type { Position, Range, SparkDiagnostic } from "../types/SparkDiagnostic";
import type { Outcome } from "../validators/contracts";
import { reconcileLuauSyntax, type FastTierDiagnostics } from "./fastTierDiagnostics";
import { LANGUAGE_NAME } from "./languageName";

export interface ReconciledOutcome {
  uri: string;
  range: Range;
  validator: string;
  outcome: Outcome;
}

export interface LuauSyntaxTier {
  fastTier: ReadonlyMap<string, FastTierDiagnostics>;
  document(uri: string): SparkdownDocument | undefined;
}

export interface Reconciled {
  diagnostics: { [uri: string]: SparkDiagnostic[] };
  colors: { [uri: string]: Range[] };
}

const before = (a: Position, b: Position) => a.line < b.line || (a.line === b.line && a.character <= b.character);

export const rangesMeet = (a: Range, b: Range): boolean => before(a.start, b.end) && before(b.start, a.end);

export const rangeCovers = (outer: Range, inner: Range): boolean =>
  before(outer.start, inner.start) && before(inner.end, outer.end);

const diagnosticOf = (
  { uri, range, validator, outcome }: ReconciledOutcome & { outcome: Extract<Outcome, { kind: "diagnostic" }> },
): SparkDiagnostic => ({
  range,
  severity: outcome.severity,
  code: outcome.code,
  message: typeof outcome.message === "string" ? outcome.message : { ...outcome.message },
  ...(outcome.data !== undefined ? { data: structuredClone(outcome.data) } : {}),
  ...(outcome.tags ? { tags: [...outcome.tags] } : {}),
  relatedInformation: outcome.relatedInformation
    ? outcome.relatedInformation.map((info) => ({ ...info }))
    : [{ location: { uri, range }, message: "" }],
  source: LANGUAGE_NAME,
  origin: validator as DiagnosticOrigin,
});

export function reconcileDiagnostics(
  existing: { readonly [uri: string]: readonly SparkDiagnostic[] },
  outcomes: readonly ReconciledOutcome[],
  luau?: LuauSyntaxTier,
): Reconciled {
  const byUri = new Map<string, ReconciledOutcome[]>();
  for (const placed of outcomes) {
    let list = byUri.get(placed.uri);
    if (!list) {
      list = [];
      byUri.set(placed.uri, list);
    }
    list.push(placed);
  }
  const diagnostics: { [uri: string]: SparkDiagnostic[] } = {};
  const colors: { [uri: string]: Range[] } = {};
  for (const [uri, list] of Object.entries(existing)) {
    diagnostics[uri] = [...list];
  }
  for (const [uri, placed] of byUri) {
    const suppress = placed.filter((p) => p.outcome.kind === "suppress");
    const raised = placed.filter(
      (p): p is ReconciledOutcome & { outcome: Extract<Outcome, { kind: "diagnostic" }> } => p.outcome.kind === "diagnostic",
    );
    const earlier = diagnostics[uri] ?? [];
    const surviving: typeof raised = [];
    for (const p of raised) {
      const yielding = p.outcome.suppressedBy;
      const covered = (code: unknown, range: Range) =>
        typeof code === "string" && !!yielding?.includes(code) && rangeCovers(range, p.range);
      if (earlier.some((d) => covered(d.code, d.range)) || surviving.some((q) => covered(q.outcome.code, q.range))) {
        continue;
      }
      surviving.push(p);
    }
    const removes = (code: unknown, range: Range, self?: ReconciledOutcome) =>
      typeof code === "string" &&
      (suppress.some((p) => (p.outcome as { code: string }).code === code && rangesMeet(range, p.range)) ||
        surviving.some((p) => p !== self && !!p.outcome.supersedes?.includes(code) && rangesMeet(range, p.range)));
    const kept = earlier.filter((d) => d.origin === FAST_TIER_ORIGIN || !removes(d.code, d.range));
    const accepted = surviving.filter((p) => !removes(p.outcome.code, p.range, p)).map(diagnosticOf);
    for (const p of placed) {
      if (p.outcome.kind === "color") (colors[uri] ??= []).push(p.range);
    }
    if (kept.length > 0 || accepted.length > 0 || diagnostics[uri]) {
      diagnostics[uri] = [...kept, ...accepted];
    }
  }
  if (luau) {
    for (const [uri, fast] of luau.fastTier) {
      const list = diagnostics[uri];
      const document = luau.document(uri);
      if (!list || !document) continue;
      const { withheld, superseded, restored } = reconcileLuauSyntax(fast, list, document);
      if (withheld.size > 0 || superseded.size > 0 || restored.length > 0) {
        diagnostics[uri] = [...list.filter((d) => !withheld.has(d) && !superseded.has(d)), ...restored];
      }
    }
  }
  return { diagnostics, colors };
}
