import type { SparkdownDocumentRegistry } from "../../documents/SparkdownDocumentRegistry";
import {
  duplicateGlobalMemberMessage,
  lintBuiltinGlobalWrites,
  lintDuplicateGlobalMembers,
  lintGlobalShadows,
  lintGlobalsUsedAsLocals,
  lintUnusedGlobalFunctions,
  type LuauLint,
  type LuauScriptLints,
} from "../../lint/collectLuauLints";
import { builtinTypeCallMessage, findBuiltinTypeCalls } from "../../lint/builtinTypeCalls";
import { indexProgramNames, type LuauProgramNames } from "../../lint/luauNames";
import { lintDiagnostics, scriptLints } from "../../lint/scriptLints";
import { defineReader } from "../../lower/define/defineReader";
import { isLuauFile } from "../../syntax/parser";
import { diagnosticMarkup } from "../../diagnostics/compilerDiagnostics";
import { BUILTIN_TYPE_CALL_CODE, DiagnosticSeverity } from "../../types/diagnosticTypes";
import { LANGUAGE_NAME } from "../../types/documentTypes";
import type { SparkProgram } from "../../types/programTypes";
import type { PassWorkCounter } from "../../diagnostics/passWork";
import { profile } from "../../diagnostics/profile";

export interface GlobalNameLintsHost {
  documents: Pick<SparkdownDocumentRegistry, "get" | "tree" | "luauCacheFor">;
  passWork: PassWorkCounter;
  preludeUri: string;
  builtinNames(): ReadonlySet<string>;
  builtinGlobalNames(): ReadonlySet<string>;
  scriptPath(uri: string, mainUri: string): string;
  profilerId: string | undefined;
}

type ScriptNames = { uri: string } & Pick<
  LuauScriptLints,
  "names" | "globalShadows" | "uncertainGlobalUses" | "outermostLocals" | "mentionsUnplaced" | "mentionsUnplacedVariable" | "misreadStatements" | "topLevelMembers"
>;

function reportBuiltinTypeCalls(host: GlobalNameLintsHost, program: SparkProgram, names: LuauProgramNames, scripts: readonly ScriptNames[]): void {
  const authored = scripts.filter(({ uri }) => uri !== host.preludeUri);
  const authoredNames = authored.length === scripts.length ? names : indexProgramNames(authored);
  for (const { uri, name, from, to } of findBuiltinTypeCalls(authoredNames, authored, host.builtinGlobalNames())) {
    const doc = host.documents.get(uri);
    if (!doc) continue;
    ((program.diagnostics ??= {})[uri] ??= []).push({
      range: doc.range(from, to),
      code: BUILTIN_TYPE_CALL_CODE,
      severity: DiagnosticSeverity.Error,
      message: diagnosticMarkup(builtinTypeCallMessage(name)),
      source: LANGUAGE_NAME,
    });
  }
}

export function lintGlobalNames(host: GlobalNameLintsHost, program: SparkProgram): LuauProgramNames {
  const uri = program.uri;
  profile("start", host.profilerId, "validateLints", uri);
  const scripts: ScriptNames[] = [];
  const lints = new Map<string, LuauLint[]>();
  const report = (scriptUri: string, lint: LuauLint) => {
    let list = lints.get(scriptUri);
    if (!list) lints.set(scriptUri, (list = []));
    list.push(lint);
  };
  const lineOf = (scriptUri: string, offset: number) => (host.documents.get(scriptUri)?.positionAt(offset).line ?? 0) + 1;
  for (const scriptUri of Object.keys(program.scripts)) {
    const doc = host.documents.get(scriptUri);
    const tree = host.documents.tree(scriptUri);
    if (!doc || !tree) continue;
    const script = scriptLints(scriptUri, doc, tree, defineReader, host.passWork, host.documents.luauCacheFor(scriptUri));
    scripts.push({
      uri: scriptUri,
      names: script.names,
      globalShadows: script.globalShadows,
      uncertainGlobalUses: script.uncertainGlobalUses,
      outermostLocals: script.outermostLocals,
      mentionsUnplaced: script.mentionsUnplaced,
      mentionsUnplacedVariable: script.mentionsUnplacedVariable,
      misreadStatements: script.misreadStatements,
      topLevelMembers: script.topLevelMembers,
    });
  }
  const names = indexProgramNames(scripts);
  host.passWork.pass("validateLints:names", "keys").evaluated += scripts.reduce((sum, script) => sum + script.names.declarations.length + script.names.references.length, 0);
  if (!(host.preludeUri in program.scripts)) {
    const builtins = host.builtinNames();
    const runFiles = new Set(scripts.map((script) => script.uri).filter((scriptUri) => scriptUri !== uri && isLuauFile(scriptUri)));
    for (const { uri: scriptUri, lint } of lintBuiltinGlobalWrites(names, runFiles)) report(scriptUri, lint);
    for (const { uri: scriptUri, lint } of lintUnusedGlobalFunctions(names, scripts, builtins, runFiles)) report(scriptUri, lint);
    const duplicates = lintDuplicateGlobalMembers(names, scripts, (name, original) =>
      duplicateGlobalMemberMessage(name, lineOf(original.uri, original.from), host.scriptPath(original.uri, uri)),
    );
    for (const { uri: scriptUri, lint } of duplicates) report(scriptUri, lint);
    if (scripts.some((script) => script.globalShadows.length)) {
      const shadows = lintGlobalShadows(names, scripts, builtins, (name, reference, own) => {
        const line = lineOf(reference.uri, reference.from);
        return `Variable '${name}' shadows a global variable used at line ${line}${own ? "" : ` in '${host.scriptPath(reference.uri, uri)}'`}`;
      });
      for (const { uri: scriptUri, lint } of shadows) report(scriptUri, lint);
    }
    for (const { uri: scriptUri, lint } of lintGlobalsUsedAsLocals(names, scripts, builtins, lineOf)) report(scriptUri, lint);
  }
  reportBuiltinTypeCalls(host, program, names, scripts);
  for (const [scriptUri, list] of lints) {
    const doc = host.documents.get(scriptUri);
    if (!doc) continue;
    ((program.diagnostics ??= {})[scriptUri] ??= []).push(...lintDiagnostics(doc, list));
  }
  profile("end", host.profilerId, "validateLints", uri);
  return names;
}
