import { STDLIB_SIGNATURES } from "../../../program/stdlib/StdLibSignatures";
import { rangeContains } from "../../diagnostics/compilerDiagnostics";
import type { PassWorkCounter } from "../../diagnostics/passWork";
import { profile } from "../../diagnostics/profile";
import type { SparkdownDocumentRegistry } from "../../documents/SparkdownDocumentRegistry";
import { isLuauName } from "../../syntax/ruleNames";
import { modeFromName } from "../../typecheck/bridge/LuauDocumentChecker";
import { Mode } from "../../typecheck/luau/Module";
import type { SparkdownTypechecker } from "../../typecheck/bridge/SparkdownTypechecker";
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
} from "../../types/diagnosticTypes";
import { LANGUAGE_NAME } from "../../types/documentTypes";
import type { SparkProgram } from "../../types/programTypes";

export interface TypeCheckHost {
  documents: Pick<SparkdownDocumentRegistry, "get" | "tree" | "luauCacheFor">;
  passWork: PassWorkCounter;
  typechecker: SparkdownTypechecker;
  censusEntries: readonly string[] | undefined;
  preludeUri: string;
  profilerId: string | undefined;
}

type TypeCheckReporter = (
  scriptUri: string,
  range: Range,
  code: string,
  message: string,
  severity?: DiagnosticSeverity,
) => void;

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
): Mode {
  const configured = (program.context?.["config"] as any)?.["typecheck"]?.["mode"];
  if (configured === undefined) {
    return Mode.Nonstrict;
  }
  const mode =
    typeof configured === "string" ? modeFromName(configured) : undefined;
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
  return Mode.Nonstrict;
}

function checkScriptTypes(
  host: TypeCheckHost,
  program: SparkProgram,
  scriptUri: string,
  projectMode: Mode,
  report: TypeCheckReporter,
): void {
  const doc = host.documents.get(scriptUri);
  const tree = host.documents.tree(scriptUri);
  if (!doc || !tree) return;
  host.passWork.walked("validateTypes", scriptUri, tree);
  const read = (from: number, to: number) => doc.read(from, to);
  let mode = projectMode;
  const setting = frontMatterTypecheckSetting(tree, read);
  if (setting) {
    const fileMode = modeFromName(setting.value);
    if (fileMode !== undefined) mode = fileMode;
  }
  const unresolved: { name: string; range: Range }[] = [];
  for (const d of program.diagnostics?.[scriptUri] ?? []) {
    const path =
      typeof d.code === "string" && UNRESOLVED_NAME_CODES.has(d.code)
        ? unresolvedNameOf(d.data)
        : undefined;
    if (path) unresolved.push({ name: path.split(".")[0]!, range: d.range });
  }
  for (const d of host.typechecker.checkDocument(
    scriptUri,
    doc.read(0, doc.length),
    tree,
    mode,
    host.documents.luauCacheFor(scriptUri),
  )) {
    if (
      d.unknownGlobal !== undefined &&
      unresolved.some(
        (u) => u.name === d.unknownGlobal && rangeContains(u.range, d.start),
      )
    ) {
      continue;
    }
    report(scriptUri, { start: d.start, end: d.end }, d.code, d.message);
  }
}

export function checkTypes(host: TypeCheckHost, program: SparkProgram): void {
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
    });
  };
  const userScripts = Object.keys(program.scripts).filter(
    (scriptUri) => scriptUri !== host.preludeUri,
  );
  const projectMode = resolveProjectMode(host, program, userScripts, report);
  const globalNames = typecheckGlobalNames(host, program);
  host.passWork.pass("typecheckGlobalNames", "keys").evaluated +=
    globalNames.length;
  host.typechecker.beginCompile(globalNames);
  host.passWork.pass("validateTypes", "top-level nodes");
  for (const scriptUri of userScripts) {
    checkScriptTypes(host, program, scriptUri, projectMode, report);
  }
  host.typechecker.endCompile();
  profile("end", host.profilerId, "validateTypes", uri);
}
