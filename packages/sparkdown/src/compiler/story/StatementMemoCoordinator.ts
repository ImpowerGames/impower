import { Choice } from "../../inkjs/compiler/Parser/ParsedHierarchy/Choice";
import { Gather } from "../../inkjs/compiler/Parser/ParsedHierarchy/Gather/Gather";
import type { ParsedObject } from "../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Statement } from "../../inkjs/compiler/Parser/ParsedHierarchy/Statement";
import { VariableAssignment as ParsedVariableAssignment } from "../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import type { ChunkStore } from "../../program/ChunkStore";
import type { StatementRecord } from "../../program/programFlows";
import type {
  MemoCandidate,
  ProgramResolver,
} from "../../program/ProgramResolver";
import { NUMBERED_SYNTHETIC_NAME } from "../../program/ProgramSymbols";
import type { CompiledBlock } from "../documents/annotators/CompilationAnnotator";
import type { SparkdownDocumentRegistry } from "../documents/SparkdownDocumentRegistry";
import { parsedChildren } from "../lower/weave/parsedChildren";
import {
  memosOf,
  namesHeldBy,
  nestedObjects,
  type StatementMemoEntry,
  type StatementMemoHost,
  type StatementMemoRetry,
} from "../lower/memo";
import { ContinuationGroup } from "../lower/display/displayCall";
import { isLoopInternal, loopExitOf } from "../lower/memo/statementShape";
import { fingerprintSource } from "../syntax/fingerprintSource";

const CANONICAL_SYNTH_NAME = NUMBERED_SYNTHETIC_NAME;

const ownsItsNumbering = (candidate: MemoCandidate): boolean => {
  const names = new Set<string>();
  const own = new Set<string>();
  let other = false;
  const visit = (obj: ParsedObject) => {
    if (candidate.nested?.has(obj)) {
      return;
    }
    if (
      obj instanceof ContinuationGroup ||
      ((obj instanceof Statement || obj instanceof Choice) && obj.uuid)
    ) {
      other = true;
    }
    if (isLoopInternal(obj)) {
      if (obj instanceof Gather && obj.name) {
        own.add(obj.name);
      } else if (obj instanceof ParsedVariableAssignment) {
        own.add(obj.variableName);
      }
    }
    for (const name of namesHeldBy(obj)) {
      if (CANONICAL_SYNTH_NAME.test(name)) {
        names.add(name);
        if (loopExitOf.has(obj)) {
          own.add(name);
        }
      }
    }
    parsedChildren(obj).forEach(visit);
  };
  candidate.objects.forEach(visit);
  return !other && [...names].every((name) => own.has(name));
};

export class StatementMemoCoordinator {
  protected _preludeStatementRecords = new Map<object, StatementRecord>();
  protected _blockRecords = new WeakMap<
    object,
    { record: StatementRecord; place: { from: number; to: number; uri: string } }
  >();
  protected readonly _memoHost: StatementMemoHost;

  constructor(getChunkStore: () => ChunkStore | undefined) {
    this._memoHost = {
      enabled: true,
      serving: true,
      usable: (entry) => {
        const store = getChunkStore();
        return (
          !!entry.resolution &&
          !!entry.chunk &&
          !!store &&
          store.holdsMemoChunk(entry.chunk, entry.generation)
        );
      },
    };
  }

  get memoHost(): StatementMemoHost {
    return this._memoHost;
  }

  get preludeStatementRecords(): Map<object, StatementRecord> {
    return this._preludeStatementRecords;
  }

  withMemosDisabled<T>(fn: () => T): T {
    const enabled = this._memoHost.enabled;
    this._memoHost.enabled = false;
    try {
      return fn();
    } finally {
      this._memoHost.enabled = enabled;
    }
  }

  withProvisionalMemos<T>(fn: () => T): T {
    const provisional = this._memoHost.provisional;
    this._memoHost.provisional = true;
    try {
      return fn();
    } finally {
      this._memoHost.provisional = provisional;
    }
  }

  unmovedRecord(
    block: object,
    from: number,
    to: number,
    line: number,
    previewUndo?: (() => void)[],
  ): StatementRecord | undefined {
    const kept = this._blockRecords.get(block);
    if (!kept || kept.record.line !== line) {
      return undefined;
    }
    const { record, place } = kept;
    if (place.from !== from || place.to !== to) {
      const { from: prevFrom, to: prevTo } = place;
      previewUndo?.push(() => {
        place.from = prevFrom;
        place.to = prevTo;
      });
      place.from = from;
      place.to = to;
    }
    return record;
  }

  statementRecord(params: {
    block: CompiledBlock;
    from: number;
    to: number;
    line: number;
    uri: string;
    documents: Pick<SparkdownDocumentRegistry, "get" | "tree">;
    previewUndo?: (() => void)[];
  }): StatementRecord {
    const { block, from, to, line, uri, documents, previewUndo } = params;
    const kept = this._blockRecords.get(block);
    if (kept && kept.place.uri === uri) {
      if (previewUndo) {
        const prevFrom = kept.place.from;
        const prevTo = kept.place.to;
        const prevLine = kept.record.line;
        previewUndo.push(() => {
          kept.place.from = prevFrom;
          kept.place.to = prevTo;
          kept.record.line = prevLine;
        });
      }
      kept.place.from = from;
      kept.place.to = to;
      kept.record.line = line;
      return kept.record;
    }
    const place = { from, to, uri };
    const shape = block.statement;
    const endOf = () =>
      shape ? Math.max(place.to, place.from + shape.to) : place.to;
    let source: string | undefined;
    let syntax: string | undefined;
    const textOf = (a: number, b: number) =>
      documents.get(uri)?.getText().slice(a, b) ?? "";
    const sourceOf = () => (source ??= textOf(place.from, endOf()));
    const fingerprintOf = (
      a: number,
      b: number,
      cuts: readonly { from: number; to: number }[] = [],
    ) =>
      fingerprintSource(
        documents.tree(uri),
        documents.get(uri)?.getText() ?? "",
        place.from + a,
        place.from + b,
        cuts.map((cut) => ({
          from: place.from + cut.from,
          to: place.from + cut.to,
        })),
      );
    let fingerprint: string | undefined;
    const columnOf = () =>
      documents.get(uri)?.positionAt(place.from).character ?? 0;
    const first = block.content?.[0];
    const record: StatementRecord = {
      uri,
      line,
      source: sourceOf,
      fingerprint: () =>
        (fingerprint ??= fingerprintOf(0, endOf() - place.from)),
      fingerprintOf,
      syntax: () =>
        (syntax ??= `${block.node ?? ""}\u0000${columnOf()}\u0000${sourceOf()}`),
      reads: JSON.stringify([
        [...(block.globalCallableReads ?? [])],
        [...(block.defineTypeReads ?? [])],
        block.reads ?? [],
      ]),
      range: first?.ownDebugMetadata ?? null,
      shape,
      lineAt: (offset) =>
        documents.get(uri)?.lineAt(place.from + offset) ?? record.line,
      columnAt: (offset) =>
        documents.get(uri)?.positionAt(place.from + offset).character ?? 0,
      text: (a, b) => textOf(place.from + a, place.from + b),
      lineEnd: (at) => {
        const doc = documents.get(uri);
        if (!doc) {
          return 0;
        }
        const text = doc.getText();
        const start = doc.offsetAt({ line: at, character: 0 });
        const end = text.indexOf("\n", start);
        return (end < 0 ? text.length : end) - start;
      },
    };
    this._blockRecords.set(block, { record, place });
    return record;
  }

  noteMemos(
    block: CompiledBlock,
    record: StatementRecord,
    prevCompilationIds: ReadonlySet<object> | undefined,
    memoBlocks: Set<CompiledBlock>,
    memoCandidates: Map<ParsedObject, MemoCandidate>,
  ): void {
    if (block.memoized?.length) {
      memoBlocks.add(block);
    }
    if (!prevCompilationIds?.has(block)) {
      this.addMemoCandidates(block, record, memoCandidates);
    }
  }

  addMemoCandidates(
    block: CompiledBlock,
    record: StatementRecord,
    memoCandidates: Map<ParsedObject, MemoCandidate>,
  ): void {
    if (!block.statement || !record.lineAt || !record.text) {
      return;
    }
    for (const shape of memosOf(block.statement).lowered) {
      const text = record.text(shape.from, shape.to);
      const skipped = text.length - text.replace(/^[ \t]+/, "").length;
      const candidate: MemoCandidate = {
        entry: shape.memo!,
        objects: shape.objects,
        line: record.lineAt(shape.from + skipped) + 1,
        endLine: record.lineAt(shape.to) + 1,
        nested: shape.bodies.length > 0 ? nestedObjects(shape) : undefined,
      };
      for (const obj of shape.objects) {
        memoCandidates.set(obj, candidate);
      }
    }
  }

  dropNumberedMemos(
    memoCandidates: Map<ParsedObject, MemoCandidate>,
    isSynthFree: (obj: ParsedObject) => boolean,
  ): void {
    for (const [obj, candidate] of memoCandidates) {
      if (
        !candidate.objects.every((held) => isSynthFree(held)) &&
        !ownsItsNumbering(candidate)
      ) {
        memoCandidates.delete(obj);
      }
    }
  }

  noteCarriedMemos(params: {
    blocks: Iterable<object>;
    statementRecords: ReadonlyMap<object, StatementRecord>;
    prevCompilationIds: ReadonlySet<object> | undefined;
    memoCandidates: Map<ParsedObject, MemoCandidate>;
    isSynthFree: (obj: ParsedObject) => boolean;
  }): void {
    const {
      blocks,
      statementRecords,
      prevCompilationIds,
      memoCandidates,
      isSynthFree,
    } = params;
    let added = false;
    for (const block of blocks) {
      const record = statementRecords.get(block);
      if (record && prevCompilationIds?.has(block)) {
        this.addMemoCandidates(block as CompiledBlock, record, memoCandidates);
        added = true;
      }
    }
    if (added) {
      this.dropNumberedMemos(memoCandidates, isSynthFree);
    }
  }

  completeMemos(
    resolver: ProgramResolver | undefined,
    store: ChunkStore | undefined,
    memoCandidates: ReadonlyMap<ParsedObject, MemoCandidate>,
  ): void {
    const resolutions = resolver?.memoResolutionsLastResolve;
    if (!resolutions || !store || resolutions.size === 0) {
      return;
    }
    const candidates = new Map<StatementMemoEntry, MemoCandidate>();
    for (const candidate of memoCandidates.values()) {
      candidates.set(candidate.entry, candidate);
    }
    for (const [entry, resolution] of resolutions) {
      if (!candidates.has(entry)) {
        continue;
      }
      const chunk = store.memoChunk(entry);
      if (chunk) {
        entry.resolution = resolution;
        entry.chunk = chunk;
        entry.generation = store.table.generation;
      }
    }
  }

  relowerMemos(
    retry: StatementMemoRetry,
    all: boolean,
    memoBlocks: ReadonlySet<CompiledBlock>,
    documents: Pick<SparkdownDocumentRegistry, "relowerCompilations">,
    previewUndo?: (() => void)[],
  ): void {
    const entries = new Set(retry.entries);
    const ranges = new Map<string, { from: number; to: number }[]>();
    const markStale = (memo: StatementMemoEntry) => {
      if (!memo.stale) {
        previewUndo?.push(() => {
          memo.stale = false;
        });
      }
      memo.stale = true;
    };
    for (const block of memoBlocks) {
      const served = memosOf(block.statement).served;
      const stale = all
        ? served
        : served.filter((shape) => entries.has(shape.memo!));
      const place = this._blockRecords.get(block)?.place;
      if (stale.length === 0 || !place) {
        continue;
      }
      for (const shape of memosOf(block.statement).lowered) {
        if (entries.has(shape.memo!)) {
          markStale(shape.memo!);
        }
      }
      for (const shape of stale) {
        const memo = shape.memo!;
        markStale(memo);
        for (const descendant of memo.owner?.descendants ?? []) {
          if (entries.has(descendant)) {
            markStale(descendant);
          }
        }
      }
      let list = ranges.get(place.uri);
      if (!list) {
        list = [];
        ranges.set(place.uri, list);
      }
      list.push({ from: place.from, to: place.to });
    }
    const serving = this._memoHost.serving;
    this._memoHost.serving = serving && !all;
    try {
      for (const [uri, list] of ranges) {
        documents.relowerCompilations(uri, list);
      }
    } finally {
      this._memoHost.serving = serving;
    }
  }
}
