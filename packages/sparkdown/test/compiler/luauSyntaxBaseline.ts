import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { DIAGNOSTIC_ORIGINS, FAST_TIER_ORIGIN } from "../../src/compiler/types/DiagnosticOrigin";
import type { SparkDiagnostic } from "../../src/compiler/types/SparkDiagnostic";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";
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

export interface BaselineResult {
  syntax: string[];
  digest: string;
}

export interface BaselineFixture {
  inline: (BaselineCompile & BaselineResult)[];
  corpus: Record<string, BaselineResult>;
  luauCorpus: Record<string, BaselineResult>;
}

const BASELINE_FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "luau-syntax-baseline-3385.json.gz");

export const readBaseline = (): BaselineFixture => JSON.parse(gunzipSync(readFileSync(BASELINE_FIXTURE)).toString("utf8"));

const CORPUS_PROJECT_URI = "inmemory:///";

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

export const describeDiagnostic = (uri: string, d: SparkDiagnostic): string =>
  `${uri} ${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${d.severity ?? ""} ${d.code ?? ""} ${(typeof d.message === "string" ? d.message : d.message.value).replace(TYPE_VARIABLE_ID, "*$1-#*")}`;

export const digestOf = (lines: readonly string[]): string => createHash("sha256").update([...lines].sort().join("\n")).digest("hex").slice(0, 24);

export const allDiagnostics = (program: SparkProgram | undefined): string[] =>
  Object.entries(program?.diagnostics ?? {})
    .flatMap(([uri, list]) => list.map((d) => describeDiagnostic(uri, d)))
    .sort();

export const fastTierSyntax = (program: SparkProgram | undefined): string[] =>
  Object.entries(program?.diagnostics ?? {})
    .flatMap(([uri, list]) => list.filter((d) => d.origin === FAST_TIER_ORIGIN && d.code === "SyntaxError").map((d) => describeDiagnostic(uri, d)))
    .sort();

export interface ObservedCompile {
  program: SparkProgram;
  typesSyntax: string[];
}

export function compileObserved(compile: BaselineCompile): ObservedCompile {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    ...(compile.config ?? {}),
    files: compile.files.map(([uri, name, ext, languageId, version, text]) => ({ uri, type: "script", name, ext, text, version, languageId })),
  } as never);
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
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    const { program } = compiler.compile({ textDocument: { uri: compile.entry } } as never);
    return { program, typesSyntax: typesSyntax.sort() };
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
}

export interface BaselineMismatch {
  name: string;
  typesSyntax?: string[];
  syntax?: { expected: string[]; reported: string[] };
  digest?: true;
  withoutOrigin?: string[];
}

const KNOWN_ORIGINS = new Set<unknown>(DIAGNOSTIC_ORIGINS);

export const withoutOrigin = (program: SparkProgram | undefined): string[] =>
  Object.entries(program?.diagnostics ?? {}).flatMap(([uri, list]) =>
    list.filter((d) => !KNOWN_ORIGINS.has(d.origin)).map((d) => `${describeDiagnostic(uri, d)} origin=${d.origin}`),
  );

export function compareWithBaseline(compile: BaselineCompile, baseline: BaselineResult | undefined): BaselineMismatch | undefined {
  if (!baseline) return { name: `${compile.name} has no baseline` };
  const { program, typesSyntax } = compileObserved(compile);
  const reported = fastTierSyntax(program);
  const mismatch: BaselineMismatch = { name: compile.name };
  if (typesSyntax.length > 0) mismatch.typesSyntax = typesSyntax;
  const unnamed = withoutOrigin(program);
  if (unnamed.length > 0) mismatch.withoutOrigin = unnamed;
  if (JSON.stringify(reported) !== JSON.stringify([...baseline.syntax].sort())) mismatch.syntax = { expected: baseline.syntax, reported };
  if (digestOf(allDiagnostics(program)) !== baseline.digest) mismatch.digest = true;
  return Object.keys(mismatch).length > 1 ? mismatch : undefined;
}
