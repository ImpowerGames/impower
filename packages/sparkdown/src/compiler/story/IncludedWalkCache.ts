import type { Tree } from "@lezer/common";
import type { ParsedObject } from "../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import type { Story } from "../../inkjs/compiler/Parser/ParsedHierarchy/Story";
import type { StatementRecord } from "../../program/programFlows";
import type { CompiledBlock } from "../documents/annotators/CompilationAnnotator";
import type { SparkDiagnostic } from "../types/diagnosticTypes";
import type { SparkProgram } from "../types/programTypes";
import type { ChunkRecord, FlowRun, FlowRunCache } from "./FlowRunCache";

export interface WalkSource {
  readonly compilations: object;
  readonly tree: Tree | undefined;
  readonly version: number | undefined;
  readonly declarationOnly: boolean;
  readonly skipValidation: boolean;
}

export interface WalkOutput {
  readonly uri: string;
  readonly program: SparkProgram;
  readonly compilationIds: Set<object>;
  readonly defineScopeBlocks: object[];
  readonly statementRecords: Map<object, StatementRecord>;
  readonly memoBlocks: Set<CompiledBlock>;
  readonly nextFlowRuns: Map<object, FlowRun>;
  readonly contextContributions: Record<string, any>[];
  readonly censusEntries: string[];
  readonly previewUndo?: (() => void)[];
}

export interface WalkStart {
  readonly blocks: number;
  readonly contexts: number;
  readonly census: number;
  readonly diagnostics: number;
}

interface KeptWalk {
  readonly source: WalkSource;
  readonly story: Story;
  readonly records: number;
  readonly statements: readonly (readonly [object, StatementRecord])[];
  readonly memoBlocks: readonly CompiledBlock[];
  readonly flowRuns: readonly (readonly [object, FlowRun])[];
  readonly contexts: readonly Record<string, any>[];
  readonly census: readonly string[];
  readonly diagnostics: readonly SparkDiagnostic[];
}

export interface ReusedWalk {
  readonly story: Story;
  readonly records: number;
  readonly flowRuns: number;
}

const pushAll = <T>(into: T[], from: readonly T[]): void => {
  for (const item of from) into.push(item);
};

const sameSource = (a: WalkSource, b: WalkSource): boolean =>
  a.compilations === b.compilations &&
  a.tree === b.tree &&
  a.version === b.version &&
  a.declarationOnly === b.declarationOnly &&
  a.skipValidation === b.skipValidation;

export class IncludedWalkCache {
  protected _walks = new Map<string, KeptWalk>();

  clear(): void {
    this._walks.clear();
  }

  begin(out: WalkOutput): WalkStart {
    return {
      blocks: out.defineScopeBlocks.length,
      contexts: out.contextContributions.length,
      census: out.censusEntries.length,
      diagnostics: out.program.diagnostics?.[out.uri]?.length ?? 0,
    };
  }

  keep(
    out: WalkOutput,
    start: WalkStart,
    source: WalkSource,
    records: readonly ChunkRecord[],
    story: Story,
    flowRuns: FlowRunCache,
  ): void {
    if (records.some(({ block }) => block.sparkle || block.defaultDefinitions || flowRuns.holdsRun(block))) {
      this._walks.delete(out.uri);
      return;
    }
    const blocks = out.defineScopeBlocks.slice(start.blocks);
    this._walks.set(out.uri, {
      source,
      story,
      records: records.length,
      statements: blocks.map((block) => [block, out.statementRecords.get(block)!] as const),
      memoBlocks: (blocks as CompiledBlock[]).filter((block) => out.memoBlocks.has(block)),
      flowRuns: blocks.flatMap((block) => {
        const run = out.nextFlowRuns.get(block);
        return run ? [[block, run] as const] : [];
      }),
      contexts: out.contextContributions.slice(start.contexts),
      census: out.censusEntries.slice(start.census),
      diagnostics: (out.program.diagnostics?.[out.uri] ?? []).slice(start.diagnostics).map((found) => ({ ...found })),
    });
  }

  reuse(
    out: WalkOutput,
    source: WalkSource,
    isCarried: (block: object) => boolean,
  ): ReusedWalk | undefined {
    const kept = this._walks.get(out.uri);
    if (!kept || !sameSource(kept.source, source) || !kept.statements.every(([block]) => isCarried(block))) {
      return undefined;
    }
    for (const [block, record] of kept.statements) {
      out.compilationIds.add(block);
      out.defineScopeBlocks.push(block);
      out.statementRecords.set(block, record);
    }
    for (const block of kept.memoBlocks) out.memoBlocks.add(block);
    for (const [block, run] of kept.flowRuns) out.nextFlowRuns.set(block, run);
    pushAll(out.contextContributions, kept.contexts);
    pushAll(out.censusEntries, kept.census);
    if (kept.diagnostics.length > 0) {
      pushAll(
        ((out.program.diagnostics ??= {})[out.uri] ??= []),
        kept.diagnostics.map((found) => ({ ...found })),
      );
    }
    this.saveParents(kept.story.content, out.previewUndo);
    return { story: kept.story, records: kept.records, flowRuns: kept.flowRuns.length };
  }

  protected saveParents(content: readonly ParsedObject[], previewUndo?: (() => void)[]): void {
    if (!previewUndo) return;
    const parents = content.map((obj) => obj.parent);
    previewUndo.push(() => content.forEach((obj, i) => (obj.parent = parents[i]!)));
  }
}
