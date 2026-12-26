import { STDLIB_SIGNATURES } from "../../../program/stdlib/StdLibSignatures";
import { rangeContains } from "../../diagnostics/compilerDiagnostics";
import type { PassWorkCounter } from "../../diagnostics/passWork";
import { profile } from "../../diagnostics/profile";
import type { SparkdownDocumentRegistry } from "../../documents/SparkdownDocumentRegistry";
import { readDefinitionReads } from "../../lint/definitionReads";
import { scriptLints } from "../../lint/scriptLints";
import { unreadDefineLines } from "../../lower/define/unreadDefineLines";
import { isLuauFile } from "../../syntax/parser";
import { isLuauName } from "../../syntax/ruleNames";
import type { DefinitionShapes } from "../../typecheck/bridge/definitionShapes";
import type { AnalysisDocumentInput, AnalyzedDocument } from "../../typecheck/bridge/SparkdownAnalysis";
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
import { programDefinitions, undeclaredProperty, type ProgramDefinitions } from "./undeclaredProperties";

export interface TypeCheckHost {
  documents: Pick<SparkdownDocumentRegistry, "get" | "tree" | "luauCacheFor">;
  passWork: PassWorkCounter;
  censusEntries: readonly string[] | undefined;
  globalFunctionsOf(uri: string): readonly string[];
  preludeUri: string;
  definitions: object | undefined;
  profilerId: string | undefined;
}

export interface UnresolvedRead {
  name: string;
  range: Range;
  isDefinitionValue: boolean;
}

export interface TypeCheckRequest {
  program: string;
  documents: AnalysisDocumentInput[];
  globalNames: string[];
  definitionNames: string[];
  definitions: ProgramDefinitions;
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

function assignedGlobals(host: TypeCheckHost, scripts: readonly string[]): string[] {
  return scripts.flatMap((uri) => {
    const doc = host.documents.get(uri);
    const tree = host.documents.tree(uri);
    if (!doc || !tree) return [];
    return scriptLints(uri, doc, tree, unreadDefineLines, undefined, host.documents.luauCacheFor(uri)).names.globals.map(({ name }) => name);
  });
}

export function typecheckGlobalNames(
  host: Pick<TypeCheckHost, "censusEntries" | "globalFunctionsOf">,
  program: SparkProgram,
): Pick<TypeCheckRequest, "globalNames" | "definitionNames"> {
  const names: string[] = [];
  const definitions: string[] = [];
  for (const entry of host.censusEntries ?? []) {
    const [declares, name] = entry.slice(entry.indexOf("|") + 1).split(":", 2) as [string, string];
    (declares === "t" ? definitions : names).push(name);
  }
  for (const [type, structs] of Object.entries(program.context ?? {})) {
    names.push(type);
    if (structs && typeof structs === "object") definitions.push(...Object.keys(structs));
  }
  names.push(
    ...new Set(Object.keys(program.scripts).flatMap((uri) => host.globalFunctionsOf(uri))),
    ...Object.keys(program.sceneLocations ?? {}),
    ...Object.keys(program.knotLocations ?? {}),
    ...Object.keys(program.labelLocations ?? {}).map((path) =>
      path.slice(path.lastIndexOf(".") + 1),
    ),
  );
  for (const key of STDLIB_SIGNATURES.keys()) names.push(key.split(".")[0]!);
  return { globalNames: names.filter(isLuauName), definitionNames: definitions.filter(isLuauName) };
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
    if (path) unresolved.push({ name: path.split(".")[0]!, range: d.range, isDefinitionValue: d.origin === "definition-values" });
  }
  return unresolved;
}

function documentInput(
  host: TypeCheckHost,
  scriptUri: string,
  projectMode: TypecheckModeName,
  definitions: DefinitionShapes,
): AnalysisDocumentInput | undefined {
  const doc = host.documents.get(scriptUri);
  const tree = host.documents.tree(scriptUri);
  if (!doc || !tree) return undefined;
  host.passWork.walked("validateTypes", scriptUri, tree);
  const setting = frontMatterTypecheckSetting(tree, (from, to) =>
    doc.read(from, to),
  );
  const text = doc.read(0, doc.length);
  const mode = knownMode(setting?.value) ?? projectMode;
  const cache = host.documents.luauCacheFor(scriptUri);
  return {
    uri: scriptUri,
    version: doc.version,
    text,
    tree,
    mode,
    cache,
    ...(mode === "nocheck"
      ? {}
      : { definitionReads: readDefinitionReads(tree, text, isLuauFile(scriptUri), definitions.isType, unreadDefineLines, cache) }),
  };
}

function typeDiagnosticsOf(
  request: TypeCheckRequest,
  uri: string,
  diagnostics: readonly TypecheckDiagnostic[],
): SparkDiagnostic[] {
  const unresolved = request.unresolved.get(uri) ?? [];
  const lines = request.documents.find((document) => document.uri === uri)?.text.split("\n") ?? [];
  return diagnostics
    .filter(
      ({ unknownGlobal, undeclared, start }) =>
        !unresolved.some(
          ({ name, range, isDefinitionValue }) =>
            (name === unknownGlobal || (isDefinitionValue && name === undeclared?.type)) &&
            rangeContains(range, start),
        ),
    )
    .flatMap(({ start, end, code, message, undeclared }): SparkDiagnostic[] => {
      const written = lines[start.line]?.slice(start.character, end.character) ?? "";
      const reported = undeclared ? undeclaredProperty(request.definitions, undeclared, code, written) : { message };
      if (!reported) return [];
      return [
        {
          range: { start, end },
          code,
          severity: DiagnosticSeverity.Warning,
          ...reported,
          source: LANGUAGE_NAME,
          origin: "types",
        },
      ];
    });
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
  const { globalNames, definitionNames } = typecheckGlobalNames(host, program);
  host.passWork.pass("typecheckGlobalNames", "keys").evaluated +=
    globalNames.length + definitionNames.length;
  host.passWork.pass("validateTypes", "top-level nodes");
  const definitions = programDefinitions(program, host.definitions, assignedGlobals(host, userScripts));
  const request: TypeCheckRequest = {
    program: uri,
    documents: userScripts.flatMap(
      (scriptUri) => documentInput(host, scriptUri, projectMode, definitions) ?? [],
    ),
    globalNames,
    definitionNames,
    definitions,
    unresolved: new Map(
      userScripts.map((scriptUri) => [
        scriptUri,
        unresolvedReads(program, scriptUri),
      ]),
    ),
  };
  profile("end", host.profilerId, "validateTypes", uri);
  return request;
}
