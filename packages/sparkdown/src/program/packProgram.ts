import { MAX_COUNT, MAX_ID } from "./byteLayout";
import { PackedProgramError } from "./PackedProgramError";
import { chunkId, type ProgramChunk } from "./ProgramChunk";
import {
  chunkIn,
  type ProgramRoot,
  type ProgramRootParts,
  type RunFile,
  type SequenceRow,
} from "./ProgramRoot";
import { UNDEFINED_KIND } from "./ProgramSymbols";
import type { ProgramTableSnapshot } from "./ProgramTable";
import {
  NO_BASE,
  type KeyedRecord,
  type KeyedSection,
  type ListSection,
  type PackedHeader,
  type PackedSections,
  type SequenceRecord,
} from "./packedProgram";
import { encodePacked, isValueHolder } from "./packedProgramCodec";

export const packProgram = (root: ProgramRoot): Uint8Array =>
  encodePacked({ header: headerOf(root, NO_BASE), sections: sectionsOf(root) });

export const packProgramUpdate = (
  root: ProgramRoot,
  previous: ProgramRoot,
): Uint8Array =>
  continues(root.table, previous.table)
    ? encodePacked({
        header: headerOf(root, baseOf(previous)),
        sections: changedSections(root, previous),
      })
    : packProgram(root);

const baseOf = (previous: ProgramRoot): number => {
  if (!Number.isInteger(previous.id) || previous.id < 0 || previous.id > MAX_ID) {
    throw new PackedProgramError(
      "unpackable",
      `An update names the root it applies to by an id from 0 to ${MAX_ID}, and that root's id is ${previous.id}.`,
    );
  }
  return previous.id;
};

const NO_COUNT_ID = -1;

const NO_REMAP = new Int32Array(0);

const headerOf = (root: ProgramRoot, base: number): PackedHeader => ({
  generation: root.generation,
  id: root.id,
  since: root.since,
  base,
  counted: root.table.counted,
  tables: root.tables !== null,
  luauEntry: root.tables?.luauEntry === true,
});

const continues = (
  table: ProgramTableSnapshot,
  before: ProgramTableSnapshot,
): boolean =>
  table.generation === before.generation &&
  table.strings === before.strings &&
  table.numbers === before.numbers &&
  table.symbols === before.symbols &&
  table.countIds === before.countIds &&
  table.extent.strings >= before.extent.strings &&
  table.extent.numbers >= before.extent.numbers &&
  table.extent.symbols >= before.extent.symbols;

const generationOf = (parts: ProgramRootParts): number => {
  const { generation } = parts;
  if (!Number.isInteger(generation) || generation < 0 || generation > MAX_COUNT) {
    throw new PackedProgramError(
      "unpackable",
      `A root's generation is a count from 0 to ${MAX_COUNT}, and root ${parts.id} is of generation ${generation}.`,
    );
  }
  return generation;
};

const remapsOf = (parts: ProgramRootParts): Int32Array[] =>
  Array.from(
    { length: generationOf(parts) },
    (_, generation) => parts.symbolRemaps[generation] ?? NO_REMAP,
  );

const sameRemap = (a: Int32Array, b: Int32Array): boolean =>
  a === b || (a.length === b.length && a.every((symbol, i) => symbol === b[i]));

const sameRemaps = (a: readonly Int32Array[], b: readonly Int32Array[]): boolean =>
  a.length === b.length && a.every((remap, i) => sameRemap(remap, b[i]!));

const byKey = (a: KeyedRecord<unknown>, b: KeyedRecord<unknown>) => a.key - b.key;

const ascending = (a: number, b: number) => a - b;

const from = <T>(items: readonly T[], base: number, end: number): ListSection<T> => ({
  base,
  items: items.slice(base, end),
});

const countIdsFrom = (table: ProgramTableSnapshot, base: number): ListSection<number> => ({
  base,
  items: Array.from(
    { length: table.extent.symbols - base },
    (_, i) => table.countIds[base + i] ?? NO_COUNT_ID,
  ),
});

const storedKind = (parts: ProgramRootParts, symbol: number): number =>
  symbol < parts.definitions.kind.length && !parts.flows.has(symbol)
    ? parts.definitions.kind[symbol]!
    : UNDEFINED_KIND;

const changedKinds = (
  parts: ProgramRootParts,
  before: ProgramRootParts | undefined,
): KeyedSection<number> => {
  const removed: number[] = [];
  const records: KeyedRecord<number>[] = [];
  const symbols = Math.max(
    parts.definitions.kind.length,
    before?.definitions.kind.length ?? 0,
  );
  for (let symbol = 0; symbol < symbols; symbol += 1) {
    const kind = storedKind(parts, symbol);
    if (kind === (before ? storedKind(before, symbol) : UNDEFINED_KIND)) {
      continue;
    }
    if (kind === UNDEFINED_KIND) {
      removed.push(symbol);
    } else {
      records.push({ key: symbol, value: kind });
    }
  }
  return { removed, records };
};

const flowOrderOf = (parts: ProgramRootParts): number[] => [...parts.flows.values()];

const sameIds = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((id, i) => id === b[i]);

const changedEntries = <T>(
  entries: ReadonlyMap<number, T>,
  before: ReadonlyMap<number, T>,
  same: (a: T, b: T) => boolean,
): KeyedSection<T> => {
  const removed: number[] = [];
  const records: KeyedRecord<T>[] = [];
  for (const [key, value] of entries) {
    const was = before.get(key);
    if (was === undefined || !same(value, was)) {
      records.push({ key, value });
    }
  }
  for (const key of before.keys()) {
    if (!entries.has(key)) {
      removed.push(key);
    }
  }
  return { removed: removed.sort(ascending), records: records.sort(byKey) };
};

const shownLabel = (parts: ProgramRootParts, symbol: number): string | undefined => {
  const label = parts.labels.get(symbol);
  return label === parts.table.symbols[symbol] ? undefined : label;
};

const changedLabels = (
  parts: ProgramRootParts,
  before: ProgramRootParts | undefined,
): KeyedSection<string> => {
  const removed: number[] = [];
  const records: KeyedRecord<string>[] = [];
  for (const symbol of parts.labels.keys()) {
    const label = shownLabel(parts, symbol);
    if (label !== undefined && label !== (before && shownLabel(before, symbol))) {
      records.push({ key: symbol, value: label });
    }
  }
  for (const symbol of before?.labels.keys() ?? []) {
    if (shownLabel(before!, symbol) !== undefined && shownLabel(parts, symbol) === undefined) {
      removed.push(symbol);
    }
  }
  return { removed: removed.sort(ascending), records: records.sort(byKey) };
};

const sameRunFile = (a: RunFile, b: RunFile): boolean =>
  a.uri === b.uri && a.label === b.label;

const sequenceRecord = (row: SequenceRow): KeyedRecord<SequenceRecord> => ({
  key: row.id,
  value: {
    flow: row.flow,
    kind: row.kind,
    owner: row.owner,
    block: row.block,
    firstLine: row.firstLine,
    span: row.span,
    uri: row.uri,
    chunks: row.arrays.chunks.map(chunkId),
    lineStarts: row.arrays.lineStarts,
  },
});

const sameRecord = (row: SequenceRow, was: SequenceRow): boolean =>
  row.flow === was.flow &&
  row.kind === was.kind &&
  row.owner === was.owner &&
  row.block === was.block &&
  row.firstLine === was.firstLine &&
  row.span === was.span &&
  row.uri === was.uri &&
  sameIds(row.arrays.lineStarts, was.arrays.lineStarts) &&
  row.arrays.chunks.length === was.arrays.chunks.length &&
  row.arrays.chunks.every((chunk, entry) => chunkId(chunk) === chunkId(was.arrays.chunks[entry]!));

const sameWords = (chunk: ProgramChunk, was: ProgramChunk | undefined): boolean =>
  chunk === was ||
  (was !== undefined &&
    chunk.length === was.length &&
    chunk.every((word, at) => word === was[at]));

const changedSequences = (
  root: ProgramRoot,
  previous: ProgramRoot | undefined,
): Pick<PackedSections, "sequences" | "chunks"> => {
  const rows: SequenceRow[] = [];
  const removedRows: number[] = [];
  const chunks: KeyedRecord<ProgramChunk>[] = [];
  const removedChunks: number[] = [];
  const leave = (was: SequenceRow) => {
    for (const chunk of was.arrays.chunks) {
      if (!chunkIn(root, chunkId(chunk))) {
        removedChunks.push(chunkId(chunk));
      }
    }
  };
  const placed = new Set<number>();
  const place = (row: SequenceRow, chunk: ProgramChunk) => {
    const id = chunkId(chunk);
    const before = previous?.sequence(previous.parts.chunkIndex.get(id));
    const stillThere = before !== undefined && before.id !== row.id && root.sequence(before.id) === before;
    if (placed.has(id) || stillThere) {
      throw new PackedProgramError(
        "unpackable",
        `Chunk ${id} stands in two sequences of root ${root.id}, and a packed program holds a chunk once.`,
      );
    }
    placed.add(id);
  };
  for (const [key, row] of root.parts.sequences) {
    if (key !== row.id) {
      throw new PackedProgramError(
        "unpackable",
        `Root ${root.id} holds sequence ${row.id} under the key ${key}, and a packed program keys a sequence by its id.`,
      );
    }
    const was = previous?.sequence(row.id);
    if (was === row) {
      continue;
    }
    if (!was || !sameRecord(row, was)) {
      rows.push(row);
    }
    for (const chunk of row.arrays.chunks) {
      place(row, chunk);
    }
    if (was?.arrays.chunks === row.arrays.chunks) {
      continue;
    }
    if (was) {
      leave(was);
    }
    for (const chunk of row.arrays.chunks) {
      if (!previous || !sameWords(chunk, chunkIn(previous, chunkId(chunk)))) {
        chunks.push({ key: chunkId(chunk), value: chunk });
      }
    }
  }
  for (const was of previous?.sequences() ?? []) {
    if (!root.sequence(was.id)) {
      removedRows.push(was.id);
      leave(was);
    }
  }
  return {
    sequences: {
      removed: removedRows.sort(ascending),
      records: rows.map(sequenceRecord).sort(byKey),
    },
    chunks: { removed: removedChunks.sort(ascending), records: chunks.sort(byKey) },
  };
};

const initializationOf = (root: ProgramRoot): number[] =>
  root.initialization.map((chunk) => {
    const id = chunkId(chunk);
    if (chunkIn(root, id) !== chunk) {
      throw new PackedProgramError(
        "unpackable",
        `Root ${root.id} initializes with chunk ${id}, which none of its sequences holds.`,
      );
    }
    return id;
  });

const constantNamesOf = (parts: ProgramRootParts): string[] => [
  ...(parts.tables?.constantNames ?? []),
];

const structDefinitionsOf = (parts: ProgramRootParts) =>
  parts.tables?.structDefinitions ?? {};

const sectionsOf = (root: ProgramRoot): PackedSections => {
  const { parts } = root;
  const { table } = parts;
  return {
    strings: from(table.strings, 0, table.extent.strings),
    numbers: from(table.numbers, 0, table.extent.numbers),
    symbols: from(table.symbols, 0, table.extent.symbols),
    countIds: countIdsFrom(table, 0),
    symbolRemaps: remapsOf(parts),
    kinds: changedKinds(parts, undefined),
    labels: changedLabels(parts, undefined),
    runFiles: changedEntries(parts.runFiles, new Map(), sameRunFile),
    ...changedSequences(root, undefined),
    flowOrder: flowOrderOf(parts),
    initialization: initializationOf(root),
    constantNames: constantNamesOf(parts),
    structDefinitions: structDefinitionsOf(parts),
  };
};

interface ValuesToCompare {
  readonly a: unknown;
  readonly b: unknown;
}

interface HolderCompared {
  readonly compared: object;
}

const sameValue = (first: unknown, second: unknown): boolean => {
  const holders = new Set<object>();
  const pending: (ValuesToCompare | HolderCompared)[] = [{ a: first, b: second }];
  for (let next = pending.pop(); next; next = pending.pop()) {
    if ("compared" in next) {
      holders.delete(next.compared);
      continue;
    }
    const { a, b } = next;
    if (Object.is(a, b)) {
      continue;
    }
    if (typeof a !== "object" || typeof b !== "object" || !a || !b) {
      return false;
    }
    if (
      holders.has(a) ||
      !isValueHolder(a) ||
      !isValueHolder(b) ||
      Array.isArray(a) !== Array.isArray(b)
    ) {
      return false;
    }
    if (Array.isArray(a)) {
      const other = b as unknown[];
      if (a.length !== other.length) {
        return false;
      }
      holders.add(a);
      pending.push({ compared: a });
      for (let i = 0; i < a.length; i += 1) {
        pending.push({ a: a[i], b: other[i] });
      }
      continue;
    }
    const keys = Object.keys(a);
    const others = Object.keys(b);
    if (keys.length !== others.length) {
      return false;
    }
    holders.add(a);
    pending.push({ compared: a });
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i]!;
      if (key !== others[i]) {
        return false;
      }
      pending.push({
        a: (a as Record<string, unknown>)[key],
        b: (b as Record<string, unknown>)[key],
      });
    }
  }
  return true;
};

const appended = <T>(list: ListSection<T>): ListSection<T> | undefined =>
  list.items.length > 0 ? list : undefined;

const changedKeys = <T>(section: KeyedSection<T>): KeyedSection<T> | undefined =>
  section.removed.length > 0 || section.records.length > 0 ? section : undefined;

const changed = <T>(value: T, before: T): T | undefined =>
  sameValue(value, before) ? undefined : value;

const changedSections = (
  root: ProgramRoot,
  previous: ProgramRoot,
): Partial<PackedSections> => {
  const { parts } = root;
  const before = previous.parts;
  const { table } = parts;
  const held = before.table.extent;
  const { sequences, chunks } = changedSequences(root, previous);
  const remaps = remapsOf(parts);
  const flowOrder = flowOrderOf(parts);
  const initialization = initializationOf(root);
  return {
    strings: appended(from(table.strings, held.strings, table.extent.strings)),
    numbers: appended(from(table.numbers, held.numbers, table.extent.numbers)),
    symbols: appended(from(table.symbols, held.symbols, table.extent.symbols)),
    countIds: appended(countIdsFrom(table, held.symbols)),
    symbolRemaps: sameRemaps(remaps, remapsOf(before)) ? undefined : remaps,
    kinds: changedKeys(changedKinds(parts, before)),
    labels: changedKeys(changedLabels(parts, before)),
    runFiles: changedKeys(changedEntries(parts.runFiles, before.runFiles, sameRunFile)),
    sequences: changedKeys(sequences),
    chunks: changedKeys(chunks),
    flowOrder: sameIds(flowOrder, flowOrderOf(before)) ? undefined : flowOrder,
    initialization: sameIds(initialization, previous.initialization.map(chunkId))
      ? undefined
      : initialization,
    constantNames: changed(constantNamesOf(parts), constantNamesOf(before)),
    structDefinitions: changed(structDefinitionsOf(parts), structDefinitionsOf(before)),
  };
};
