import { STDLIB_SIGNATURES } from "../../../program/stdlib/StdLibSignatures";
import { rangeContains } from "../../diagnostics/compilerDiagnostics";
import type { PassWorkCounter } from "../../diagnostics/passWork";
import { profile } from "../../diagnostics/profile";
import type { SparkdownDocumentRegistry } from "../../documents/SparkdownDocumentRegistry";
import { isLuauName } from "../../syntax/ruleNames";
import { modeFromName } from "../../typecheck/bridge/LuauDocumentChecker";
import type { AnalysisDocumentInput, AnalyzedDocument } from "../../typecheck/bridge/SparkdownAnalysis";
import type { SparkdownTypechecker } from "../../typecheck/bridge/SparkdownTypechecker";
import type { TypecheckDiagnostic } from "../../typecheck/bridge/unitDiagnostics";
import {
  configTypecheckSettings,
  frontMatterTypecheckSetting,
  unknownModeMessage,
} from "../../typecheck/bridge/typecheckSettings";
import {
  DiagnosticSeverity,
  UNRESOLVED_NAME_CODES,
  unresolvedNameOf,
  type Range,
  type SparkDiagnostic,
} from "../../types/diagnosticTypes";
import { LANGUAGE_NAME } from "../../types/documentTypes";
import type { SparkProgram } from "../../types/programTypes";
import { TYPECHECK_MODE_NAMES, type TypecheckModeName } from "../../types/typecheckModes";

export interface TypeCheckHost {
  documents: Pick<SparkdownDocumentRegistry, "get" | "tree" | "luauCacheFor">;
  passWork: PassWorkCounter;
  typechecker: SparkdownTypechecker | undefined;
  censusEntries: readonly string[] | undefined;
  preludeUri: string;
  profilerId: string | undefined;
}

export interface UnresolvedRead {
  name: string;
  range: Range;
}

export interface TypeCheckRequest {
  program: string;
  documents: AnalysisDocumentInput[];
  globalNames: string[];
  unresolved: ReadonlyMap<string, readonly UnresolvedRead[]>;
}

type TypeCheckReporter = (
  scriptUri: string,
  range: Range,
  code: string,
  message: string,
  severity?: DiagnosticSeverity,
) => void;

const knownMode = (name: unknown): TypecheckModeName | undefined =>
  TYPECHECK_MODE_NAMES.find((mode) => mode === name);

export function typecheckGlobalNames(
  host: Pick<TypeCheckHost, "censusEntries">,
  program: SparkProgram,
): string[] {
  const names: string[] = [];
  for (const entry of host.censusEntries ?? []) {
    names.push(entry.slice(entry.indexOf(":", entry.indexOf("|")) + 1));
  }
  for (const [type, structs] of Object.entries(program.context ?? {})) {
    names.push(type);
    if (structs && typeof structs === "object") names.push(...Object.keys(structs));
  }
  names.push(
    ...Object.keys(program.functionLocations ?? {}),
    ...Object.keys(program.sceneLocations ?? {}),
    ...Object.keys(program.knotLocations ?? {}),
  );
  for (const key of STDLIB_SIGNATURES.keys()) names.push(key.split(".")[0]!);
  return names.filter(isLuauName);
}

function resolveProjectMode(
  host: TypeCheckHost,
  program: SparkProgram,
  userScripts: readonly string[],
  report: TypeCheckReporter,
): TypecheckModeName {
  const configured = (program.context?.["config"] as any)?.["typecheck"]?.["mode"];
  if (configured === undefined) {
    return "nonstrict";
  }
  const mode = knownMode(configured);
  if (mode !== undefined) {
    return mode;
  }
  const message = unknownModeMessage(String(configured));
  const scripts = userScripts.flatMap((uri) => {
    const doc = host.documents.get(uri);
    const tree = host.documents.tree(uri);
    return doc && tree
      ? [{ uri, doc, tree, read: (from: number, to: number) => doc.read(from, to) }]
      : [];
  });
  const settings = configTypecheckSettings(scripts);
  for (const { script, setting } of settings) {
    report(
      script.uri,
      script.doc.range(setting.from, setting.to),
      "UnknownTypecheckMode",
      message,
    );
  }
  if (settings.length === 0) {
    report(
      program.uri,
      { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      "UnknownTypecheckMode",
      message,
    );
  }
  return "nonstrict";
}

function unresolvedReads(
  program: SparkProgram,
  scriptUri: string,
): UnresolvedRead[] {
  const unresolved: UnresolvedRead[] = [];
  for (const d of program.diagnostics?.[scriptUri] ?? []) {
    const path =
      typeof d.code === "string" && UNRESOLVED_NAME_CODES.has(d.code)
        ? unresolvedNameOf(d.data)
        : undefined;
    if (path) unresolved.push({ name: path.split(".")[0]!, range: d.range });
  }
  return unresolved;
}

function documentInput(
  host: TypeCheckHost,
  scriptUri: string,
  projectMode: TypecheckModeName,
): AnalysisDocumentInput | undefined {
  const doc = host.documents.get(scriptUri);
  const tree = host.documents.tree(scriptUri);
  if (!doc || !tree) return undefined;
  host.passWork.walked("validateTypes", scriptUri, tree);
  const setting = frontMatterTypecheckSetting(tree, (from, to) =>
    doc.read(from, to),
  );
  return {
    uri: scriptUri,
    version: doc.version,
    text: doc.read(0, doc.length),
    tree,
    mode: knownMode(setting?.value) ?? projectMode,
    cache: host.documents.luauCacheFor(scriptUri),
  };
}

function typeDiagnosticsOf(
  request: TypeCheckRequest,
  uri: string,
  diagnostics: readonly TypecheckDiagnostic[],
): SparkDiagnostic[] {
  const unresolved = request.unresolved.get(uri) ?? [];
  return diagnostics
    .filter(
      ({ unknownGlobal, start }) =>
        unknownGlobal === undefined ||
        !unresolved.some(
          ({ name, range }) =>
            name === unknownGlobal && rangeContains(range, start),
        ),
    )
    .map(({ start, end, code, message }) => ({
      range: { start, end },
      code,
      severity: DiagnosticSeverity.Warning,
      message,
      source: LANGUAGE_NAME,
      origin: "types",
    }));
}

export function placeTypeDiagnostics(
  request: TypeCheckRequest,
  documents: readonly AnalyzedDocument[],
): Record<string, SparkDiagnostic[]> {
  const placed: Record<string, SparkDiagnostic[]> = {};
  for (const { uri, diagnostics } of documents) {
    const own = typeDiagnosticsOf(request, uri, diagnostics);
    if (own.length > 0) placed[uri] = own;
  }
  return placed;
}

export function checkTypes(
  host: TypeCheckHost,
  program: SparkProgram,
): TypeCheckRequest {
  const uri = program.uri;
  profile("start", host.profilerId, "validateTypes", uri);
  const report: TypeCheckReporter = (
    scriptUri,
    range,
    code,
    message,
    severity = DiagnosticSeverity.Warning,
  ) => {
    ((program.diagnostics ??= {})[scriptUri] ??= []).push({
      range,
      code,
      severity,
      message,
      source: LANGUAGE_NAME,
      origin: "typecheck-mode",
    });
  };
  const userScripts = Object.keys(program.scripts).filter(
    (scriptUri) => scriptUri !== host.preludeUri,
  );
  const projectMode = resolveProjectMode(host, program, userScripts, report);
  const globalNames = typecheckGlobalNames(host, program);
  host.passWork.pass("typecheckGlobalNames", "keys").evaluated +=
    globalNames.length;
  host.passWork.pass("validateTypes", "top-level nodes");
  const request: TypeCheckRequest = {
    program: uri,
    documents: userScripts.flatMap(
      (scriptUri) => documentInput(host, scriptUri, projectMode) ?? [],
    ),
    globalNames,
    unresolved: new Map(
      userScripts.map((scriptUri) => [
        scriptUri,
        unresolvedReads(program, scriptUri),
      ]),
    ),
  };
  if (host.typechecker) checkInline(host.typechecker, request, program);
  profile("end", host.profilerId, "validateTypes", uri);
  return request;
}

function checkInline(
  typechecker: SparkdownTypechecker,
  request: TypeCheckRequest,
  program: SparkProgram,
): void {
  typechecker.beginCompile(request.globalNames);
  for (const { uri, text, tree, mode, cache } of request.documents) {
    const found = typeDiagnosticsOf(
      request,
      uri,
      typechecker.checkDocument(uri, text, tree, modeFromName(mode)!, cache),
    );
    if (found.length > 0) {
      ((program.diagnostics ??= {})[uri] ??= []).push(...found);
    }
  }
  typechecker.endCompile();
}
