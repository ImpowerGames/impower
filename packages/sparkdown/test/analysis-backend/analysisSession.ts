import { createNodeAnalysisBackend } from "../../src/analysis-backend/node-loader";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { checkingUnits, modeFromName } from "../../src/compiler/typecheck/bridge/LuauDocumentChecker";
import {
  SparkdownAnalysis,
  type AnalysisDocumentInput,
  type SparkdownAnalysisResult,
} from "../../src/compiler/typecheck/bridge/SparkdownAnalysis";
import { SparkdownTypechecker } from "../../src/compiler/typecheck/bridge/SparkdownTypechecker";
import { frontMatterTypecheckSetting } from "../../src/compiler/typecheck/bridge/typecheckSettings";
import type { TypecheckDiagnostic } from "../../src/compiler/typecheck/bridge/unitDiagnostics";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import type { TypecheckModeName } from "../../src/compiler/types/typecheckModes";
import { wordedCode, wordedText } from "../../src/compiler/diagnostics/wordedDiagnostics";

export const URI = "inmemory:///main.sd";
export const DEADLINE = { deadlineMs: 60000 };

const live: SparkdownAnalysis[] = [];

export async function newAnalysis(): Promise<SparkdownAnalysis> {
  const analysis = new SparkdownAnalysis(await createNodeAnalysisBackend().createProject({ mode: "nonstrict" }, DEADLINE));
  live.push(analysis);
  return analysis;
}

export async function disposeAnalyses(): Promise<void> {
  await Promise.all(live.splice(0).map((analysis) => analysis.dispose()));
}

export function newCompiler(files: Readonly<Record<string, string>>): SparkdownCompiler {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: Object.entries(files).map(([uri, text]) => ({
      uri,
      type: "script",
      name: uri.replace(/^.*\/|\.\w+$/g, ""),
      ext: "sd",
      text,
      version: 1,
      languageId: "sparkdown",
    })),
  });
  return compiler;
}

export interface Analyzed {
  documents: AnalysisDocumentInput[];
  names: string[];
  definitionNames: string[];
  program: SparkProgram;
}

export function analyzedState(compiler: SparkdownCompiler, uris: readonly string[]): Analyzed {
  const { program } = compiler.compile({ textDocument: { uri: uris[0]! } });
  const documents = uris.map((uri): AnalysisDocumentInput => {
    const document = compiler.documents.get(uri)!;
    const tree = compiler.documents.tree(uri)!;
    const setting = frontMatterTypecheckSetting(tree, (from, to) => document.read(from, to));
    const mode = setting && modeFromName(setting.value) !== undefined ? (setting.value as TypecheckModeName) : "nonstrict";
    return { uri, version: document.version, text: document.read(0, document.length), tree, mode, cache: compiler.documents.luauCacheFor(uri) };
  });
  const { globalNames: names, definitionNames } = compiler.validation.typeCheckRequest(program)!;
  return { documents, names, definitionNames, program };
}

export const line = (diagnostic: TypecheckDiagnostic): string => {
  const { start, end } = diagnostic;
  return `${start.line}:${start.character}-${end.line}:${end.character} ${wordedCode(diagnostic)}: ${wordedText(diagnostic)}`;
};

export function currentCheckerDiagnostics({ documents, names, definitionNames }: Analyzed): Record<string, string[]> {
  const checker = new SparkdownTypechecker();
  checker.beginCompile(names, definitionNames);
  return Object.fromEntries(
    documents.map(({ uri, text, tree, mode }) => [uri, checker.checkDocument(uri, text, tree, modeFromName(mode)!).map(line)]),
  );
}

export async function everyTokenType(analysis: SparkdownAnalysis, { documents }: Analyzed): Promise<string[]> {
  const types: string[] = [];
  for (const { uri, version, text, tree } of documents) {
    const read = checkingUnits(uri, text, tree);
    for (const unit of "file" in read ? [read.file] : [read.prelude, ...read.flows, ...read.definitions, ...read.definitionFunctions]) {
      for (const { begin } of unit.tokenRanges) {
        const position = { line: unit.lines[begin.line]!, character: begin.column };
        const found = await analysis.queryType(uri, version, position, undefined, DEADLINE);
        types.push(`${uri} ${position.line}:${position.character} ${found?.type}`);
      }
    }
  }
  return types;
}

export interface Observed {
  diagnostics: Record<string, string[]>;
  types: string[];
  result: SparkdownAnalysisResult;
}

export async function observe(analysis: SparkdownAnalysis, state: Analyzed): Promise<Observed> {
  const result = await analysis.check(state.documents, state.names, DEADLINE, undefined, state.definitionNames);
  if (result.status !== "ok") throw new Error(`Analysis failed: ${result.status} ${result.message ?? ""}`);
  return {
    diagnostics: Object.fromEntries(result.documents.map(({ uri, diagnostics }) => [uri, diagnostics.map(line)])),
    types: await everyTokenType(analysis, state),
    result,
  };
}

function position(text: string, offset: number) {
  const before = text.slice(0, offset);
  return { line: before.split("\n").length - 1, character: offset - (before.lastIndexOf("\n") + 1) };
}

export interface Step {
  warm: Observed;
  fresh: Observed;
  checked: number;
  reused: number;
  sent: number;
}

export class AnalysisSession {
  private constructor(
    readonly files: Record<string, string>,
    readonly compiler: SparkdownCompiler,
    readonly analysis: SparkdownAnalysis,
  ) {}

  static async start(source: string | Record<string, string>): Promise<AnalysisSession> {
    const files = typeof source === "string" ? { [URI]: source } : { ...source };
    const session = new AnalysisSession(files, newCompiler(files), await newAnalysis());
    await session.step();
    return session;
  }

  get state(): Analyzed {
    return analyzedState(this.compiler, Object.keys(this.files));
  }

  private replace(uri: string, find: string, replacement: string): void {
    const text = this.files[uri]!;
    const offset = text.indexOf(find);
    if (offset < 0) throw new Error(`not found: ${find}`);
    const range = { start: position(text, offset), end: position(text, offset + find.length) };
    this.files[uri] = text.slice(0, offset) + replacement + text.slice(offset + find.length);
    const version = this.compiler.documents.get(uri)!.version + 1;
    this.compiler.updateDocument({ textDocument: { uri, version }, contentChanges: [{ range, text: replacement }] });
  }

  async step(): Promise<Step> {
    const state = this.state;
    const warm = await observe(this.analysis, state);
    const freshAnalysis = await newAnalysis();
    const fresh = await observe(freshAnalysis, state);
    await freshAnalysis.dispose();
    live.splice(live.indexOf(freshAnalysis), 1);
    const { checkedUnits, reusedUnits, sentUnits } = warm.result.stats;
    return { warm, fresh, checked: checkedUnits, reused: reusedUnits, sent: sentUnits };
  }

  edit(find: string, replacement: string, uri = Object.keys(this.files)[0]!): Promise<Step> {
    this.replace(uri, find, replacement);
    return this.step();
  }
}
