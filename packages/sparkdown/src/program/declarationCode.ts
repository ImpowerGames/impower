import {
  HEADER_WORDS,
  codeWords,
  exportCount,
  exportOffset,
  exportSymbol,
  sameChunks,
  type ProgramChunk,
} from "./ProgramChunk";
import { Op, opOf } from "./ProgramInstructions";
import type { ProgramRoot, SequenceRow } from "./ProgramRoot";

export const exportsLabel = (chunk: ProgramChunk, r: number): boolean => {
  const offset = exportOffset(chunk, r);
  return (
    offset < codeWords(chunk) &&
    opOf(chunk[HEADER_WORDS + offset]!) === Op.Visit &&
    chunk[HEADER_WORDS + offset + 1] === exportSymbol(chunk, r)
  );
};

const exportsFunction = (chunk: ProgramChunk): boolean => {
  for (let r = 0; r < exportCount(chunk); r += 1) {
    if (!exportsLabel(chunk, r)) {
      return true;
    }
  }
  return false;
};

const NO_CHUNKS: readonly ProgramChunk[] = [];

const collectFunctionChanges = (
  before: readonly ProgramChunk[],
  after: readonly ProgramChunk[],
  lost: Set<ProgramChunk>,
  gained: Set<ProgramChunk>,
): void => {
  let start = 0;
  let oldEnd = before.length;
  let nextEnd = after.length;
  while (start < oldEnd && start < nextEnd && before[start] === after[start]) {
    start += 1;
  }
  while (oldEnd > start && nextEnd > start && before[oldEnd - 1] === after[nextEnd - 1]) {
    oldEnd -= 1;
    nextEnd -= 1;
  }
  for (let entry = start; entry < oldEnd; entry += 1) {
    if (exportsFunction(before[entry]!)) {
      lost.add(before[entry]!);
    }
  }
  for (let entry = start; entry < nextEnd; entry += 1) {
    if (exportsFunction(after[entry]!)) {
      gained.add(after[entry]!);
    }
  }
};

const sameFunctionCode = (before: ProgramRoot, after: ProgramRoot): boolean => {
  const lost = new Set<ProgramChunk>();
  const gained = new Set<ProgramChunk>();
  const same = (was: SequenceRow | undefined, now: SequenceRow | undefined): boolean => {
    const old = was?.arrays.chunks ?? NO_CHUNKS;
    const next = now?.arrays.chunks ?? NO_CHUNKS;
    const wasInside = was !== undefined && before.inFunction(was);
    const nowInside = now !== undefined && after.inFunction(now);
    if (wasInside || nowInside) {
      return wasInside && nowInside && was.flow === now.flow && (old === next || sameChunks(old, next));
    }
    if (old !== next) {
      collectFunctionChanges(old, next, lost, gained);
    }
    return true;
  };
  for (const row of after.sequences()) {
    if (!same(before.sequence(row.id), row)) {
      return false;
    }
  }
  for (const row of before.sequences()) {
    if (!after.sequence(row.id) && !same(row, undefined)) {
      return false;
    }
  }
  return lost.size === gained.size && [...gained].every((chunk) => lost.has(chunk));
};

export const sameDeclarationCode = (before: ProgramRoot, after: ProgramRoot): boolean =>
  before === after ||
  (before.generation === after.generation &&
    sameChunks(before.initialization, after.initialization) &&
    !before.tables?.luauEntry === !after.tables?.luauEntry &&
    sameFunctionCode(before, after));
