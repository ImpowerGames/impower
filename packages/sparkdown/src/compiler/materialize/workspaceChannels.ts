import { assetCollisionDiagnostic } from "../diagnostics/compilerDiagnostics";
import { evaluatedIn, type PassWorkCounter } from "../diagnostics/passWork";
import { profile } from "../diagnostics/profile";
import { luauFileName } from "../syntax/parser";
import type { File, SparkProgram } from "../types/programTypes";

export type DeclarationRange = [
  startLine: number,
  startColumn: number,
  endLine: number,
  endColumn: number,
];

export const DECLARATION_LOCATION_KEYS = [
  "functionLocations",
  "sceneLocations",
  "branchLocations",
  "labelLocations",
] as const;

export type ScriptDeclarations = Record<
  (typeof DECLARATION_LOCATION_KEYS)[number],
  [name: string, range: DeclarationRange][]
> & {
  flowEnds: [headerLine: number, endLine: number][];
  sceneSpans: [headerLine: number, lastLine: number][];
  storeTypes: [name: string, annotation: string][];
};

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
    files: readonly string[];
    asWritten: boolean;
    collisions: (readonly [uri: string, other: string, name: string])[];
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
    let collisions: (readonly [uri: string, other: string, name: string])[];
    if (
      kept &&
      kept.asWritten === asWritten &&
      kept.files.length === files.length &&
      kept.files.every((uri, i) => uri === files[i])
    ) {
      work.reused += files.length;
      collisions = kept.collisions;
    } else {
      collisions = findLuauNameCollisions(files, asWritten, work);
      if (commit) {
        this._sharedLuauNames = { files, asWritten, collisions };
      }
    }
    for (const [uri, other, name] of collisions) {
      ((program.diagnostics ??= {})[uri] ??= []).push(
        assetCollisionDiagnostic(other, "luau", name),
      );
    }
  }
}

function findLuauNameCollisions(
  files: readonly string[],
  asWritten: boolean,
  work: ReturnType<PassWorkCounter["pass"]>,
): (readonly [uri: string, other: string, name: string])[] {
  const byName = new Map<string, string[]>();
  for (const uri of files) {
    evaluatedIn(work, uri);
    const name = luauFileName(uri, asWritten);
    byName.set(name, [...(byName.get(name) ?? []), uri]);
  }
  const collisions: (readonly [uri: string, other: string, name: string])[] = [];
  for (const [name, uris] of byName) {
    if (uris.length > 1) {
      for (const uri of uris) {
        collisions.push([uri, uris.find((u) => u !== uri)!, name]);
      }
    }
  }
  return collisions;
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
        (program[key] ??= {})[name] = [scriptIndex, ...range];
      }
    }
    for (const [name, annotation] of script.storeTypes) {
      (program.storeTypes ??= Object.create(null))[name] = annotation;
    }
  }
  profile("end", profilerId, "populateDeclarationLocations", uri);
}
