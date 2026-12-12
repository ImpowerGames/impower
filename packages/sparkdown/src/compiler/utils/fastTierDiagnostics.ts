import type { RangeSet } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import GRAMMAR_DEFINITION from "../../../language/sparkdown.language-grammar.json";
import type { SparkdownDocument } from "../classes/SparkdownDocument";
import type { SparkdownAnnotation } from "../classes/SparkdownAnnotation";
import type { Diagnostic as ValidationMark } from "../classes/annotators/ValidationAnnotator";
import { luauSyntaxDiagnostics } from "../typecheck/luauSyntaxDiagnostics";
import { COVERS_LUAU_SYNTAX, FAST_TIER_ORIGIN } from "../types/DiagnosticOrigin";
import { DiagnosticSeverity, type MarkupContent, type Range, type SparkDiagnostic } from "../types/SparkDiagnostic";
import { isPlacementMessage } from "./declarationPlacement";
import { isStartSceneMessage } from "./startScene";

const LANGUAGE_NAME = GRAMMAR_DEFINITION.name.toLowerCase();

export interface LuauSyntaxEntry {
  diagnostic: SparkDiagnostic;
  replacing: boolean;
  ofString: boolean;
  held: boolean;
}

export interface FastTierDiagnostics {
  diagnostics: SparkDiagnostic[];
  luauSyntax: readonly LuauSyntaxEntry[];
}

export interface LuauSyntaxReconciliation {
  withheld: ReadonlySet<SparkDiagnostic>;
  superseded: ReadonlySet<SparkDiagnostic>;
  restored: readonly SparkDiagnostic[];
}

function diagnosticMarkup(message: string): MarkupContent {
  return { kind: message.replace(/`[^`]*`/g, "").includes("<") ? "plaintext" : "markdown", value: message };
}

function rangeContains(range: Range, position: { line: number; character: number }): boolean {
  const { start, end } = range;
  const afterStart = position.line > start.line || (position.line === start.line && position.character >= start.character);
  const beforeEnd = position.line < end.line || (position.line === end.line && position.character <= end.character);
  return afterStart && beforeEnd;
}

const messageOf = (d: SparkDiagnostic) => (typeof d.message === "string" ? d.message : d.message.value);

const lastTokenOf = (range: Range) => ({ line: range.end.line, character: Math.max(range.end.character - 1, 0) });

function coversAsError(d: SparkDiagnostic): boolean {
  const message = messageOf(d);
  return d.severity === DiagnosticSeverity.Error && !isPlacementMessage(message) && !isStartSceneMessage(message);
}

export function validationDiagnostics(
  uri: string,
  document: SparkdownDocument,
  validations: RangeSet<SparkdownAnnotation<ValidationMark>>,
): SparkDiagnostic[] {
  const diagnostics: SparkDiagnostic[] = [];
  const cur = validations.iter();
  while (cur.value) {
    const mark = cur.value.type;
    if (mark.message) {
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
  options: { luau: boolean },
): FastTierDiagnostics {
  const marks = validationDiagnostics(uri, document, validations);
  if (!options.luau || !tree) {
    return { diagnostics: marks, luauSyntax: [] };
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
  };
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
  return { withheld, superseded, restored };
}
