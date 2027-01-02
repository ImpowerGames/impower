import {
  FAST_TIER_ORIGIN,
  DiagnosticSeverity,
  type DiagnosticOrigin,
  type Outcome,
  type PlacedOutcome,
  type Range,
  type SparkDiagnostic,
  type SuppressionScope,
} from "../types/diagnosticTypes";
import { LANGUAGE_NAME, type DiagnosticDocument } from "../types/documentTypes";
import { rangesMeet, rangesStartTogether } from "./compilerDiagnostics";
import {
  heldLuauSyntax,
  reconcileLuauSyntax,
  suppresses,
  suppressibleOf,
  type FastTierDiagnostics,
  type FastTierRelation,
} from "./fastTierDiagnostics";
import { publishedDataField, publishedPlaces, wordingOfReport } from "./wordedDiagnostics";

export interface LuauSyntaxTier {
  fastTier: ReadonlyMap<string, FastTierDiagnostics>;
  document(uri: string): DiagnosticDocument | undefined;
}

export interface Reconciled {
  diagnostics: { [uri: string]: SparkDiagnostic[] };
  colors: { [uri: string]: Range[] };
}

type DiagnosticOutcome = PlacedOutcome & { outcome: Extract<Outcome, { kind: "diagnostic" }> };

interface ReconcileEntry {
  code: number | string | undefined;
  severity: DiagnosticSeverity | undefined;
  message: SparkDiagnostic["message"];
  data: unknown;
  range: Range;
  fast: boolean;
  held: boolean;
  rule: string | undefined;
  yielding: readonly string[] | undefined;
  suppressedAt: SuppressionScope<Range> | undefined;
  supersedes: readonly string[] | undefined;
}

const isSupersededBy = ({ outcome: { supersedes }, range }: DiagnosticOutcome, d: SparkDiagnostic): boolean =>
  typeof d.code === "string" && !!supersedes?.includes(d.code) && rangesStartTogether(d.range, range);

const isError = ({ severity }: SparkDiagnostic): boolean => (severity ?? DiagnosticSeverity.Error) === DiagnosticSeverity.Error;

const reportedAmong = (placed: DiagnosticOutcome, earlier: readonly SparkDiagnostic[]): DiagnosticOutcome => {
  const { outcome } = placed;
  return outcome.reportOverError && earlier.some((d) => isError(d) && isSupersededBy(placed, d))
    ? { ...placed, outcome: { ...outcome, report: outcome.reportOverError } }
    : placed;
};

const diagnosticOf = ({ uri, range, validator, outcome }: DiagnosticOutcome): SparkDiagnostic => {
  const { code, severity, message } = wordingOfReport(outcome.report);
  return {
    range,
    severity,
    ...(code ? { code } : {}),
    message,
    ...publishedDataField(outcome.data, outcome.report),
    ...(outcome.tags ? { tags: [...outcome.tags] } : {}),
    relatedInformation: publishedPlaces(outcome.relatedInformation, { uri, range }, outcome.report),
    source: LANGUAGE_NAME,
    origin: validator as DiagnosticOrigin,
  };
};

function groupOutcomesByUri(outcomes: readonly PlacedOutcome[]): Map<string, PlacedOutcome[]> {
  const byUri = new Map<string, PlacedOutcome[]>();
  for (const placed of outcomes) {
    let list = byUri.get(placed.uri);
    if (!list) {
      list = [];
      byUri.set(placed.uri, list);
    }
    list.push(placed);
  }
  return byUri;
}

function buildReconcileEntries(
  earlier: readonly SparkDiagnostic[],
  left: readonly DiagnosticOutcome[],
  fast: FastTierDiagnostics | undefined,
  relations: ReadonlyMap<SparkDiagnostic, FastTierRelation> | undefined,
): ReconcileEntry[] {
  return [
    ...earlier.map((d): ReconcileEntry => {
      const relation = relations?.get(d);
      return {
        code: d.code,
        severity: d.severity,
        message: d.message,
        data: d.data,
        range: d.range,
        fast: d.origin === FAST_TIER_ORIGIN,
        held: false,
        rule: relation?.rule,
        yielding: relation?.suppressedBy,
        suppressedAt: relation?.suppressedAt,
        supersedes: relation?.supersedes,
      };
    }),
    ...left.map((p): ReconcileEntry => ({
      ...wordingOfReport(p.outcome.report),
      data: { values: p.outcome.report.values },
      range: p.range,
      fast: false,
      held: false,
      rule: undefined,
      suppressedAt: undefined,
      yielding: p.outcome.suppressedBy,
      supersedes: p.outcome.supersedes,
    })),
    ...(fast ? heldLuauSyntax(fast) : []).map((d): ReconcileEntry => ({
      code: d.code,
      severity: d.severity,
      message: d.message,
      data: d.data,
      range: d.range,
      fast: true,
      held: true,
      rule: undefined,
      yielding: undefined,
      suppressedAt: undefined,
      supersedes: undefined,
    })),
  ];
}

function resolveReportedEntries(
  entries: readonly ReconcileEntry[],
  relations: ReadonlyMap<SparkDiagnostic, FastTierRelation> | undefined,
): (boolean | undefined)[] {
  const related = [...entries, ...[...(relations ?? [])].map(([d, relation]) => suppressibleOf(d, relation))];
  const superseding = entries.flatMap((entry, i) => (entry.supersedes?.length ? [i] : []));
  const removers = entries.map((entry, i) => {
    const found = new Set<number>();
    const code = entry.code;
    if (typeof code !== "string") return found;
    if (entry.yielding?.length) {
      entries.forEach((other, j) => {
        if (
          j !== i &&
          !(entry.fast && other.fast) &&
          typeof other.code === "string" &&
          entry.yielding!.includes(other.code) &&
          suppresses(other, entry, related)
        ) {
          found.add(j);
        }
      });
    }
    if (!entry.fast) {
      for (const j of superseding) {
        if (j !== i && entries[j]!.supersedes!.includes(code) && rangesStartTogether(entry.range, entries[j]!.range)) {
          found.add(j);
        }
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
  return reported;
}

function reconcileUri(
  uri: string,
  placed: readonly PlacedOutcome[],
  fast: FastTierDiagnostics | undefined,
  diagnostics: { [uri: string]: SparkDiagnostic[] },
  colors: { [uri: string]: Range[] },
): void {
  const relations = fast?.relations;
  const suppress = placed.filter((p) => p.outcome.kind === "suppress");
  const raised = placed.filter((p): p is DiagnosticOutcome => p.outcome.kind === "diagnostic");
  const withdrawn = (code: unknown, range: Range) =>
    typeof code === "string" && suppress.some((p) => (p.outcome as { code: string }).code === code && rangesMeet(range, p.range));
  const earlier = (diagnostics[uri] ?? []).filter((d) => d.origin === FAST_TIER_ORIGIN || !withdrawn(d.code, d.range));
  const applies = (q: DiagnosticOutcome) => !q.outcome.onlySuperseding || earlier.some((d) => isSupersededBy(q, d));
  const left = raised.filter((q) => !withdrawn(q.outcome.report.code, q.range) && applies(q));
  const entries = buildReconcileEntries(earlier, left, fast, relations);
  const reported = resolveReportedEntries(entries, relations);
  const kept = earlier.filter((_, i) => reported[i] !== false);
  const accepted = left.filter((_, k) => reported[earlier.length + k] !== false).map((p) => diagnosticOf(reportedAmong(p, earlier)));
  for (const p of placed) {
    if (p.outcome.kind === "color") (colors[uri] ??= []).push(p.range);
  }
  if (kept.length > 0 || accepted.length > 0 || diagnostics[uri]) {
    diagnostics[uri] = [...kept, ...accepted];
  }
}

export function reconcileDiagnostics(
  existing: { readonly [uri: string]: readonly SparkDiagnostic[] },
  outcomes: readonly PlacedOutcome[],
  luau?: LuauSyntaxTier,
): Reconciled {
  const byUri = groupOutcomesByUri(outcomes);
  const diagnostics: { [uri: string]: SparkDiagnostic[] } = {};
  const colors: { [uri: string]: Range[] } = {};
  for (const [uri, list] of Object.entries(existing)) {
    diagnostics[uri] = [...list];
  }
  const uris = new Set([
    ...byUri.keys(),
    ...[...(luau?.fastTier ?? [])].filter(([, fast]) => fast.relations.size > 0).map(([uri]) => uri),
  ]);
  for (const uri of uris) {
    reconcileUri(uri, byUri.get(uri) ?? [], luau?.fastTier.get(uri), diagnostics, colors);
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
