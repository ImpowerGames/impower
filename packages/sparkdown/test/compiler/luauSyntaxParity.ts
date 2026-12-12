import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { luauSyntaxDiagnostics } from "../../src/compiler/typecheck/luauSyntaxDiagnostics";
import { DIAGNOSTIC_ORIGINS, FAST_TIER_ORIGIN } from "../../src/compiler/types/DiagnosticOrigin";
import { DiagnosticSeverity, type Range, type SparkDiagnostic } from "../../src/compiler/types/SparkDiagnostic";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";
import { isPlacementMessage } from "../../src/compiler/utils/declarationPlacement";
import { validationDiagnostics, type FastTierDiagnostics } from "../../src/compiler/utils/fastTierDiagnostics";
import { isStartSceneMessage } from "../../src/compiler/utils/startScene";
import { listCases, readCase } from "../corpus/caseFiles";
import { MAIN_FILE } from "../corpus/caseFormat";
import { CORPUS_ROOT } from "../corpus/corpusRoot";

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
  return listCases(CORPUS_ROOT).map((ref) => {
    const corpusCase = readCase(CORPUS_ROOT, ref);
    const files = [...corpusCase.project]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([path, text]): BaselineFile => [`${CORPUS_PROJECT_URI}${path}`, path.replace(/\.[^./]*$/, ""), path.split(".").at(-1)!, "sparkdown", 1, text]);
    return { name: `${ref.area}/${ref.name}`, files, entry: `${CORPUS_PROJECT_URI}${MAIN_FILE}` };
  });
}

export function luauCorpusCompile(name: string, text: string): BaselineCompile {
  return { name, files: [["inmemory:///main.sd", "main", "sd", "sparkdown", 1, text]], entry: "inmemory:///main.sd" };
}

const TYPE_VARIABLE_ID = /\*([a-z]+)-\d+\*/g;

const messageOf = (d: SparkDiagnostic) => (typeof d.message === "string" ? d.message : d.message.value);

export const describeDiagnostic = (uri: string, d: SparkDiagnostic): string =>
  `${uri} ${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${d.severity ?? ""} ${d.code ?? ""} ${messageOf(d).replace(TYPE_VARIABLE_ID, "*$1-#*")}`;

export const digestOf = (lines: readonly string[]): string => createHash("sha256").update([...lines].sort().join("\n")).digest("hex").slice(0, 24);

export const allDiagnostics = (program: SparkProgram | undefined): string[] =>
  Object.entries(program?.diagnostics ?? {})
    .flatMap(([uri, list]) => list.map((d) => describeDiagnostic(uri, d)))
    .sort();

export const fastTierSyntax = (program: SparkProgram | undefined): string[] =>
  Object.entries(program?.diagnostics ?? {})
    .flatMap(([uri, list]) => list.filter((d) => d.origin === FAST_TIER_ORIGIN && d.code === "SyntaxError").map((d) => describeDiagnostic(uri, d)))
    .sort();

const KNOWN_ORIGINS = new Set<unknown>(DIAGNOSTIC_ORIGINS);

export const withoutOrigin = (program: SparkProgram | undefined): string[] =>
  Object.entries(program?.diagnostics ?? {}).flatMap(([uri, list]) =>
    list.filter((d) => !KNOWN_ORIGINS.has(d.origin)).map((d) => `${describeDiagnostic(uri, d)} origin=${d.origin}`),
  );

function rangeContains(range: Range, position: { line: number; character: number }): boolean {
  const { start, end } = range;
  const afterStart = position.line > start.line || (position.line === start.line && position.character >= start.character);
  const beforeEnd = position.line < end.line || (position.line === end.line && position.character <= end.character);
  return afterStart && beforeEnd;
}

class PreSliceCompiler extends SparkdownCompiler {
  typesSyntax: string[] = [];

  override validateSyntax(program: SparkProgram): Map<string, FastTierDiagnostics> {
    for (const scriptUri of Object.keys(program.scripts)) {
      const doc = this.documents.get(scriptUri);
      if (!doc) continue;
      const marks = validationDiagnostics(scriptUri, doc, this.documents.annotations(scriptUri).validations);
      if (marks.length > 0) ((program.diagnostics ??= {})[scriptUri] ??= []).push(...marks);
    }
    return new Map();
  }

  override validateTypes(program: SparkProgram) {
    const reports = new Map<string, SparkDiagnostic[]>();
    const removals = new Map<string, Set<SparkDiagnostic>>();
    for (const scriptUri of Object.keys(program.scripts)) {
      if (scriptUri === BUILTINS_PRELUDE_URI) continue;
      const doc = this.documents.get(scriptUri);
      const tree = this.documents.tree(scriptUri);
      if (!doc || !tree) continue;
      const errors = (program.diagnostics?.[scriptUri] ?? []).filter(
        (d) => d.severity === DiagnosticSeverity.Error && !isPlacementMessage(messageOf(d)) && !isStartSceneMessage(messageOf(d)),
      );
      const checked = luauSyntaxDiagnostics(scriptUri, tree, doc.read(0, doc.length));
      const tokenOf = (d: { end: { line: number; character: number } }) => ({ line: d.end.line, character: Math.max(d.end.character - 1, 0) });
      const meets = (e: Range, d: { start: Range["start"]; end: Range["end"] }) => {
        if (rangeContains(e, d.start) || rangeContains(e, tokenOf(d)) || rangeContains(d, e.start)) return true;
        const from = doc.offsetAt(e.end);
        const to = doc.offsetAt(d.start);
        return from <= to && /^\s*$/.test(doc.read(from, to));
      };
      const replaced = new Set<SparkDiagnostic>();
      const replacing = new Set<(typeof checked)[number]>();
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
        reported.push({ range: { start: d.start, end: d.end }, code: "SyntaxError", severity: DiagnosticSeverity.Error, message: d.message, source: "sparkdown" });
      }
      reports.set(scriptUri, reported);
      removals.set(scriptUri, replaced);
    }
    super.validateTypes(program);
    this.typesSyntax = [];
    for (const [scriptUri, reported] of reports) {
      const replaced = removals.get(scriptUri)!;
      const kept = (program.diagnostics?.[scriptUri] ?? []).filter((d) => !replaced.has(d));
      if (kept.length + reported.length > 0) (program.diagnostics ??= {})[scriptUri] = [...kept, ...reported];
      this.typesSyntax.push(...reported.map((d) => describeDiagnostic(scriptUri, d)));
    }
  }

  override reconcileLuauSyntax() {}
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
}

export function compileObserved(compile: BaselineCompile): ObservedCompile {
  const compiler = configured(new SparkdownCompiler(), compile);
  const typesSyntax: string[] = [];
  const own = compiler as unknown as { validateTypes(program: SparkProgram): void };
  const validateTypes = own.validateTypes.bind(compiler);
  own.validateTypes = (program: SparkProgram) => {
    const before = new Map(Object.entries(program.diagnostics ?? {}).map(([uri, list]) => [uri, new Set(list)]));
    validateTypes(program);
    typesSyntax.length = 0;
    for (const [uri, list] of Object.entries(program.diagnostics ?? {})) {
      const had = before.get(uri);
      for (const d of list) if (!had?.has(d) && d.code === "SyntaxError") typesSyntax.push(describeDiagnostic(uri, d));
    }
  };
  const { program } = quietly(() => compiler.compile({ textDocument: { uri: compile.entry } } as never));
  return { program, typesSyntax: typesSyntax.sort() };
}

export function compilePreSlice(compile: BaselineCompile): { program: SparkProgram; syntax: string[] } {
  const compiler = configured(new PreSliceCompiler(), compile);
  const { program } = quietly(() => compiler.compile({ textDocument: { uri: compile.entry } } as never));
  return { program, syntax: compiler.typesSyntax.sort() };
}

export interface ParityMismatch {
  name: string;
  typesSyntax?: string[];
  syntax?: { before: string[]; reported: string[] };
  diagnostics?: { before: string[]; after: string[] };
  withoutOrigin?: string[];
}

export function compareWithPreSlice(compile: BaselineCompile): ParityMismatch | undefined {
  const { program, typesSyntax } = compileObserved(compile);
  const before = compilePreSlice(compile);
  const reported = fastTierSyntax(program);
  const mismatch: ParityMismatch = { name: compile.name };
  if (typesSyntax.length > 0) mismatch.typesSyntax = typesSyntax;
  const unnamed = withoutOrigin(program);
  if (unnamed.length > 0) mismatch.withoutOrigin = unnamed;
  if (JSON.stringify(reported) !== JSON.stringify(before.syntax)) mismatch.syntax = { before: before.syntax, reported };
  const after = allDiagnostics(program);
  const earlier = allDiagnostics(before.program);
  if (digestOf(after) !== digestOf(earlier)) {
    mismatch.diagnostics = { before: earlier.filter((d) => !after.includes(d)), after: after.filter((d) => !earlier.includes(d)) };
  }
  return Object.keys(mismatch).length > 1 ? mismatch : undefined;
}
