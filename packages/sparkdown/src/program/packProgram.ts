import { MAX_COUNT, MAX_ID } from "./byteLayout";
import { chunkPartsOf, hasChunkParts, type ChunkParts } from "./chunkParts";
import { PackedProgramError } from "./PackedProgramError";
import { chunkId, type ProgramChunk } from "./ProgramChunk";
import {
  chunkIn,
  type ProgramRoot,
  type ProgramRootParts,
  type SequenceRow,
} from "./ProgramRoot";
import { UNDEFINED_KIND } from "./ProgramSymbols";
import type { ProgramTableSnapshot } from "./ProgramTable";
import {
  NO_BASE,
  holdsLabel,
  type EncodedSections,
  type KeyedRecord,
  type KeyedSection,
  type KeyedSectionName,
  type ListSection,
  type PackedHeader,
  type PackedRecord,
  type PackedSections,
  type PackedString,
  type SequenceRecord,
} from "./packedProgram";
import {
  encodeFile,
  encodePacked,
  encodeRecord,
  encodeSection,
  structDefinitionParts,
} from "./packedProgramCodec";

export const packProgram = (root: ProgramRoot): Uint8Array =>
  encodePacked({ header: headerOf(root, NO_BASE), sections: sectionsOf(root) });

export const packProgramUpdate = (
  root: ProgramRoot,
  previous: ProgramRoot,
): Uint8Array =>
  continues(root.table, previous.table)
    ? encodeFile(headerOf(root, baseOf(previous)), changedSections(root, previous))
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
  table.tags === before.tags &&
  table.directives === before.directives &&
  table.extent.strings >= before.extent.strings &&
  table.extent.numbers >= before.extent.numbers &&
  table.extent.symbols >= before.extent.symbols &&
  table.extent.tags >= before.extent.tags &&
  table.extent.directives >= before.extent.directives;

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

const byKey = (a: KeyedRecord<unknown>, b: KeyedRecord<unknown>) => a.key - b.key;

const ascending = (a: number, b: number) => a - b;

const from = <T>(items: readonly T[], base: number, end: number): ListSection<T> => ({
  base,
  items: items.slice(base, end),
});

const stringsFrom = (
  table: ProgramTableSnapshot,
  base: number,
): ListSection<PackedString> => ({
  base,
  items: Array.from(
    { length: table.extent.strings - base },
    (_, i) => table.byteStrings.get(base + i) ?? table.strings[base + i]!,
  ),
});

const countIdsFrom = (table: ProgramTableSnapshot, base: number): ListSection<number> => ({
  base,
  items: Array.from(
    { length: table.extent.symbols - base },
    (_, i) => table.countIds[base + i] ?? NO_COUNT_ID,
  ),
});

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) {
    return false;
  }
  for (let at = 0; at < a.length; at += 1) {
    if (a[at] !== b[at]) {
      return false;
    }
  }
  return true;
};

const sameRecord = <K extends KeyedSectionName>(
  name: K,
  value: PackedRecord<K>,
  before: PackedRecord<K> | undefined,
): boolean =>
  before !== undefined &&
  (Object.is(value, before) ||
    sameBytes(encodeRecord(name, value), encodeRecord(name, before)));

interface Records<T> {
  keys(): Iterable<number>;
  get(key: number): T | undefined;
}

const NO_RECORDS: Records<never> = { keys: () => [], get: () => undefined };

const changedRecords = <K extends KeyedSectionName>(
  name: K,
  held: Records<PackedRecord<K>>,
  before: Records<PackedRecord<K>>,
): KeyedSection<PackedRecord<K>> => {
  const removed: number[] = [];
  const records: KeyedRecord<PackedRecord<K>>[] = [];
  for (const key of held.keys()) {
    const value = held.get(key);
    if (value !== undefined && !sameRecord(name, value, before.get(key))) {
      records.push({ key, value });
    }
  }
  for (const key of before.keys()) {
    if (before.get(key) !== undefined && held.get(key) === undefined) {
      removed.push(key);
    }
  }
  return { removed: removed.sort(ascending), records: records.sort(byKey) };
};

const kindsOf = (parts: ProgramRootParts): Records<number> => ({
  keys: () => parts.definitions.kind.keys(),
  get: (symbol) => {
    const kind = parts.flows.has(symbol)
      ? UNDEFINED_KIND
      : (parts.definitions.kind[symbol] ?? UNDEFINED_KIND);
    return kind === UNDEFINED_KIND ? undefined : kind;
  },
});

const labelsOf = (parts: ProgramRootParts): Records<string> => ({
  keys: () => parts.labels.keys(),
  get: (symbol) => {
    const label = parts.labels.get(symbol);
    return label !== undefined && holdsLabel(label, parts.table.symbols[symbol])
      ? label
      : undefined;
  },
});

const recordOf = (row: SequenceRow): SequenceRecord => ({
  flow: row.flow,
  kind: row.kind,
  owner: row.owner,
  block: row.block,
  firstLine: row.firstLine,
  span: row.span,
  uri: row.uri,
  chunks: row.arrays.chunks.map(chunkId),
  lineStarts: row.arrays.lineStarts,
});

const changedSequences = (
  root: ProgramRoot,
  previous: ProgramRoot | undefined,
): Pick<PackedSections, "sequences" | "chunks" | "chunkParts"> => {
  const rows: KeyedRecord<SequenceRecord>[] = [];
  const removedRows: number[] = [];
  const chunks: KeyedRecord<ProgramChunk>[] = [];
  const removedChunks: number[] = [];
  const parts: KeyedRecord<ChunkParts>[] = [];
  const removedParts: number[] = [];
  const leave = (was: SequenceRow) => {
    for (const chunk of was.arrays.chunks) {
      if (!chunkIn(root, chunkId(chunk))) {
        removedChunks.push(chunkId(chunk));
        if (partsOf(chunk)) {
          removedParts.push(chunkId(chunk));
        }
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
    const record = recordOf(row);
    if (!sameRecord("sequences", record, was && recordOf(was))) {
      rows.push({ key, value: record });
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
      const id = chunkId(chunk);
      const before = previous && chunkIn(previous, id);
      const held = partsOf(chunk);
      const heldBefore = before && partsOf(before);
      const sameParts =
        before === chunk ||
        (held === undefined
          ? heldBefore === undefined
          : sameRecord("chunkParts", held, heldBefore));
      if (!sameParts || !sameRecord("chunks", chunk, before)) {
        chunks.push({ key: id, value: chunk });
      }
      if (held && !sameParts) {
        parts.push({ key: id, value: held });
      } else if (!held && heldBefore) {
        removedParts.push(id);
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
    sequences: { removed: removedRows.sort(ascending), records: rows.sort(byKey) },
    chunks: { removed: removedChunks.sort(ascending), records: chunks.sort(byKey) },
    chunkParts: { removed: removedParts.sort(ascending), records: parts.sort(byKey) },
  };
};

const partsOf = (chunk: ProgramChunk): ChunkParts | undefined => {
  const parts = chunkPartsOf(chunk);
  return parts && hasChunkParts(parts) ? parts : undefined;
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

type ValueSectionName =
  | "symbolRemaps"
  | "flowOrder"
  | "initialization"
  | "constantNames"
  | "structDefinitions";

type StructDefinitions = PackedSections["structDefinitions"];

const sameDefinitions = (held: StructDefinitions, before: StructDefinitions): boolean => {
  const parts = structDefinitionParts(held);
  const partsBefore = structDefinitionParts(before);
  return (
    sameBytes(parts.names, partsBefore.names) &&
    parts.definitions.every((definition, at) => {
      const was = partsBefore.definitions[at]!;
      return (
        Object.is(definition.value, was.value) ||
        sameBytes(definition.encoded(), was.encoded())
      );
    })
  );
};

type ValueSections = Pick<PackedSections, ValueSectionName>;

const valuesOf = (root: ProgramRoot): ValueSections => {
  const { parts } = root;
  return {
    symbolRemaps: Array.from(
      { length: generationOf(parts) },
      (_, generation) => parts.symbolRemaps[generation] ?? NO_REMAP,
    ),
    flowOrder: [...parts.flows.values()],
    initialization: initializationOf(root),
    constantNames: [...(parts.tables?.constantNames ?? [])],
    structDefinitions: parts.tables?.structDefinitions ?? {},
  };
};

const sectionsOf = (root: ProgramRoot): PackedSections => {
  const { parts } = root;
  const { table } = parts;
  return {
    strings: stringsFrom(table, 0),
    numbers: from(table.numbers, 0, table.extent.numbers),
    symbols: from(table.symbols, 0, table.extent.symbols),
    countIds: countIdsFrom(table, 0),
    tags: from(table.tags, 0, table.extent.tags),
    directives: from(table.directives, 0, table.extent.directives),
    kinds: changedRecords("kinds", kindsOf(parts), NO_RECORDS),
    labels: changedRecords("labels", labelsOf(parts), NO_RECORDS),
    runFiles: changedRecords("runFiles", parts.runFiles, NO_RECORDS),
    ...changedSequences(root, undefined),
    ...valuesOf(root),
  };
};

const appended = <K extends "strings" | "numbers" | "symbols" | "countIds" | "tags" | "directives">(
  name: K,
  list: PackedSections[K],
): Uint8Array | undefined =>
  list.items.length > 0 ? encodeSection(name, list) : undefined;

const changedKeys = <K extends KeyedSectionName>(
  name: K,
  section: PackedSections[K],
): Uint8Array | undefined =>
  section.removed.length > 0 || section.records.length > 0
    ? encodeSection(name, section)
    : undefined;

const changedValue = <K extends ValueSectionName>(
  name: K,
  held: Pick<PackedSections, K>,
  before: Pick<PackedSections, K>,
): Uint8Array | undefined => {
  const bytes = encodeSection(name, held[name]);
  return sameBytes(bytes, encodeSection(name, before[name])) ? undefined : bytes;
};

const changedSections = (root: ProgramRoot, previous: ProgramRoot): EncodedSections => {
  const { parts } = root;
  const before = previous.parts;
  const { table } = parts;
  const extent = before.table.extent;
  const { sequences, chunks, chunkParts } = changedSequences(root, previous);
  const held = valuesOf(root);
  const heldBefore = valuesOf(previous);
  return {
    strings: appended("strings", stringsFrom(table, extent.strings)),
    numbers: appended("numbers", from(table.numbers, extent.numbers, table.extent.numbers)),
    symbols: appended("symbols", from(table.symbols, extent.symbols, table.extent.symbols)),
    countIds: appended("countIds", countIdsFrom(table, extent.symbols)),
    symbolRemaps: changedValue("symbolRemaps", held, heldBefore),
    kinds: changedKeys("kinds", changedRecords("kinds", kindsOf(parts), kindsOf(before))),
    labels: changedKeys("labels", changedRecords("labels", labelsOf(parts), labelsOf(before))),
    runFiles: changedKeys("runFiles", changedRecords("runFiles", parts.runFiles, before.runFiles)),
    sequences: changedKeys("sequences", sequences),
    chunks: changedKeys("chunks", chunks),
    flowOrder: changedValue("flowOrder", held, heldBefore),
    initialization: changedValue("initialization", held, heldBefore),
    constantNames: changedValue("constantNames", held, heldBefore),
    structDefinitions: sameDefinitions(held.structDefinitions, heldBefore.structDefinitions)
      ? undefined
      : encodeSection("structDefinitions", held.structDefinitions),
    chunkParts: changedKeys("chunkParts", chunkParts),
    tags: appended("tags", from(table.tags, extent.tags, table.extent.tags)),
    directives: appended("directives", from(table.directives, extent.directives, table.extent.directives)),
  };
};
