import type { PlacedOutcome } from "../classes/ProjectValidationRunner";
import type { SparkdownDocument } from "../classes/SparkdownDocument";
import type { DiagnosticOrigin } from "../types/DiagnosticOrigin";
import { FAST_TIER_ORIGIN } from "../types/DiagnosticOrigin";
import type { Range, SparkDiagnostic } from "../types/SparkDiagnostic";
import type { Outcome } from "../validators/contracts";
import { heldLuauSyntax, reconcileLuauSyntax, suppresses, suppressibleOf, type FastTierDiagnostics } from "./fastTierDiagnostics";
import { LANGUAGE_NAME } from "./languageName";
import { rangesMeet, rangesStartTogether } from "./rangeContains";

export interface LuauSyntaxTier {
  fastTier: ReadonlyMap<string, FastTierDiagnostics>;
  document(uri: string): SparkdownDocument | undefined;
}

export interface Reconciled {
  diagnostics: { [uri: string]: SparkDiagnostic[] };
  colors: { [uri: string]: Range[] };
}

const diagnosticOf = (
  { uri, range, validator, outcome }: PlacedOutcome & { outcome: Extract<Outcome, { kind: "diagnostic" }> },
): SparkDiagnostic => ({
  range,
  severity: outcome.severity,
  ...(outcome.code ? { code: outcome.code } : {}),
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
  outcomes: readonly PlacedOutcome[],
  luau?: LuauSyntaxTier,
): Reconciled {
  const byUri = new Map<string, PlacedOutcome[]>();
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
  const uris = new Set([...byUri.keys(), ...[...(luau?.fastTier ?? [])].filter(([, fast]) => fast.relations.size > 0).map(([uri]) => uri)]);
  for (const uri of uris) {
    const placed = byUri.get(uri) ?? [];
    const fast = luau?.fastTier.get(uri);
    const relations = fast?.relations;
    const suppress = placed.filter((p) => p.outcome.kind === "suppress");
    const raised = placed.filter(
      (p): p is PlacedOutcome & { outcome: Extract<Outcome, { kind: "diagnostic" }> } => p.outcome.kind === "diagnostic",
    );
    const withdrawn = (code: unknown, range: Range) =>
      typeof code === "string" && suppress.some((p) => (p.outcome as { code: string }).code === code && rangesMeet(range, p.range));
    const earlier = (diagnostics[uri] ?? []).filter((d) => d.origin === FAST_TIER_ORIGIN || !withdrawn(d.code, d.range));
    const left = raised.filter((q) => !withdrawn(q.outcome.code, q.range));
    const entries = [
      ...earlier.map((d) => {
        const relation = relations?.get(d);
        return {
          code: d.code,
          severity: d.severity,
          message: d.message,
          range: d.range,
          fast: d.origin === FAST_TIER_ORIGIN,
          held: false,
          rule: relation?.rule,
          yielding: relation?.suppressedBy,
          suppressedAt: relation?.suppressedAt,
          supersedes: relation?.supersedes,
        };
      }),
      ...left.map((p) => ({ code: p.outcome.code, severity: p.outcome.severity, message: p.outcome.message, range: p.range, fast: false, held: false, rule: undefined, suppressedAt: undefined, yielding: p.outcome.suppressedBy, supersedes: p.outcome.supersedes })),
      ...(fast ? heldLuauSyntax(fast) : []).map((d) => ({ code: d.code, severity: d.severity, message: d.message, range: d.range, fast: true, held: true, rule: undefined, yielding: undefined, suppressedAt: undefined, supersedes: undefined })),
    ];
    const related = [...entries, ...[...(relations ?? [])].map(([d, relation]) => suppressibleOf(d, relation))];
    const superseding = entries.flatMap((entry, i) => (entry.supersedes?.length ? [i] : []));
    const removers = entries.map((entry, i) => {
      const found = new Set<number>();
      const code = entry.code;
      if (typeof code !== "string") return found;
      if (entry.yielding?.length) {
        entries.forEach((other, j) => {
          if (j !== i && !(entry.fast && other.fast) && typeof other.code === "string" && entry.yielding!.includes(other.code) && suppresses(other, entry, related)) found.add(j);
        });
      }
      if (!entry.fast) {
        for (const j of superseding) {
          if (j !== i && entries[j]!.supersedes!.includes(code) && rangesStartTogether(entry.range, entries[j]!.range)) found.add(j);
        }
      }
      return found;
    });
    const reported = removers.map((found): boolean | undefined => (found.size === 0 ? true : undefined));
    for (let changed = true; changed; ) {
      changed = false;
      removers.forEach((found, i) => {
        if (reported[i] !== undefined) return;
        const by = [...found];
        if (by.some((j) => reported[j] === true)) reported[i] = false;
        else if (by.every((j) => reported[j] === false)) reported[i] = true;
        else return;
        changed = true;
      });
    }
    const kept = earlier.filter((_, i) => reported[i] !== false);
    const accepted = left.filter((_, k) => reported[earlier.length + k] !== false).map(diagnosticOf);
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
