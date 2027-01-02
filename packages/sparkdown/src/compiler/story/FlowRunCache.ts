import { ConstantDeclaration } from "../../inkjs/compiler/Parser/ParsedHierarchy/Declaration/ConstantDeclaration";
import { ExternalDeclaration } from "../../inkjs/compiler/Parser/ParsedHierarchy/Declaration/ExternalDeclaration";
import type { FlowBase } from "../../inkjs/compiler/Parser/ParsedHierarchy/Flow/FlowBase";
import { Knot } from "../../inkjs/compiler/Parser/ParsedHierarchy/Knot";
import type { ParsedObject } from "../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { RunCall } from "../../inkjs/compiler/Parser/ParsedHierarchy/RunCall";
import { Stitch } from "../../inkjs/compiler/Parser/ParsedHierarchy/Stitch";
import { StructDefinition } from "../../inkjs/compiler/Parser/ParsedHierarchy/Struct/StructDefinition";
import { VariableAssignment as ParsedVariableAssignment } from "../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import type { PassWork } from "../types/diagnosticTypes";
import { isClosedFunctionFlow } from "../lower/weave/storyWeave";
import { isRootDefine, isScopedDefine } from "./scopeDefineInstances";

export type FlowRun = { flow: FlowBase; contentChunks: object[] };

export interface ChunkReuseScan {
  disqualifies: boolean;
  declaredNames: string[];
  runCalls: RunCall[];
}

export interface ChunkRecord {
  block: any;
  from: number;
  to: number;
}

const chunkFlowKind = (
  block: any,
): "knot" | "stitch" | "external" | "body" | "none" => {
  const first = block?.content?.[0];
  if (first instanceof Knot) return "knot";
  if (first instanceof Stitch) return "stitch";
  if (first instanceof ExternalDeclaration) return "external";
  if (first) return "body";
  return "none";
};

const rootDefineNames = (nodes: readonly ParsedObject[]): string[] =>
  nodes.flatMap((node) => [
    ...(isRootDefine(node) ? [node.variableName] : []),
    ...rootDefineNames(node.content ?? []),
  ]);

const isClosedFunctionChunk = (block: any): boolean =>
  isClosedFunctionFlow(block?.content?.[0]);

export class FlowRunCache {
  protected _prevFlowRuns?: Map<object, FlowRun>;
  protected _chunkStampOffset = new WeakMap<object, number>();
  protected _disableNextCompile = false;
  protected _chunkReuseScan?: WeakMap<object, ChunkReuseScan>;

  get disableNextCompile(): boolean {
    return this._disableNextCompile;
  }

  set disableNextCompile(value: boolean) {
    this._disableNextCompile = value;
  }

  beginAttempt(
    uri: string,
    filesEpoch: number,
    commit: boolean,
    lastCanonicalUri: string | undefined,
    lastCanonicalFilesEpoch: number | undefined,
  ): { disableReuse: boolean; flowReuseDisabled: boolean } {
    const disableReuse = this._disableNextCompile;
    const flowReuseDisabled =
      disableReuse ||
      lastCanonicalUri !== uri ||
      lastCanonicalFilesEpoch !== filesEpoch;
    if (commit) {
      this._disableNextCompile = false;
    }
    return { disableReuse, flowReuseDisabled };
  }

  restoreDisableFlag(disableReuse: boolean, commit: boolean): void {
    if (commit) {
      this._disableNextCompile = disableReuse;
    }
  }

  resetOnCompileError(commit: boolean): void {
    if (commit) {
      this._prevFlowRuns = undefined;
      this._disableNextCompile = true;
    }
  }

  commitRuns(nextFlowRuns: Map<object, FlowRun>): void {
    this._prevFlowRuns = nextFlowRuns;
  }

  stampOffsetOf(block: object): number | undefined {
    return this._chunkStampOffset.get(block);
  }

  noteStampOffset(block: object, lineNumberOffset: number, commit: boolean): void {
    if (commit) {
      this._chunkStampOffset.set(block, lineNumberOffset);
    }
  }

  scanChunk(block: any): ChunkReuseScan {
    let cached = this._chunkReuseScan?.get(block);
    if (cached) {
      return cached;
    }
    let disqualifies = false;
    const declaredNames: string[] = [];
    const runCalls: RunCall[] = [];
    const scan = (nodes: ParsedObject[]) => {
      for (const n of nodes) {
        if (n instanceof RunCall) {
          runCalls.push(n);
        } else if (n instanceof ConstantDeclaration) {
          disqualifies = true;
          if (n.constantName) {
            declaredNames.push(`c:${n.constantName}`);
          }
        } else if (
          n instanceof ExternalDeclaration ||
          n instanceof StructDefinition ||
          (n instanceof ParsedVariableAssignment && n.isGlobalDeclaration)
        ) {
          disqualifies = true;
          const globalName =
            n instanceof ParsedVariableAssignment
              ? n.variableName
              : n.identifier?.name;
          if (globalName && !isScopedDefine(n)) {
            const declares = n instanceof StructDefinition ? "t" : "g";
            declaredNames.push(`${declares}:${globalName}`);
          }
        }
        if (n.content) {
          scan(n.content);
        }
      }
    };
    if (block?.content) {
      scan(block.content);
    }
    for (const name of rootDefineNames(block?.hoistedKnots ?? [])) {
      declaredNames.push(`k:${name}`);
    }
    cached = { disqualifies, declaredNames, runCalls };
    (this._chunkReuseScan ??= new WeakMap()).set(block, cached);
    return cached;
  }

  holdsRun(block: any): boolean {
    return !!block.run || this.scanChunk(block).runCalls.length > 0;
  }

  scanChunksForCensus(params: {
    uri: string;
    chunkRecords: readonly ChunkRecord[];
    injectingPrelude: boolean;
    prevCompilationIds: ReadonlySet<object> | undefined;
    censusEntries: string[];
    isRedefinition: (rec: ChunkRecord) => boolean;
  }): boolean {
    const {
      uri,
      chunkRecords,
      injectingPrelude,
      prevCompilationIds,
      censusEntries,
      isRedefinition,
    } = params;
    let changeHazard = false;
    for (const rec of chunkRecords) {
      const block = rec.block;
      if ((!block.content && !block.hoistedKnots) || isRedefinition(rec)) continue;
      const scan = this.scanChunk(block);
      if (!injectingPrelude) {
        for (const name of scan.declaredNames) {
          censusEntries.push(`${uri}|${name}`);
        }
      }
      if (prevCompilationIds && !prevCompilationIds.has(block)) {
        if (scan.disqualifies) changeHazard = true;
      }
    }
    return changeHazard;
  }

  tryReuseFlowRun(params: {
    declBlock: object;
    startIdx: number;
    chunkRecords: readonly ChunkRecord[];
    flowReuseDisabled: boolean;
    refused: (rec: ChunkRecord) => boolean;
    reuseSkipBlocks: Set<object>;
    nextFlowRuns: Map<object, FlowRun>;
    flowRunsWork: PassWork;
  }): FlowBase | undefined {
    const {
      declBlock,
      startIdx,
      chunkRecords,
      flowReuseDisabled,
      refused,
      reuseSkipBlocks,
      nextFlowRuns,
      flowRunsWork,
    } = params;
    if (flowReuseDisabled || !this._prevFlowRuns) {
      return undefined;
    }
    const prevRun = this._prevFlowRuns.get(declBlock);
    if (!prevRun) {
      return undefined;
    }
    const nextIdx = this.matchRunChunks(
      prevRun.contentChunks,
      startIdx,
      chunkRecords,
      refused,
    );
    if (nextIdx < 0) {
      return undefined;
    }
    if (!this.hasCleanFollowingBoundary(declBlock, nextIdx, chunkRecords, refused)) {
      return undefined;
    }
    for (const c of prevRun.contentChunks) {
      reuseSkipBlocks.add(c);
    }
    nextFlowRuns.set(declBlock, prevRun);
    flowRunsWork.reused += 1;
    return prevRun.flow;
  }

  protected matchRunChunks(
    runChunks: readonly object[],
    startIdx: number,
    chunkRecords: readonly ChunkRecord[],
    refused: (rec: ChunkRecord) => boolean,
  ): number {
    let k = 0;
    let j = startIdx;
    while (k < runChunks.length) {
      if (j >= chunkRecords.length) {
        return -1;
      }
      const cb = chunkRecords[j]!.block;
      if (this.holdsRun(cb) || refused(chunkRecords[j]!)) {
        return -1;
      }
      if (!cb.content || (k > 0 && isClosedFunctionChunk(cb))) {
        j++;
        continue;
      }
      if (cb !== runChunks[k] || this.scanChunk(cb).disqualifies) {
        return -1;
      }
      j++;
      k++;
    }
    return j;
  }

  protected hasCleanFollowingBoundary(
    declBlock: object,
    fromIdx: number,
    chunkRecords: readonly ChunkRecord[],
    refused: (rec: ChunkRecord) => boolean,
  ): boolean {
    if (isClosedFunctionChunk(declBlock)) {
      return true;
    }
    for (let m = fromIdx; m < chunkRecords.length; m++) {
      const cb = chunkRecords[m]!.block;
      if (this.holdsRun(cb)) {
        return false;
      }
      if (!cb.content || isClosedFunctionChunk(cb) || refused(chunkRecords[m]!)) {
        continue;
      }
      const kind = chunkFlowKind(cb);
      return kind === "knot" || kind === "external";
    }
    return true;
  }
}
