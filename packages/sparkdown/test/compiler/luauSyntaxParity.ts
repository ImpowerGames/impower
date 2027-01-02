import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import type { SyntaxNode, Tree } from "@lezer/common";
import { FastTier } from "../../src/compiler/documents/FastTier";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { checkingUnits, documentLine, documentPosition, type CheckingUnits, type LuauUnit } from "../../src/compiler/typecheck/bridge/LuauDocumentChecker";
import { isCheckedLuauAt, luauReadingReportsAllAt, storyStoreOf } from "../../src/compiler/typecheck/bridge/LuauUnitNodes";
import { withMessageLines } from "../../src/compiler/diagnostics/compilerDiagnostics";
import { syntaxErrorEnd } from "../../src/compiler/typecheck/bridge/syntaxErrorRange";
import { DIAGNOSTIC_ORIGINS, FAST_TIER_ORIGIN } from "../../src/compiler/types/diagnosticTypes";
import { DiagnosticSeverity, type Range, type SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { PLACEMENT_CODES } from "../../src/compiler/syntax/declarationPlacement";
import { isExplicitRuleName } from "../../src/compiler/syntax/ruleNames";
import { loweringRelationOf, relateFastTier, validationDiagnostics, type FastTierDiagnostics, type FastTierRelation } from "../../src/compiler/diagnostics/fastTierDiagnostics";
import { hasUnreadLuauExtension, isLuauFile } from "../../src/compiler/syntax/parser";
import { scriptLintDiagnostics } from "../../src/compiler/lint/scriptLints";
import { defineReader } from "../../src/compiler/lower/define/defineReader";
import { loweringDiagnostics } from "../../src/compiler/diagnostics/loweringDiagnostics";
import { LANGUAGE_NAME } from "../../src/compiler/types/documentTypes";
import { rangeContains } from "../../src/compiler/diagnostics/compilerDiagnostics";
import startScene from "../../src/compiler/validators/statement/startScene.diagnostics";
import startSceneParameters from "../../src/compiler/validators/script/startSceneParameters.diagnostics";
import { cutIslands } from "../../src/compiler/syntax/storyBlocks";
import { STORE_SYNTAX } from "../../src/compiler/validators/syntax/storeSyntax";
import { listAreas, readArea } from "../corpus/caseFiles";
import { MAIN_FILE } from "../corpus/caseFormat";
import { CORPUS_ROOT } from "../corpus/corpusRoot";
import { PortedTypeChecks } from "../typecheck/compiledTypes";
import { reportText } from "../reportText";

export type BaselineFile = [uri: string, name: string, ext: string, languageId: string, version: number, text: string];

export interface BaselineCompile {
  name: string;
  files: BaselineFile[];
  entry: string;
  config?: Record<string, unknown>;
}

const CONFORMANCE_COMPILES = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "luau-syntax-conformance-compiles-3385.json.gz");

export const conformanceCompiles = (): BaselineCompile[] => JSON.parse(gunzipSync(readFileSync(CONFORMANCE_COMPILES)).toString("utf8"));

const CORPUS_PROJECT_URI = "inmemory:///";

const BUILTINS_PRELUDE_URI = "file:///__builtins__.sd";

export function corpusCompiles(): BaselineCompile[] {
  return listAreas(CORPUS_ROOT).flatMap((area) => readArea(CORPUS_ROOT, area)).map((corpusCase) => {
    const files = [...corpusCase.project]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([path, text]): BaselineFile => [`${CORPUS_PROJECT_URI}${path}`, path.replace(/\.[^./]*$/, ""), path.split(".").at(-1)!, "sparkdown", 1, text]);
    return { name: `${corpusCase.area}/${corpusCase.name}`, files, entry: `${CORPUS_PROJECT_URI}${MAIN_FILE}` };
  });
}

export function luauCorpusCompile(name: string, text: string): BaselineCompile {
  return { name, files: [["inmemory:///main.sd", "main", "sd", "sparkdown", 1, text]], entry: "inmemory:///main.sd" };
}

const TYPE_VARIABLE_ID = /\*([a-z]+)-\d+\*/g;

const messageOf = (d: SparkDiagnostic) => (reportText(d));

export const describeDiagnostic = (uri: string, d: SparkDiagnostic): string =>
  `${uri} ${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${d.severity ?? ""} ${d.code ?? ""} ${messageOf(d).replace(TYPE_VARIABLE_ID, "*$1-#*")}`;

export const digestOf = (lines: readonly string[]): string => createHash("sha256").update([...lines].sort().join("\n")).digest("hex").slice(0, 24);

export const allDiagnostics = (program: SparkProgram | undefined): string[] =>
  Object.entries(program?.diagnostics ?? {})
    .flatMap(([uri, list]) => list.map((d) => describeDiagnostic(uri, d)))
    .sort();

function storeReports(compiler: SparkdownCompiler, uri: string): Set<string> {
  const doc = compiler.documents.get(uri);
  if (!doc) return new Set();
  const relations = new Map<SparkDiagnostic, FastTierRelation>();
  validationDiagnostics(uri, doc, compiler.documents.annotations(uri).validations, relations, compiler.documents.tree(uri));
  return new Set([...relations].filter(([, relation]) => relation.rule === STORE_SYNTAX.name).map(([d]) => describeDiagnostic(uri, d)));
}

const fastTierSyntax = (compiler: FastTierCompiler, program: SparkProgram): string[] =>
  Object.entries(program.diagnostics ?? {})
    .flatMap(([uri, list]) => {
      const ofStores = storeReports(compiler, uri);
      const ofReading = compiler.luauSyntaxOf.get(uri);
      return list
        .filter((d) => d.origin === FAST_TIER_ORIGIN)
        .map((d) => describeDiagnostic(uri, d))
        .filter((described) => ofReading?.has(described) && !ofStores.has(described));
    })
    .sort();

const KNOWN_ORIGINS = new Set<unknown>(DIAGNOSTIC_ORIGINS);

export const withoutOrigin = (program: SparkProgram | undefined): string[] =>
  Object.entries(program?.diagnostics ?? {}).flatMap(([uri, list]) =>
    list.filter((d) => !KNOWN_ORIGINS.has(d.origin)).map((d) => `${describeDiagnostic(uri, d)} origin=${d.origin}`),
  );

interface PreSliceSyntax {
  start: { line: number; character: number };
  end: { line: number; character: number };
  message: string;
  ofString?: true;
}

const SPARKDOWN_SYNTAX = new Set(["LuauLabel", "LuauGotoStatement"]);

const MISSING_BLOCK_CLOSER = /^Expected '(?:end|until)' \(to close '(?:then|do|repeat|function|else|elseif)' at [^)]*\), got /;

const unitsOf = (read: CheckingUnits): LuauUnit[] =>
  "file" in read ? [read.file] : [read.prelude, ...read.flows, ...read.definitionFunctions, ...read.definitions];

function preSliceSyntax(text: string, tree: Tree, units: readonly LuauUnit[]): PreSliceSyntax[] {
  const diagnostics: PreSliceSyntax[] = [];
  let lineStarts: number[] | undefined;
  const lineStartsOf = () => {
    if (!lineStarts) {
      lineStarts = [0];
      for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) lineStarts.push(i + 1);
    }
    return lineStarts;
  };
  const offsetOf = (position: { line: number; character: number }) => (lineStartsOf()[position.line] ?? text.length) + position.character;
  const placeOf = (offset: number) => {
    const line = lineStartsOf().findLastIndex((start) => start <= offset);
    return { line, character: offset - lineStartsOf()[line]! };
  };
  const isSparkdownSyntax = (position: { line: number; character: number }) => {
    const offset = offsetOf(position) - 1;
    for (let node: SyntaxNode | null = tree.resolveInner(Math.max(offset, 0), 1); node; node = node.parent) {
      if (SPARKDOWN_SYNTAX.has(node.name)) return true;
    }
    return false;
  };
  const read = (from: number, to: number) => text.slice(from, to);
  const topLevelAt = (position: { line: number; character: number }) => {
    let node = tree.resolveInner(offsetOf(position), 1);
    while (node.parent?.parent) node = node.parent;
    return node.from;
  };
  const inFunction = (position: { line: number; character: number }) => luauReadingReportsAllAt(tree.resolveInner(offsetOf(position), -1), read);
  let cutIslandRanges: readonly { from: number; to: number }[] | undefined;
  const inCutIsland = (position: { line: number; character: number }) => {
    const at = offsetOf(position);
    return (cutIslandRanges ??= cutIslands(tree, text)).some((island) => at >= island.from && at <= island.to);
  };
  const inBacktickString = (position: { line: number; character: number }) => {
    for (let n: SyntaxNode | null = tree.resolveInner(offsetOf(position), 1); n; n = n.parent) {
      if (isExplicitRuleName(n.name, "LuauInterpolatedString")) return true;
    }
    return false;
  };
  const inStoryStore = (position: { line: number; character: number }) => {
    const offset = offsetOf(position);
    if (storyStoreOf(tree.resolveInner(offset, 1), read)) return true;
    const atLineEnd = offset >= text.length || text[offset] === "\n" || text[offset] === "\r";
    return atLineEnd && !!storyStoreOf(tree.resolveInner(offset, -1), read);
  };
  const inDocumentLines = (unit: LuauUnit, message: string) => withMessageLines(message, (line) => documentLine(unit, line - 1) + 1);
  const reported = new Set<string>();
  for (const unit of units) {
    const pureLuau = unit.kind === "file";
    const inOrder = unit.errors.toSorted(({ location: { begin: a } }, { location: { begin: b } }) => a.line - b.line || a.column - b.column);
    for (const syntaxError of inOrder) {
      if (syntaxError.sparkdown) continue;
      const { message, missingDo, location } = syntaxError;
      const start = missingDo ? placeOf(missingDo.from) : documentPosition(unit, location.begin);
      const written = missingDo ? placeOf(missingDo.to) : documentPosition(unit, location.end);
      const end = syntaxErrorEnd(start, written, message, () => lineStartsOf().length);
      if (missingDo ? !pureLuau && inStoryStore(placeOf(missingDo.loop)) : isSparkdownSyntax(end)) continue;
      const inPureLuau = pureLuau || inFunction(start) || (inCutIsland(start) && !inStoryStore(start));
      const stoppedAt = syntaxError.pastChunkEnd;
      if (stoppedAt && (pureLuau || topLevelAt(start) === topLevelAt(documentPosition(unit, stoppedAt.begin)))) continue;
      if (!inPureLuau) {
        if (!missingDo && inStoryStore(start)) continue;
        if (!syntaxError.malformed && MISSING_BLOCK_CLOSER.test(message)) continue;
        const owned = missingDo || syntaxError.malformed || syntaxError.unread || syntaxError.ofString || inBacktickString(start);
        if (!owned && !isCheckedLuauAt(tree.topNode, offsetOf(start), read)) continue;
      }
      const key = `${start.line}:${start.character}-${end.line}:${end.character} ${message}`;
      if (reported.has(key)) continue;
      reported.add(key);
      diagnostics.push({ start, end, message: inDocumentLines(unit, message), ...(syntaxError.ofString ? { ofString: true as const } : {}) });
    }
  }
  return diagnostics;
}

export class FastTierCompiler extends SparkdownCompiler {
  fastTierOf = new Map<string, readonly SparkDiagnostic[]>();
  luauSyntaxOf = new Map<string, ReadonlySet<string>>();

  constructor() {
    super();
    this._validation.copyFastTierOverride = (_program, base) => {
      const found = base();
      this.fastTierOf = new Map([...found].map(([uri, fast]) => [uri, [...fast.diagnostics]]));
      this.luauSyntaxOf = new Map([...found].map(([uri, fast]) => [uri, new Set(fast.luauSyntax.map(({ diagnostic }) => describeDiagnostic(uri, diagnostic)))]));
      return found;
    };
  }

  fastTierFor(uri: string): string[] {
    return (this.fastTierOf.get(uri) ?? []).map((d) => describeDiagnostic(uri, d)).sort();
  }

  languageServerTier(): FastTier {
    const tier = new FastTier();
    const { builtinTypes, builtinNames } = this._workspace.validationConfig;
    if (builtinTypes) tier.useBuiltinTypes(builtinTypes);
    if (builtinNames) tier.useBuiltinNames(builtinNames);
    tier.useLoweringTypeNames(new Set(this.builtinTypeNames()));
    return tier;
  }
}

export interface TierMismatch {
  uri: string;
  compile: string[];
  languageServer: string[];
}

export function tierAfterEdit(compiler: FastTierCompiler, files: readonly BaselineFile[]): TierMismatch[] {
  const tier = compiler.languageServerTier();
  const mismatches: TierMismatch[] = [];
  for (const [uri, , , languageId, version, text] of files) {
    if (isLuauFile(uri) || hasUnreadLuauExtension(uri)) continue;
    const at = Math.floor(text.length / 2);
    tier.documents.add({ textDocument: { uri, languageId, version, text: text.slice(0, at) + text.slice(at + 1) } });
    tier.diagnostics(uri);
    const start = tier.documents.get(uri)!.positionAt(at);
    tier.documents.update({ textDocument: { uri, version: version + 1 }, contentChanges: [{ range: { start, end: start }, text: text.slice(at, at + 1) }] });
    const compile = compiler.fastTierFor(uri);
    const languageServer = tier.diagnostics(uri)!.diagnostics.map((d) => describeDiagnostic(uri, d)).sort();
    if (JSON.stringify(compile) !== JSON.stringify(languageServer)) {
      mismatches.push({ uri, compile: compile.filter((d) => !languageServer.includes(d)), languageServer: languageServer.filter((d) => !compile.includes(d)) });
    }
  }
  return mismatches;
}

class PreSliceCompiler extends SparkdownCompiler {
  typesSyntax: string[] = [];

  readonly ported = new PortedTypeChecks();

  ofOneScript: SparkDiagnostic[] = [];

  onceEach(program: SparkProgram): SparkProgram {
    const diagnostics = Object.fromEntries(
      Object.entries(program.diagnostics ?? {}).map(([uri, list]) => {
        const kept = new Map<string, SparkDiagnostic>();
        const keyOf = (d: SparkDiagnostic) => `${JSON.stringify(d.range)} ${messageOf(d)}`;
        for (const d of this.ofOneScript) {
          if (list.includes(d) && !kept.has(keyOf(d))) kept.set(keyOf(d), d);
        }
        const copiesLowering = (d: SparkDiagnostic) => d.origin !== undefined && d.code === "SyntaxError" && kept.has(keyOf(d));
        const own = new Set(this.ofOneScript);
        return [uri, list.filter((d) => (own.has(d) ? [...kept.values()].includes(d) : !copiesLowering(d)))];
      }),
    );
    return { ...program, diagnostics };
  }

  protected collectFastTier(program: SparkProgram): Map<string, FastTierDiagnostics> {
    const related = new Map<string, FastTierDiagnostics>();
    this.ofOneScript = [];
    for (const scriptUri of Object.keys(program.scripts)) {
      const doc = this.documents.get(scriptUri);
      if (!doc) continue;
      const relations = new Map<SparkDiagnostic, FastTierRelation>();
      const rules = this._validation.scriptRuleDiagnostics(scriptUri);
      const marks = [...validationDiagnostics(scriptUri, doc, this.documents.annotations(scriptUri).validations, relations, this.documents.tree(scriptUri)), ...rules.diagnostics];
      for (const [diagnostic, relation] of rules.relations) relations.set(diagnostic, relation);
      const lowered = this._workspace.loweredStatements(scriptUri);
      const lowering = lowered ? loweringDiagnostics(scriptUri, doc, lowered).map((d): SparkDiagnostic => ({ ...d, origin: "parse" })) : [];
      for (const diagnostic of lowering) {
        const relation = loweringRelationOf(diagnostic);
        if (relation) relations.set(diagnostic, relation);
      }
      const tree = this.documents.tree(scriptUri);
      const lints = tree ? scriptLintDiagnostics(scriptUri, doc, tree, defineReader).map((d): SparkDiagnostic => ({ ...d, origin: "lints" })) : [];
      const fast: FastTierDiagnostics = { diagnostics: marks, relations, luauSyntax: [] };
      const { yielded, superseded } = relateFastTier(fast, [...marks, ...lowering]);
      const reported = [...lowering, ...marks].filter((d) => !yielded.has(d) && !superseded.has(d));
      this.ofOneScript.push(...marks, ...lowering, ...lints);
      if (reported.length + lints.length > 0) ((program.diagnostics ??= {})[scriptUri] ??= []).push(...reported, ...lints);
      if (relations.size > 0) related.set(scriptUri, fast);
    }
    return related;
  }

  constructor() {
    super();
    this._validation.copyFastTierOverride = (program) => this.collectFastTier(program);
    this._validation.typeCheckOverride = (program, base) => this.checkTypesWithSlices(program, base);
  }

  protected checkTypesWithSlices(program: SparkProgram, checkTypes: (program: SparkProgram) => void) {
    const errorsBefore = new Map<string, SparkDiagnostic[]>();
    for (const scriptUri of Object.keys(program.scripts)) {
      errorsBefore.set(
        scriptUri,
        (program.diagnostics?.[scriptUri] ?? []).filter(
          (d) => d.severity === DiagnosticSeverity.Error && !PLACEMENT_CODES.has(String(d.code)) && ![startScene, startSceneParameters].some((table) => Object.hasOwn(table, String(d.code))),
        ),
      );
    }
    checkTypes(program);
    this.ported.check(this, program);
    this.typesSyntax = [];
    for (const scriptUri of Object.keys(program.scripts)) {
      if (scriptUri === BUILTINS_PRELUDE_URI) continue;
      const doc = this.documents.get(scriptUri);
      const tree = this.documents.tree(scriptUri);
      if (!doc || !tree) continue;
      const errors = errorsBefore.get(scriptUri) ?? [];
      const checked = preSliceSyntax(doc.read(0, doc.length), tree, unitsOf(checkingUnits(scriptUri, doc.read(0, doc.length), tree)));
      const tokenOf = (d: { end: { line: number; character: number } }) => ({ line: d.end.line, character: Math.max(d.end.character - 1, 0) });
      const meets = (e: Range, d: { start: Range["start"]; end: Range["end"] }) => {
        if (rangeContains(e, d.start) || rangeContains(e, tokenOf(d)) || rangeContains(d, e.start)) return true;
        const from = doc.offsetAt(e.end);
        const to = doc.offsetAt(d.start);
        return from <= to && /^\s*$/.test(doc.read(from, to));
      };
      const replaced = new Set<SparkDiagnostic>();
      const replacing = new Set<PreSliceSyntax>();
      for (const d of checked) {
        for (const e of errors) {
          if (messageOf(e) === d.message && meets(e.range, d)) {
            replaced.add(e);
            replacing.add(d);
          }
        }
      }
      const reported: SparkDiagnostic[] = [];
      for (const d of checked) {
        if (!d.ofString && !replacing.has(d) && errors.some((e) => !replaced.has(e) && rangeContains(e.range, tokenOf(d)))) continue;
        reported.push({ range: { start: d.start, end: d.end }, code: "SyntaxError", severity: DiagnosticSeverity.Error, message: d.message, source: LANGUAGE_NAME });
      }
      const kept = (program.diagnostics?.[scriptUri] ?? []).filter((d) => !replaced.has(d));
      if (kept.length + reported.length > 0) (program.diagnostics ??= {})[scriptUri] = [...kept, ...reported];
      this.typesSyntax.push(...reported.map((d) => describeDiagnostic(scriptUri, d)));
    }
  }

}

function configured<T extends SparkdownCompiler>(compiler: T, compile: BaselineCompile): T {
  compiler.configure({
    ...(compile.config ?? {}),
    files: compile.files.map(([uri, name, ext, languageId, version, text]) => ({ uri, type: "script", name, ext, text, version, languageId })),
  } as never);
  return compiler;
}

function quietly<T>(run: () => T): T {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return run();
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
}

export interface ObservedCompile {
  program: SparkProgram;
  typesSyntax: string[];
  syntax: string[];
  languageServer: TierMismatch[];
}

export function compileObserved(compile: BaselineCompile): ObservedCompile {
  const compiler = configured(new FastTierCompiler(), compile);
  const typesSyntax: string[] = [];
  const own = compiler as unknown as { _typeCheck(program: SparkProgram): void };
  const checkTypes = own._typeCheck;
  own._typeCheck = (program: SparkProgram) => {
    const before = new Map(Object.entries(program.diagnostics ?? {}).map(([uri, list]) => [uri, new Set(list)]));
    checkTypes(program);
    typesSyntax.length = 0;
    for (const [uri, list] of Object.entries(program.diagnostics ?? {})) {
      const had = before.get(uri);
      for (const d of list) if (!had?.has(d) && d.code === "SyntaxError") typesSyntax.push(describeDiagnostic(uri, d));
    }
  };
  const { program } = quietly(() => compiler.compile({ textDocument: { uri: compile.entry } } as never));
  return { program, typesSyntax: typesSyntax.sort(), syntax: fastTierSyntax(compiler, program), languageServer: quietly(() => tierAfterEdit(compiler, compile.files)) };
}

export function compilePreSlice(compile: BaselineCompile): { program: SparkProgram; syntax: string[] } {
  const compiler = configured(new PreSliceCompiler(), compile);
  const { program } = quietly(() => compiler.compile({ textDocument: { uri: compile.entry } } as never));
  return { program: compiler.onceEach(program), syntax: compiler.typesSyntax.sort() };
}

export interface ParityMismatch {
  name: string;
  typesSyntax?: string[];
  syntax?: { before: string[]; reported: string[] };
  diagnostics?: { before: string[]; after: string[] };
  withoutOrigin?: string[];
  languageServer?: TierMismatch[];
}

export interface ParityResult {
  mismatch?: ParityMismatch;
  syntax: number;
}

export function compareWithPreSlice(compile: BaselineCompile): ParityResult {
  const { program, typesSyntax, syntax: reported, languageServer } = compileObserved(compile);
  const before = compilePreSlice(compile);
  const mismatch: ParityMismatch = { name: compile.name };
  if (typesSyntax.length > 0) mismatch.typesSyntax = typesSyntax;
  if (languageServer.length > 0) mismatch.languageServer = languageServer;
  const unnamed = withoutOrigin(program);
  if (unnamed.length > 0) mismatch.withoutOrigin = unnamed;
  if (JSON.stringify(reported) !== JSON.stringify(before.syntax)) mismatch.syntax = { before: before.syntax, reported };
  const after = allDiagnostics(program);
  const earlier = allDiagnostics(before.program);
  if (digestOf(after) !== digestOf(earlier)) {
    mismatch.diagnostics = { before: earlier.filter((d) => !after.includes(d)), after: after.filter((d) => !earlier.includes(d)) };
  }
  return { ...(Object.keys(mismatch).length > 1 ? { mismatch } : {}), syntax: before.syntax.length };
}
