import type { RangeSet } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import {
  COVERS_LUAU_SYNTAX,
  DiagnosticSeverity,
  FAST_TIER_ORIGIN,
  mapScope,
  SYNTAX_ERROR_CODE,
  VALIDATION_CODE,
  type AnnotatedRangeValue,
  type LuauSyntaxDiagnostic,
  type Range,
  type RuleDiagnostic,
  type ShadowedTypeData,
  type SparkDiagnostic,
  type SuppressionScope,
  type ValidationMark,
} from "../types/diagnosticTypes";
import { LANGUAGE_NAME, type DiagnosticDocument } from "../types/documentTypes";
import { PLACEMENT_CODES } from "../syntax/declarationPlacement";
import { MALFORMED_NUMBER } from "../syntax/literals";
import literalDiagnostics from "../syntax/literals.diagnostics.ts";
import { UNCLOSED_BLOCK_CODES } from "../syntax/storyBlocks";
import startSceneParameterDiagnostics from "../validators/script/startSceneParameters.diagnostics.ts";
import startSceneDiagnostics from "../validators/statement/startScene.diagnostics.ts";
import {
  rangeContains,
  rangeCovers,
  rangesMeet,
  rangesOverlap,
  rangesStartTogether,
} from "./compilerDiagnostics";
import { diagnosticMarkup } from "./defineDiagnostics.ts";
import { DUPLICATE_NAME_CODES } from "./loweringCodes";
import { isLineInFlow, KEYWORD_LINE_CODES, oneReportPerKeywordLine } from "./keywordLineDiagnostics";
import { publishedDataField, publishedPlaces, publishedReport, withWordedLines, wordedText, wordingOfReport } from "./wordedDiagnostics";

const START_SCENE_CODES: ReadonlySet<string> = new Set([startSceneDiagnostics, startSceneParameterDiagnostics].flatMap((table) => Object.keys(table)));

export interface LuauSyntaxEntry {
  diagnostic: SparkDiagnostic;
  replacing: boolean;
  ofString: boolean;
  held: boolean;
}

export interface FastTierRelation {
  rule?: string;
  supersedes?: readonly string[];
  suppressedBy?: readonly string[];
  suppressedAt?: SuppressionScope<Range>;
}

export interface RuleDiagnostics {
  diagnostics: SparkDiagnostic[];
  relations: ReadonlyMap<SparkDiagnostic, FastTierRelation>;
}

export interface FastTierDiagnostics extends RuleDiagnostics {
  luauSyntax: readonly LuauSyntaxEntry[];
}

export const NO_RULE_DIAGNOSTICS: RuleDiagnostics = { diagnostics: [], relations: new Map() };

const placedRule = (rule: RuleDiagnostic, line: number): RuleDiagnostic => {
  const { messageLinesAbove } = rule;
  return messageLinesAbove === undefined ? rule : withWordedLines(rule, (n) => n + line - messageLinesAbove);
};

export function ruleDiagnostic(uri: string, range: Range, code: string, rule: RuleDiagnostic): SparkDiagnostic {
  const placed = placedRule(rule, range.start.line);
  const { message, ...worded } = placed.report ? wordingOfReport(placed.report) : { code, severity: placed.severity, message: placed.message };
  return {
    range,
    ...worded,
    message: typeof message === "string" ? message : { ...message },
    ...publishedDataField(rule.data, placed.report),
    ...(rule.tags ? { tags: [...rule.tags] } : {}),
    relatedInformation: publishedPlaces(undefined, { uri, range }, placed.report),
    source: LANGUAGE_NAME,
    origin: FAST_TIER_ORIGIN,
  };
}

export function relationOf(rule: RuleDiagnostic, rangeFrom: (from: number, to: number) => Range): FastTierRelation | undefined {
  if (!rule.supersedes?.length && !rule.suppressedBy) return undefined;
  return {
    ...(rule.rule !== undefined ? { rule: rule.rule } : {}),
    ...(rule.supersedes?.length ? { supersedes: rule.supersedes } : {}),
    ...(rule.suppressedBy?.length ? { suppressedBy: rule.suppressedBy } : {}),
    ...(rule.suppressedAt ? { suppressedAt: mapScope(rule.suppressedAt, ({ from, to }) => rangeFrom(from, to)) } : {}),
  };
}

export const loweringRelationOf = ({ data }: Pick<SparkDiagnostic, "data">): FastTierRelation | undefined =>
  (data as Partial<ShadowedTypeData> | undefined)?.shadowsBuiltinType ? { suppressedBy: DUPLICATE_NAME_CODES } : undefined;

const messageOf = ({ message }: Pick<SparkDiagnostic, "message">) => (typeof message === "string" ? message : message.value);

export interface Suppressible {
  range: Range;
  severity?: DiagnosticSeverity;
  message: SparkDiagnostic["message"];
  rule?: string;
  suppressedAt?: SuppressionScope<Range>;
}

export const suppressibleOf = ({ range, severity, message }: SparkDiagnostic, relation: FastTierRelation | undefined): Suppressible => ({
  range,
  severity,
  message,
  rule: relation?.rule,
  suppressedAt: relation?.suppressedAt,
});

const reportsTheSame = (a: Suppressible, b: Suppressible): boolean => rangesStartTogether(a.range, b.range) && messageOf(a) === messageOf(b);

const namesTheSame = (other: Suppressible, yielding: Suppressible): boolean => {
  const words = messageOf(other);
  return messageOf(yielding) === words || (!/, got /.test(words) && messageOf(yielding).startsWith(`${words}, got `));
};

const ofOneReading = (a: Suppressible, b: Suppressible): boolean =>
  a.rule === b.rule && !!a.suppressedAt && !!b.suppressedAt && rangesStartTogether(a.suppressedAt.within, b.suppressedAt.within);

export const suppresses = (other: Suppressible, yielding: Suppressible, all: readonly Suppressible[]): boolean => {
  if ((other.severity ?? DiagnosticSeverity.Error) > (yielding.severity ?? DiagnosticSeverity.Error)) return false;
  if (yielding.rule !== undefined && other.rule === yielding.rule) return false;
  const scope = yielding.suppressedAt;
  if (!scope) return rangeCovers(other.range, yielding.range);
  if (!rangeContains(scope.within, other.range.start)) return false;
  if (reportsTheSame(other, yielding)) return true;
  if (all.some((entry) => ofOneReading(entry, yielding) && reportsTheSame(entry, other))) return false;
  return (
    scope.spans.some((span) => rangesOverlap(other.range, span)) ||
    (!!scope.sameWords?.some((span) => rangesMeet(other.range, span)) && namesTheSame(other, yielding))
  );
};

interface FastTierRelated {
  yielded: Set<SparkDiagnostic>;
  superseded: Set<SparkDiagnostic>;
}

export function heldLuauSyntax(fast: FastTierDiagnostics): SparkDiagnostic[] {
  return fast.luauSyntax.filter((entry) => entry.held).map((entry) => entry.diagnostic);
}

function relatedIn(
  relations: ReadonlyMap<SparkDiagnostic, FastTierRelation>,
  stands: (diagnostic: SparkDiagnostic) => boolean,
  others: readonly SparkDiagnostic[],
  held: readonly SparkDiagnostic[],
): FastTierRelated {
  const yielded = new Set<SparkDiagnostic>();
  const superseded = new Set<SparkDiagnostic>();
  const suppressible = (d: SparkDiagnostic) => suppressibleOf(d, relations.get(d));
  const placed = [...relations.keys()].map(suppressible);
  const standing = [...relations].filter(([diagnostic]) => stands(diagnostic));
  for (const [diagnostic, { suppressedBy, suppressedAt }] of standing) {
    if (!suppressedBy?.length) continue;
    const covering = (other: SparkDiagnostic) =>
      other !== diagnostic &&
      typeof other.code === "string" &&
      suppressedBy.includes(other.code) &&
      suppresses(suppressible(other), suppressible(diagnostic), placed);
    if (others.some(covering) || (!suppressedAt && held.some(covering))) yielded.add(diagnostic);
  }
  for (const [diagnostic, { supersedes }] of standing) {
    if (!supersedes?.length || yielded.has(diagnostic)) continue;
    for (const other of others) {
      if (other !== diagnostic && typeof other.code === "string" && supersedes.includes(other.code) && rangesStartTogether(other.range, diagnostic.range)) superseded.add(other);
    }
  }
  return { yielded, superseded };
}

export function relateFastTier(fast: FastTierDiagnostics, others: readonly SparkDiagnostic[]): FastTierRelated {
  const reported = new Set(fast.diagnostics);
  return relatedIn(fast.relations, (d) => reported.has(d), others, []);
}

export interface LuauSyntaxReconciliation {
  withheld: ReadonlySet<SparkDiagnostic>;
  superseded: ReadonlySet<SparkDiagnostic>;
  restored: readonly SparkDiagnostic[];
}

const lastTokenOf = (range: Range) => ({ line: range.end.line, character: Math.max(range.end.character - 1, 0) });

function coversAsError(d: SparkDiagnostic): boolean {
  const code = typeof d.code === "string" ? d.code : "";
  return d.severity === DiagnosticSeverity.Error && !PLACEMENT_CODES.has(code) && !START_SCENE_CODES.has(code);
}

const isUnclosedBlock = ({ code }: SparkDiagnostic) => typeof code === "string" && UNCLOSED_BLOCK_CODES.includes(code);

const holdsLuauSyntaxAt = (e: SparkDiagnostic, token: Range["start"]) => !isUnclosedBlock(e) && rangeContains(e.range, token);

export function validationDiagnostics(
  uri: string,
  document: DiagnosticDocument,
  validations: RangeSet<AnnotatedRangeValue<ValidationMark>>,
  relations?: Map<SparkDiagnostic, FastTierRelation>,
  tree?: Tree,
): SparkDiagnostic[] {
  const diagnostics: SparkDiagnostic[] = [];
  const cur = validations.iter();
  while (cur.value) {
    const mark = cur.value.type;
    if (KEYWORD_LINE_CODES.has(mark.report?.code) && tree && !isLineInFlow(cur.from, document, tree)) {
      cur.next();
      continue;
    }
    const rule = mark.rule ?? (mark.report && { report: mark.report });
    if (rule) {
      const diagnostic = ruleDiagnostic(uri, document.range(cur.from, cur.to), mark.code ?? VALIDATION_CODE, rule);
      diagnostics.push(diagnostic);
      const { from } = cur;
      const relation = relationOf(rule, (a, b) => document.range(from + a, from + b));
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

function meetsIn(document: DiagnosticDocument, e: Range, d: Range): boolean {
  if (rangeContains(e, d.start) || rangeContains(e, lastTokenOf(d)) || rangeContains(d, e.start)) return true;
  const from = document.offsetAt(e.end);
  const to = document.offsetAt(d.start);
  return from <= to && /^\s*$/.test(document.read(from, to));
}

const isUnsupportedInteger = ({ code }: SparkDiagnostic) => code === literalDiagnostics["unsupported-integer"].code;

const reportKey = ({ start, end }: Range, message: string) => `${start.line}:${start.character}-${end.line}:${end.character} ${message}`;

function oncePerPlace(diagnostics: readonly SparkDiagnostic[]): Iterable<SparkDiagnostic> {
  const reported = new Map<string, SparkDiagnostic>();
  for (const d of diagnostics) {
    const key = reportKey(d.range, messageOf(d));
    if (reported.has(key)) continue;
    reported.set(key, d);
    if (isUnsupportedInteger(d)) reported.set(reportKey(d.range, MALFORMED_NUMBER), d);
  }
  return reported.values();
}

const MALFORMED_ESCAPE = "String literal contains malformed escape sequence";

function escapeOwnedByValidation(lowering: readonly SparkDiagnostic[], rules: readonly SparkDiagnostic[]): Set<SparkDiagnostic> {
  const escapes = rules.filter((d) => messageOf(d) === MALFORMED_ESCAPE);
  return new Set(lowering.filter((d) => messageOf(d) === MALFORMED_ESCAPE && escapes.some((e) => rangeCovers(d.range, e.range))));
}

export interface FastTierSources {
  tree?: Tree;
  luauSyntax?: readonly LuauSyntaxDiagnostic[];
  rules?: RuleDiagnostics;
  lowering?: readonly SparkDiagnostic[];
  lints?: readonly SparkDiagnostic[];
}

export function fastTierDiagnostics(
  uri: string,
  document: DiagnosticDocument,
  validations: RangeSet<AnnotatedRangeValue<ValidationMark>>,
  sources: FastTierSources,
): FastTierDiagnostics {
  const relations = new Map<SparkDiagnostic, FastTierRelation>(sources.rules?.relations ?? []);
  const { rules, lowering = [], lints = [] } = sources;
  for (const diagnostic of lowering) {
    const relation = loweringRelationOf(diagnostic);
    if (relation) relations.set(diagnostic, relation);
  }
  const ofRules = [...validationDiagnostics(uri, document, validations, relations, sources.tree), ...(rules?.diagnostics ?? [])];
  const marks = [...lowering, ...ofRules];
  const { replaced, luauSyntax } = settleLuauSyntax(uri, document, sources.luauSyntax, marks, relations);
  const syntaxErrors = luauSyntax.filter((entry) => !entry.held).map((entry) => entry.diagnostic);
  const held = luauSyntax.filter((entry) => entry.held).map((entry) => entry.diagnostic);
  const stands = (d: SparkDiagnostic) => !replaced.has(d);
  const { yielded, superseded } = relatedIn(relations, stands, [...lowering, ...ofRules.filter(stands), ...syntaxErrors], held);
  const escapeOwned = escapeOwnedByValidation(lowering, ofRules);
  const isReported = (d: SparkDiagnostic) => stands(d) && !yielded.has(d) && !superseded.has(d) && !escapeOwned.has(d);
  const once = new Set(oncePerPlace([...ofRules, ...lowering, ...syntaxErrors, ...lints].filter(isReported)));
  const reported = [...marks, ...syntaxErrors, ...lints].filter((d) => once.has(d));
  return { diagnostics: oneReportPerKeywordLine(reported, document, sources.tree), luauSyntax, relations };
}

function settleLuauSyntax(
  uri: string,
  document: DiagnosticDocument,
  syntaxReads: readonly LuauSyntaxDiagnostic[] | undefined,
  marks: readonly SparkDiagnostic[],
  relations: ReadonlyMap<SparkDiagnostic, FastTierRelation>,
): { replaced: ReadonlySet<SparkDiagnostic>; luauSyntax: LuauSyntaxEntry[] } {
  if (!syntaxReads || syntaxReads.length === 0) return { replaced: new Set(), luauSyntax: [] };
  const errors = marks.filter((mark) => coversAsError(mark) && !relations.get(mark)?.suppressedAt);
  const replaced = new Set<SparkDiagnostic>();
  const luauSyntax: LuauSyntaxEntry[] = [];
  for (const read of syntaxReads) {
    const text = wordedText(read);
    const range = { start: read.start, end: read.end };
    const diagnostic: SparkDiagnostic = {
      range,
      ...(read.report ? publishedReport(read.report, { uri, range }) : { code: SYNTAX_ERROR_CODE, severity: DiagnosticSeverity.Error, message: read.message }),
      source: LANGUAGE_NAME,
      origin: FAST_TIER_ORIGIN,
    };
    let replacing = false;
    for (const e of errors) {
      if (messageOf(e) === text && meetsIn(document, e.range, diagnostic.range)) {
        replaced.add(e);
        replacing = true;
      }
    }
    luauSyntax.push({ diagnostic, replacing, ofString: !!read.ofString, held: false });
  }
  const covering = errors.filter((e) => !replaced.has(e));
  for (const entry of luauSyntax) {
    if (entry.replacing || entry.ofString) continue;
    const token = lastTokenOf(entry.diagnostic.range);
    entry.held = covering.some((e) => holdsLuauSyntaxAt(e, token));
  }
  return { replaced, luauSyntax };
}

function copiesOfMarks(fast: FastTierDiagnostics, covering: readonly SparkDiagnostic[]): SparkDiagnostic[] {
  const marked = new Set<string>();
  for (const mark of fast.diagnostics) {
    if (!coversAsError(mark) || fast.relations.has(mark)) continue;
    marked.add(reportKey(mark.range, messageOf(mark)));
    if (isUnsupportedInteger(mark)) marked.add(reportKey(mark.range, MALFORMED_NUMBER));
  }
  return marked.size === 0 ? [] : covering.filter((e) => marked.has(reportKey(e.range, messageOf(e))));
}

export function reconcileLuauSyntax(
  fast: FastTierDiagnostics,
  others: readonly SparkDiagnostic[],
  document: DiagnosticDocument,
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
    if (covering.some((e) => !superseded.has(e) && holdsLuauSyntaxAt(e, token))) withheld.add(entry.diagnostic);
  }
  for (const copy of copiesOfMarks(fast, covering)) superseded.add(copy);
  return { withheld, superseded, restored };
}
