import type { RangeSet } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import type { SparkdownDocument } from "../classes/SparkdownDocument";
import type { SparkdownAnnotation } from "../classes/SparkdownAnnotation";
import type { Diagnostic as ValidationMark, RuleDiagnostic } from "../classes/annotators/ValidationAnnotator";
import { luauSyntaxDiagnostics } from "../typecheck/luauSyntaxDiagnostics";
import { COVERS_LUAU_SYNTAX, FAST_TIER_ORIGIN } from "../types/DiagnosticOrigin";
import { DiagnosticSeverity, type Range, type SparkDiagnostic } from "../types/SparkDiagnostic";
import { PLACEMENT_CODES, START_SCENE_CODES, VALIDATION_CODE } from "../types/DiagnosticCode";
import { diagnosticMarkup } from "./diagnosticMarkup";
import { LANGUAGE_NAME } from "./languageName";
import { MALFORMED_NUMBER, UNSUPPORTED_INTEGER } from "./numberLiteralMessages";
import { rangeContains, rangeCovers, rangesStartTogether } from "./rangeContains";

export interface LuauSyntaxEntry {
  diagnostic: SparkDiagnostic;
  replacing: boolean;
  ofString: boolean;
  held: boolean;
}

export interface FastTierRelation {
  supersedes?: readonly string[];
  suppressedBy?: readonly string[];
}

export interface RuleDiagnostics {
  diagnostics: SparkDiagnostic[];
  relations: ReadonlyMap<SparkDiagnostic, FastTierRelation>;
}

export interface FastTierDiagnostics extends RuleDiagnostics {
  luauSyntax: readonly LuauSyntaxEntry[];
}

export const NO_RULE_DIAGNOSTICS: RuleDiagnostics = { diagnostics: [], relations: new Map() };

export function ruleDiagnostic(uri: string, range: Range, code: string, rule: RuleDiagnostic): SparkDiagnostic {
  return {
    range,
    severity: rule.severity,
    code,
    message: typeof rule.message === "string" ? rule.message : { ...rule.message },
    ...(rule.data !== undefined ? { data: structuredClone(rule.data) } : {}),
    ...(rule.tags ? { tags: [...rule.tags] } : {}),
    relatedInformation: [{ location: { uri, range }, message: "" }],
    source: LANGUAGE_NAME,
    origin: FAST_TIER_ORIGIN,
  };
}

export function relationOf(rule: RuleDiagnostic): FastTierRelation | undefined {
  if (!rule.supersedes?.length && !rule.suppressedBy?.length) return undefined;
  return {
    ...(rule.supersedes?.length ? { supersedes: rule.supersedes } : {}),
    ...(rule.suppressedBy?.length ? { suppressedBy: rule.suppressedBy } : {}),
  };
}

interface FastTierRelated {
  yielded: Set<SparkDiagnostic>;
  superseded: Set<SparkDiagnostic>;
}

export function heldLuauSyntax(fast: FastTierDiagnostics): SparkDiagnostic[] {
  return fast.luauSyntax.filter((entry) => entry.held).map((entry) => entry.diagnostic);
}

export function relateFastTier(fast: FastTierDiagnostics, others: readonly SparkDiagnostic[]): FastTierRelated {
  const yielded = new Set<SparkDiagnostic>();
  const superseded = new Set<SparkDiagnostic>();
  const held = heldLuauSyntax(fast);
  for (const [diagnostic, { supersedes, suppressedBy }] of fast.relations) {
    if (supersedes?.length) {
      for (const other of others) {
        if (typeof other.code === "string" && supersedes.includes(other.code) && rangesStartTogether(other.range, diagnostic.range)) superseded.add(other);
      }
    }
    if (suppressedBy?.length) {
      const covering = (other: SparkDiagnostic) =>
        other !== diagnostic && typeof other.code === "string" && suppressedBy.includes(other.code) && rangeCovers(other.range, diagnostic.range);
      if (others.some(covering) || fast.diagnostics.some(covering) || held.some(covering)) yielded.add(diagnostic);
    }
  }
  return { yielded, superseded };
}

export interface LuauSyntaxReconciliation {
  withheld: ReadonlySet<SparkDiagnostic>;
  superseded: ReadonlySet<SparkDiagnostic>;
  restored: readonly SparkDiagnostic[];
}

const messageOf = (d: SparkDiagnostic) => (typeof d.message === "string" ? d.message : d.message.value);

const lastTokenOf = (range: Range) => ({ line: range.end.line, character: Math.max(range.end.character - 1, 0) });

function coversAsError(d: SparkDiagnostic): boolean {
  const code = typeof d.code === "string" ? d.code : "";
  return d.severity === DiagnosticSeverity.Error && !PLACEMENT_CODES.has(code) && !START_SCENE_CODES.has(code);
}

export function validationDiagnostics(
  uri: string,
  document: SparkdownDocument,
  validations: RangeSet<SparkdownAnnotation<ValidationMark>>,
  relations?: Map<SparkDiagnostic, FastTierRelation>,
): SparkDiagnostic[] {
  const diagnostics: SparkDiagnostic[] = [];
  const cur = validations.iter();
  while (cur.value) {
    const mark = cur.value.type;
    if (mark.rule) {
      const diagnostic = ruleDiagnostic(uri, document.range(cur.from, cur.to), mark.code ?? VALIDATION_CODE, mark.rule);
      diagnostics.push(diagnostic);
      const relation = relationOf(mark.rule);
      if (relation) relations?.set(diagnostic, relation);
    } else if (mark.message) {
      const range = document.range(cur.from, cur.to);
      if (range) {
        const severity =
          mark.severity === "error"
            ? DiagnosticSeverity.Error
            : mark.severity === "warning"
              ? DiagnosticSeverity.Warning
              : mark.severity === "info"
                ? DiagnosticSeverity.Information
                : DiagnosticSeverity.Warning;
        diagnostics.push({
          range,
          severity,
          code: mark.code ?? VALIDATION_CODE,
          message: diagnosticMarkup(mark.message),
          relatedInformation: [{ location: { uri, range }, message: "" }],
          source: LANGUAGE_NAME,
          origin: FAST_TIER_ORIGIN,
        });
      }
    }
    cur.next();
  }
  return diagnostics;
}

function meetsIn(document: SparkdownDocument, e: Range, d: Range): boolean {
  if (rangeContains(e, d.start) || rangeContains(e, lastTokenOf(d)) || rangeContains(d, e.start)) return true;
  const from = document.offsetAt(e.end);
  const to = document.offsetAt(d.start);
  return from <= to && /^\s*$/.test(document.read(from, to));
}

export function fastTierDiagnostics(
  uri: string,
  document: SparkdownDocument,
  tree: Tree | undefined,
  validations: RangeSet<SparkdownAnnotation<ValidationMark>>,
  options: { luau: boolean; rules?: RuleDiagnostics },
): FastTierDiagnostics {
  const relations = new Map<SparkDiagnostic, FastTierRelation>(options.rules?.relations ?? []);
  const marks = [...validationDiagnostics(uri, document, validations, relations), ...(options.rules?.diagnostics ?? [])];
  if (!options.luau || !tree) {
    return { diagnostics: marks, luauSyntax: [], relations };
  }
  const errors = marks.filter(coversAsError);
  const replaced = new Set<SparkDiagnostic>();
  const luauSyntax: LuauSyntaxEntry[] = [];
  for (const read of luauSyntaxDiagnostics(uri, tree, document.read(0, document.length))) {
    const diagnostic: SparkDiagnostic = {
      range: { start: read.start, end: read.end },
      code: "SyntaxError",
      severity: DiagnosticSeverity.Error,
      message: read.message,
      source: LANGUAGE_NAME,
      origin: FAST_TIER_ORIGIN,
    };
    let replacing = false;
    for (const e of errors) {
      if (messageOf(e) === read.message && meetsIn(document, e.range, diagnostic.range)) {
        replaced.add(e);
        replacing = true;
      }
    }
    luauSyntax.push({ diagnostic, replacing, ofString: !!read.ofString, held: false });
  }
  const remaining = errors.filter((e) => !replaced.has(e));
  for (const entry of luauSyntax) {
    if (entry.replacing || entry.ofString) continue;
    const token = lastTokenOf(entry.diagnostic.range);
    entry.held = remaining.some((e) => rangeContains(e.range, token));
  }
  return {
    diagnostics: [...marks.filter((d) => !replaced.has(d)), ...luauSyntax.filter((entry) => !entry.held).map((entry) => entry.diagnostic)],
    luauSyntax,
    relations,
  };
}

const reportKey = ({ start, end }: Range, message: string) => `${start.line}:${start.character}-${end.line}:${end.character} ${message}`;

function copiesOfMarks(fast: FastTierDiagnostics, covering: readonly SparkDiagnostic[]): SparkDiagnostic[] {
  const marked = new Set<string>();
  for (const mark of fast.diagnostics) {
    if (!coversAsError(mark) || fast.relations.has(mark)) continue;
    const message = messageOf(mark);
    marked.add(reportKey(mark.range, message));
    if (message === UNSUPPORTED_INTEGER) marked.add(reportKey(mark.range, MALFORMED_NUMBER));
  }
  return marked.size === 0 ? [] : covering.filter((e) => marked.has(reportKey(e.range, messageOf(e))));
}

export function reconcileLuauSyntax(
  fast: FastTierDiagnostics,
  others: readonly SparkDiagnostic[],
  document: SparkdownDocument,
): LuauSyntaxReconciliation {
  const covering = others.filter((e) => e.origin !== undefined && COVERS_LUAU_SYNTAX.has(e.origin) && coversAsError(e));
  const withheld = new Set<SparkDiagnostic>();
  const superseded = new Set<SparkDiagnostic>();
  const restored: SparkDiagnostic[] = [];
  if (covering.length === 0) return { withheld, superseded, restored };
  const replacing = new Set<LuauSyntaxEntry>();
  for (const entry of fast.luauSyntax) {
    const message = messageOf(entry.diagnostic);
    for (const e of covering) {
      if (messageOf(e) === message && meetsIn(document, e.range, entry.diagnostic.range)) {
        superseded.add(e);
        replacing.add(entry);
      }
    }
  }
  for (const entry of fast.luauSyntax) {
    if (replacing.has(entry)) {
      if (entry.held) restored.push(entry.diagnostic);
      continue;
    }
    if (entry.held || entry.replacing || entry.ofString) continue;
    const token = lastTokenOf(entry.diagnostic.range);
    if (covering.some((e) => !superseded.has(e) && rangeContains(e.range, token))) withheld.add(entry.diagnostic);
  }
  for (const copy of copiesOfMarks(fast, covering)) superseded.add(copy);
  return { withheld, superseded, restored };
}
