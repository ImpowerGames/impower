import { setStructField } from "../../program/StructDefinition";
import { assetCollisionDiagnostic } from "../diagnostics/compilerDiagnostics";
import { evaluatedIn, type PassWorkCounter } from "../diagnostics/passWork";
import { profile } from "../diagnostics/profile";
import { displayScriptPath, luauFileName, unshadowedLuauFiles } from "../syntax/parser";
import {
  DECLARATION_LOCATION_KEYS,
  type ScriptDeclarations,
} from "../types/declarationTypes";
import type { AssetCollision } from "../types/diagnosticTypes";
import type { File, SparkProgram } from "../types/programTypes";

export interface WorkspaceChannelsHost {
  readonly uriPathsAsWritten: boolean | undefined;
  projectFilesOf(uri: string): File[];
  projectLuauFilesOf(uri: string): string[];
  scriptDeclarationsOf(
    scriptUri: string,
    passWork: PassWorkCounter,
  ): ScriptDeclarations | undefined;
  uiSpansOf(
    uri: string,
    passWork: PassWorkCounter,
  ): readonly [firstLine: number, lastLine: number][];
}

export class WorkspaceChannelCache {
  protected _programFiles?: { files: File[]; bySource: SparkProgram["files"] };
  protected _sharedLuauNames?: {
    uri: string;
    files: readonly string[];
    asWritten: boolean;
    collisions: AssetCollision[];
  };

  populateFiles(
    host: WorkspaceChannelsHost,
    program: SparkProgram,
    commit: boolean,
    passWork: PassWorkCounter,
    profilerId: string | undefined,
  ): void {
    const uri = program.uri;
    profile("start", profilerId, "populateFiles", uri);
    const work = passWork.pass("populateFiles", "files");
    const files = host.projectFilesOf(uri);
    if (this._programFiles?.files === files) {
      work.reused += files.length;
      program.files = this._programFiles.bySource;
    } else {
      for (const file of files) {
        evaluatedIn(work, file.uri);
        if (file.src) {
          const f = { ...file };
          delete f.src;
          delete f.text;
          delete f.data;
          program.files[file.src] = f;
        }
      }
      if (commit) {
        this._programFiles = { files, bySource: program.files };
      }
    }
    profile("end", profilerId, "populateFiles", uri);
  }

  warnSharedLuauNames(
    host: WorkspaceChannelsHost,
    program: SparkProgram,
    commit: boolean,
    passWork: PassWorkCounter,
  ): void {
    const work = passWork.pass("warnSharedLuauNames", "files");
    const files = [...host.projectLuauFilesOf(program.uri)];
    const asWritten = !!host.uriPathsAsWritten;
    const kept = this._sharedLuauNames;
    let collisions: AssetCollision[];
    if (
      kept &&
      kept.uri === program.uri &&
      kept.asWritten === asWritten &&
      kept.files.length === files.length &&
      kept.files.every((uri, i) => uri === files[i])
    ) {
      work.reused += files.length;
      collisions = kept.collisions;
    } else {
      collisions = findLuauNameCollisions(files, program.uri, asWritten, work);
      if (commit) {
        this._sharedLuauNames = { uri: program.uri, files, asWritten, collisions };
      }
    }
    for (const collision of collisions) {
      for (const { uri } of collision.files) {
        ((program.diagnostics ??= {})[uri] ??= []).push(
          assetCollisionDiagnostic(collision, uri),
        );
      }
    }
  }
}

function findLuauNameCollisions(
  files: readonly string[],
  mainUri: string,
  asWritten: boolean,
  work: ReturnType<PassWorkCounter["pass"]>,
): AssetCollision[] {
  const byName = new Map<string, string[]>();
  for (const uri of unshadowedLuauFiles(files)) {
    evaluatedIn(work, uri);
    const name = luauFileName(uri, asWritten);
    byName.set(name, [...(byName.get(name) ?? []), uri]);
  }
  return [...byName]
    .filter(([, uris]) => uris.length > 1)
    .map(([name, uris]) => ({
      type: "luau",
      table: "luau",
      name,
      files: uris.map((uri) => ({ uri, path: displayScriptPath(uri, mainUri, asWritten) })),
    }));
}

export function populateDeclarationLocations(
  host: WorkspaceChannelsHost,
  program: SparkProgram,
  passWork: PassWorkCounter,
  profilerId: string | undefined,
): void {
  const uri = program.uri;
  profile("start", profilerId, "populateDeclarationLocations", uri);
  passWork.pass("populateDeclarationLocations", "top-level nodes");
  for (const [scriptIndex, scriptUri] of Object.keys(
    program.scripts,
  ).entries()) {
    const script = host.scriptDeclarationsOf(scriptUri, passWork);
    if (!script) {
      continue;
    }
    if (script.flowEnds.length > 0) {
      (program.flowEnds ??= {})[scriptUri] = script.flowEnds;
    }
    if (script.sceneSpans.length > 0) {
      (program.sceneSpans ??= {})[scriptUri] = script.sceneSpans;
    }
    const ui = host.uiSpansOf(scriptUri, passWork);
    if (ui.length > 0) {
      (program.uiSpans ??= {})[scriptUri] = ui;
    }
    for (const key of DECLARATION_LOCATION_KEYS) {
      for (const [name, range] of script[key]) {
        setStructField((program[key] ??= {}), name, [scriptIndex, ...range]);
      }
    }
    for (const [name, annotation] of script.storeTypes) {
      (program.storeTypes ??= Object.create(null))[name] = annotation;
    }
  }
  profile("end", profilerId, "populateDeclarationLocations", uri);
}
