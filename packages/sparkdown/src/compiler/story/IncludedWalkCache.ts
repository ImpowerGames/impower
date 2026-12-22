import type { Tree } from "@lezer/common";
import type { ParsedObject } from "../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import type { Story } from "../../inkjs/compiler/Parser/ParsedHierarchy/Story";
import type { StatementRecord } from "../../program/programFlows";
import { BLOCK_WALK, FLOW_RUNS, type PassWorkCounter } from "../diagnostics/passWork";
import type { CompiledBlock } from "../documents/annotators/CompilationAnnotator";
import type { SparkDiagnostic } from "../types/diagnosticTypes";
import type { SparkProgram } from "../types/programTypes";
import type { ChunkRecord, FlowRun } from "./FlowRunCache";

export interface WalkSource {
  readonly compilations: object;
  readonly tree: Tree | undefined;
  readonly version: number | undefined;
  readonly skipValidation: boolean;
}

export interface IncludedWalkHost {
  source(uri: string): WalkSource;
  holdsRun(block: object): boolean;
  isCarried(block: object): boolean;
}

export interface WalkedScript {
  readonly story: Story;
  readonly chunkRecords: readonly ChunkRecord[];
}

export interface WalkOutput {
  readonly commit: boolean;
  readonly flowReuseDisabled: boolean;
  readonly passWork: PassWorkCounter;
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

interface WalkStart {
  readonly blocks: number;
  readonly contexts: number;
  readonly census: number;
  readonly diagnostics: number;
}

interface KeptWalk {
  readonly source: WalkSource;
  readonly declarationOnly: boolean;
  readonly story: Story;
  readonly records: number;
  readonly statements: readonly (readonly [object, StatementRecord])[];
  readonly memoBlocks: readonly CompiledBlock[];
  readonly flowRuns: readonly (readonly [object, FlowRun])[];
  readonly contexts: readonly Record<string, any>[];
  readonly census: readonly string[];
  readonly diagnostics: readonly SparkDiagnostic[];
}

const pushAll = <T>(into: T[], from: readonly T[]): void => {
  for (const item of from) into.push(item);
};

const sameSource = (a: WalkSource, b: WalkSource): boolean =>
  a.compilations === b.compilations &&
  a.tree === b.tree &&
  a.version === b.version &&
  a.skipValidation === b.skipValidation;

export class IncludedWalkCache {
  protected _walks = new Map<string, KeptWalk>();

  constructor(protected readonly _host: IncludedWalkHost) {}

  clear(): void {
    this._walks.clear();
  }

  walk(out: WalkOutput, declarationOnly: boolean, walkScript: () => WalkedScript): Story {
    const source = this._host.source(out.uri);
    const reused = out.flowReuseDisabled ? undefined : this.reuse(out, source, declarationOnly);
    if (reused) return reused;
    const start = this.begin(out);
    const walked = walkScript();
    if (out.commit) this.keep(out, start, source, declarationOnly, walked);
    return walked.story;
  }

  protected begin(out: WalkOutput): WalkStart {
    return {
      blocks: out.defineScopeBlocks.length,
      contexts: out.contextContributions.length,
      census: out.censusEntries.length,
      diagnostics: out.program.diagnostics?.[out.uri]?.length ?? 0,
    };
  }

  protected keep(
    out: WalkOutput,
    start: WalkStart,
    source: WalkSource,
    declarationOnly: boolean,
    { story, chunkRecords }: WalkedScript,
  ): void {
    if (chunkRecords.some(({ block }) => block.sparkle || block.defaultDefinitions || this._host.holdsRun(block))) {
      this._walks.delete(out.uri);
      return;
    }
    const blocks = out.defineScopeBlocks.slice(start.blocks);
    this._walks.set(out.uri, {
      source,
      declarationOnly,
      story,
      records: chunkRecords.length,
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

  protected reuse(out: WalkOutput, source: WalkSource, declarationOnly: boolean): Story | undefined {
    const kept = this._walks.get(out.uri);
    if (
      !kept ||
      kept.declarationOnly !== declarationOnly ||
      !sameSource(kept.source, source) ||
      !kept.statements.every(([block]) => this._host.isCarried(block))
    ) {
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
    out.passWork.pass(BLOCK_WALK, "statements").reused += kept.records;
    out.passWork.pass(FLOW_RUNS, "flow runs").reused += kept.flowRuns.length;
    return kept.story;
  }

  protected saveParents(content: readonly ParsedObject[], previewUndo?: (() => void)[]): void {
    if (!previewUndo) return;
    const parents = content.map((obj) => obj.parent);
    previewUndo.push(() => content.forEach((obj, i) => (obj.parent = parents[i]!)));
  }
}
