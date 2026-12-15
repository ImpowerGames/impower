import type {
  ChunkChanges,
  RewrittenChunk,
} from "../compiler/types/ProgramChangeSummary";
import { functionChunksOf, type BuildRecord } from "./ChunkStore";
import { CHOICE_ONCE, Op, flagsOf, opOf } from "./ProgramInstructions";
import type { ChunkPosition, ProgramRoot } from "./ProgramRoot";
import {
  B_BREAK,
  B_RESUME,
  B_SCOPES_FLAGS,
  B_SEQUENCE,
  HEADER_WORDS,
  blockField,
  chunkId,
  codeWords,
  exportCount,
  exportSymbol,
  sameChunks,
  type ProgramChunk,
} from "./ProgramChunk";

const ascending = (a: number, b: number) => a - b;

const definitionKey = (root: ProgramRoot, symbol: number): string => {
  const at = root.place(symbol);
  if (!at) {
    return "";
  }
  const chunk = at.sequence.arrays.chunks[at.entry];
  return `${at.sequence.id}:${chunk ? chunkId(chunk) : -1}:${at.offset}`;
};

const sameBlock = (
  was: ProgramChunk,
  now: ProgramChunk,
  block: number,
): boolean =>
  [B_SEQUENCE, B_RESUME, B_BREAK, B_SCOPES_FLAGS].every(
    (field) => blockField(was, block, field) === blockField(now, block, field),
  );

const sameChoiceCount = (
  was: ProgramChunk,
  now: ProgramChunk,
  entry: number,
): boolean =>
  was[HEADER_WORDS + entry] === now[HEADER_WORDS + entry] &&
  was[HEADER_WORDS + entry + 1] === now[HEADER_WORDS + entry + 1];

const sameReads = (
  was: ProgramChunk,
  now: ProgramChunk,
  offset: number,
): boolean => {
  const w0 = now[HEADER_WORDS + offset]!;
  const arg = now[HEADER_WORDS + offset + 1]!;
  switch (opOf(w0)) {
    case Op.EnterBlock:
      return sameBlock(was, now, arg);
    case Op.Choice:
      return (
        (flagsOf(w0) & CHOICE_ONCE) === 0 ||
        sameChoiceCount(was, now, offset + 2 + arg)
      );
    default:
      return true;
  }
};

const sharedCodeWords = (was: ProgramChunk, now: ProgramChunk): number => {
  const words = Math.min(codeWords(was), codeWords(now));
  for (let offset = 0; offset < words; offset += 2) {
    const at = HEADER_WORDS + offset;
    if (
      was[at] !== now[at] ||
      was[at + 1] !== now[at + 1] ||
      !sameReads(was, now, offset)
    ) {
      return offset;
    }
  }
  return words;
};

const bySequence = (
  root: ProgramRoot,
  ids: readonly number[],
): Map<number, ProgramChunk[]> => {
  const places = new Map<number, ChunkPosition[]>();
  for (const id of ids) {
    const at = root.position(id);
    if (at) {
      const listed = places.get(at.sequence.id);
      if (listed) {
        listed.push(at);
      } else {
        places.set(at.sequence.id, [at]);
      }
    }
  }
  return new Map(
    [...places].map(([sequence, listed]) => [
      sequence,
      listed
        .sort((a, b) => a.entry - b.entry)
        .map((at) => at.sequence.arrays.chunks[at.entry]!),
    ]),
  );
};

const rewrittenChunks = (
  before: ProgramRoot,
  after: ProgramRoot,
  dropped: readonly number[],
  emitted: readonly number[],
): RewrittenChunk[] => {
  if (
    dropped.length === 0 ||
    emitted.length === 0 ||
    before.generation !== after.generation
  ) {
    return [];
  }
  const rewritten: RewrittenChunk[] = [];
  const old = bySequence(before, dropped);
  for (const [sequence, chunks] of bySequence(after, emitted)) {
    const were = old.get(sequence) ?? [];
    for (let i = 0; i < Math.min(were.length, chunks.length); i += 1) {
      const sharedWords = sharedCodeWords(were[i]!, chunks[i]!);
      if (sharedWords > 0) {
        rewritten.push({
          from: chunkId(were[i]!),
          to: chunkId(chunks[i]!),
          sharedWords,
        });
      }
    }
  }
  return rewritten.sort((a, b) => a.to - b.to);
};

export const rootChanges = (
  before: ProgramRoot | undefined,
  after: ProgramRoot,
  build?: BuildRecord,
): ChunkChanges => {
  if (before === after) {
    return {
      dropped: [],
      emitted: [],
      rewritten: [],
      moved: [],
      initializers: false,
    };
  }
  if (
    before &&
    build &&
    build.previous === before &&
    build.root === after &&
    before.generation === after.generation
  ) {
    return buildChanges(build, before, after);
  }
  return wholeRootChanges(before, after);
};

const buildChanges = (
  build: BuildRecord,
  before: ProgramRoot,
  after: ProgramRoot,
): ChunkChanges => {
  const symbols = new Set<number>();
  const exports = (chunk: ProgramChunk) => {
    for (let row = 0; row < exportCount(chunk); row += 1) {
      symbols.add(exportSymbol(chunk, row));
    }
  };
  const dropped: number[] = [];
  for (const chunk of build.dropped) {
    dropped.push(chunkId(chunk));
    exports(chunk);
  }
  const emitted: number[] = [];
  for (const chunk of build.placed) {
    if (before.chunkIndex.get(chunkId(chunk)) < 0) {
      emitted.push(chunkId(chunk));
    }
    exports(chunk);
  }
  for (const id of build.sequences) {
    for (const root of [before, after]) {
      const row = root.sequence(id);
      if (row && row.owner < 0 && row.flow >= 0) {
        symbols.add(row.flow);
      }
    }
  }
  const moved: number[] = [];
  for (const symbol of symbols) {
    if (definitionKey(before, symbol) !== definitionKey(after, symbol)) {
      moved.push(symbol);
    }
  }
  return {
    dropped: dropped.sort(ascending),
    emitted: emitted.sort(ascending),
    rewritten: rewrittenChunks(before, after, dropped, emitted),
    moved: moved.sort(ascending),
    initializers: build.declarationsChanged,
  };
};

const chunksOf = (root: ProgramRoot): Map<number, ProgramChunk> => {
  const out = new Map<number, ProgramChunk>();
  for (const row of root.sequences()) {
    for (const chunk of row.arrays.chunks) {
      out.set(chunkId(chunk), chunk);
    }
  }
  return out;
};

const wholeRootChanges = (
  before: ProgramRoot | undefined,
  after: ProgramRoot,
): ChunkChanges => {
  const old = before ? chunksOf(before) : new Map<number, ProgramChunk>();
  const now = chunksOf(after);
  const dropped: number[] = [];
  const emitted: number[] = [];
  for (const id of old.keys()) {
    if (!now.has(id)) {
      dropped.push(id);
    }
  }
  for (const id of now.keys()) {
    if (!old.has(id)) {
      emitted.push(id);
    }
  }
  let initializers =
    !before ||
    !sameChunks(before.initialization, after.initialization) ||
    !before.tables?.luauEntry !== !after.tables?.luauEntry;
  if (!initializers) {
    const was = functionChunksOf(before!);
    const is = functionChunksOf(after);
    initializers =
      was.size !== is.size || [...is].some((chunk) => !was.has(chunk));
  }
  const moved: number[] = [];
  if (before && before.generation === after.generation) {
    const symbols = Math.max(
      before.table.symbols.length,
      after.table.symbols.length,
    );
    for (let symbol = 0; symbol < symbols; symbol += 1) {
      if (definitionKey(before, symbol) !== definitionKey(after, symbol)) {
        moved.push(symbol);
      }
    }
  } else if (before) {
    initializers = true;
  }
  return {
    dropped: dropped.sort(ascending),
    emitted: emitted.sort(ascending),
    rewritten: before ? rewrittenChunks(before, after, dropped, emitted) : [],
    moved,
    initializers,
  };
};
