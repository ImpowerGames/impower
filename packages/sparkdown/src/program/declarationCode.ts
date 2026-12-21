import {
  BLOCK_FUNCTION,
  HEADER_WORDS,
  blockCount,
  blockFlags,
  codeWords,
  exportCount,
  exportOffset,
  exportSymbol,
  sameChunks,
  type ProgramChunk,
} from "./ProgramChunk";
import { Op, opOf } from "./ProgramInstructions";
import type { ProgramRoot, SequenceRow } from "./ProgramRoot";
import { SymbolKind } from "./ProgramSymbols";

export const exportsLabel = (chunk: ProgramChunk, r: number): boolean => {
  const offset = exportOffset(chunk, r);
  return (
    offset < codeWords(chunk) &&
    opOf(chunk[HEADER_WORDS + offset]!) === Op.Visit &&
    chunk[HEADER_WORDS + offset + 1] === exportSymbol(chunk, r)
  );
};

export const exportsFunction = (chunk: ProgramChunk): boolean => {
  for (let r = 0; r < exportCount(chunk); r += 1) {
    if (!exportsLabel(chunk, r)) {
      return true;
    }
  }
  return false;
};

export const functionChunksOf = (root: ProgramRoot): Set<ProgramChunk> => {
  const holding = new Set<ProgramChunk>();
  const inFunctions = (row: SequenceRow | undefined, inFunction: boolean) => {
    for (const chunk of row?.arrays.chunks ?? []) {
      if (inFunction || exportsFunction(chunk)) {
        holding.add(chunk);
      }
      for (let k = 0; k < blockCount(chunk); k += 1) {
        inFunctions(
          root.body(chunk, k),
          inFunction || !!(blockFlags(chunk, k) & BLOCK_FUNCTION),
        );
      }
    }
  };
  for (const row of root.sequences()) {
    if (row.owner < 0) {
      inFunctions(row, row.flow >= 0 && row.kind === SymbolKind.Function);
    }
  }
  return holding;
};

const NO_CHUNKS: readonly ProgramChunk[] = [];

const sameFunctionChunks = (before: ProgramRoot, after: ProgramRoot): boolean => {
  const lost = new Set<ProgramChunk>();
  const gained = new Set<ProgramChunk>();
  const compare = (was: SequenceRow | undefined, now: SequenceRow | undefined) => {
    const old = was?.arrays.chunks ?? NO_CHUNKS;
    const next = now?.arrays.chunks ?? NO_CHUNKS;
    const wasInside = was !== undefined && before.inFunction(was);
    const nowInside = now !== undefined && after.inFunction(now);
    let start = 0;
    let oldEnd = old.length;
    let nextEnd = next.length;
    if (wasInside === nowInside) {
      if (old === next) {
        return;
      }
      while (start < oldEnd && start < nextEnd && old[start] === next[start]) {
        start += 1;
      }
      while (oldEnd > start && nextEnd > start && old[oldEnd - 1] === next[nextEnd - 1]) {
        oldEnd -= 1;
        nextEnd -= 1;
      }
    }
    for (let entry = start; entry < oldEnd; entry += 1) {
      if (wasInside || exportsFunction(old[entry]!)) {
        lost.add(old[entry]!);
      }
    }
    for (let entry = start; entry < nextEnd; entry += 1) {
      if (nowInside || exportsFunction(next[entry]!)) {
        gained.add(next[entry]!);
      }
    }
  };
  for (const row of after.sequences()) {
    compare(before.sequence(row.id), row);
  }
  for (const row of before.sequences()) {
    if (!after.sequence(row.id)) {
      compare(row, undefined);
    }
  }
  return lost.size === gained.size && [...gained].every((chunk) => lost.has(chunk));
};

export const sameDeclarationCode = (before: ProgramRoot, after: ProgramRoot): boolean =>
  before === after ||
  (before.generation === after.generation &&
    sameChunks(before.initialization, after.initialization) &&
    !before.tables?.luauEntry === !after.tables?.luauEntry &&
    sameFunctionChunks(before, after));
