import type { TextDocumentContentChangeEvent } from "vscode-languageserver-textdocument";
import { ChunkStore } from "../program/ChunkStore";
import type { ProgramRoot } from "../program/ProgramRoot";
import { rootChanges } from "../program/rootChanges";
import { profile } from "./diagnostics/profile";
import type { SparkdownDocumentRegistry } from "./documents/SparkdownDocumentRegistry";
import type { ProgramChangeSummary, SparkProgram } from "./types/programTypes";

export interface CachedCompileResult {
  readonly uri: string;
  readonly scripts: Record<string, number>;
  readonly filesEpoch: number;
  readonly program: SparkProgram;
  readonly produced: boolean;
}

export class CompileSessionTracker {
  protected _changeSequence = 0;
  protected _lastChangeId?: number;
  protected _lastChangeRoot?: ProgramRoot;
  protected _changeHazard = false;
  protected _editedFrom = new Map<string, number>();
  protected _changeFilesEpoch = -1;
  protected _lastCompileResult?: CachedCompileResult;
  protected _canonical?: { uri: string; scripts: Record<string, number> };
  protected _previewedSinceCanonical = false;
  protected _lastPreviewVersion = 0;

  get lastCompileResult(): CachedCompileResult | undefined {
    return this._lastCompileResult;
  }

  get editedFrom(): Map<string, number> {
    return this._editedFrom;
  }

  get lastCanonicalUri(): string | undefined {
    return this._lastCompileResult?.uri;
  }

  get lastCanonicalFilesEpoch(): number | undefined {
    return this._lastCompileResult?.filesEpoch;
  }

  get changeHazard(): boolean {
    return this._changeHazard;
  }

  noteChangeHazard(hazard: boolean): void {
    this._changeHazard = hazard;
  }

  nextPreviewVersion(): number {
    return --this._lastPreviewVersion;
  }

  markPreviewed(): void {
    this._previewedSinceCanonical = true;
  }

  noteDocumentEdits(
    uri: string,
    contentChanges: readonly TextDocumentContentChangeEvent[],
  ): void {
    for (const change of contentChanges) {
      const line = Math.max(0, "range" in change ? change.range.start.line : 0);
      const previous = this._editedFrom.get(uri);
      if (previous == null || line < previous) {
        this._editedFrom.set(uri, line);
      }
    }
  }

  isProgramOutdated(
    documents: Pick<SparkdownDocumentRegistry, "get">,
  ): boolean {
    const canonical = this._canonical;
    if (!canonical) return false;
    return !Object.entries(canonical.scripts).every(
      ([scriptUri, version]) => documents.get(scriptUri)?.version === version,
    );
  }

  needsCanonicalRefresh(
    documents: Pick<SparkdownDocumentRegistry, "get">,
  ): string | undefined {
    if (
      this._previewedSinceCanonical &&
      this._canonical &&
      !this.isProgramOutdated(documents)
    ) {
      return this._canonical.uri;
    }
    return undefined;
  }

  cachedCompile(
    uri: string,
    filesEpoch: number,
    documents: Pick<SparkdownDocumentRegistry, "get">,
  ): CachedCompileResult | undefined {
    const cached = this._lastCompileResult;
    if (
      cached &&
      cached.uri === uri &&
      cached.filesEpoch === filesEpoch &&
      Object.entries(cached.scripts).every(
        ([scriptUri, version]) => documents.get(scriptUri)?.version === version,
      )
    ) {
      return cached;
    }
    return undefined;
  }

  recordCompileResult(
    uri: string,
    filesEpoch: number,
    program: SparkProgram,
    produced: boolean,
    compileThrew: boolean,
  ): void {
    this._lastCompileResult = compileThrew
      ? undefined
      : {
          uri,
          scripts: { ...program.scripts },
          filesEpoch,
          program,
          produced,
        };
  }

  commitCanonical(): void {
    this._canonical = this._lastCompileResult
      ? {
          uri: this._lastCompileResult.uri,
          scripts: this._lastCompileResult.scripts,
        }
      : undefined;
    this._previewedSinceCanonical = false;
  }

  stampChangeSummary(params: {
    confined: boolean;
    filesEpoch: number;
    root?: ProgramRoot;
    lastBuild?: ChunkStore["lastBuild"];
    profilerId?: string;
  }): ProgramChangeSummary {
    const { confined, filesEpoch, root, lastBuild, profilerId } = params;
    const changedFrom: { [uri: string]: number } = {};
    for (const [uri, line] of this._editedFrom) {
      const at = Math.max(0, line);
      const previous = changedFrom[uri];
      if (previous == null || at < previous) {
        changedFrom[uri] = at;
      }
    }
    const summary: ProgramChangeSummary = {
      id: ++this._changeSequence,
      since: this._lastChangeId,
      changedFrom,
      confined: confined && filesEpoch === this._changeFilesEpoch,
    };
    if (root) {
      const before =
        this._lastChangeId !== undefined ? this._lastChangeRoot : undefined;
      profile("start", profilerId, "program/changes");
      summary.chunks = rootChanges(before, root, lastBuild);
      profile("end", profilerId, "program/changes");
      if (ChunkStore.verifyBuilds && lastBuild?.root === root) {
        const whole = JSON.stringify(rootChanges(before, root));
        if (JSON.stringify(summary.chunks) !== whole) {
          throw new Error(
            `ChunkStore.verifyBuilds: the change summary ${JSON.stringify(summary.chunks)} is not the whole-root comparison's ${whole}`,
          );
        }
      }
    }
    this._lastChangeRoot = root;
    this._lastChangeId = summary.id;
    this._changeFilesEpoch = filesEpoch;
    this._editedFrom.clear();
    this._changeHazard = false;
    return summary;
  }
}
