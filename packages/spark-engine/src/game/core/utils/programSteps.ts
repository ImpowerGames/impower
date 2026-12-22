import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import {
  B_RESUME,
  BLOCK_FUNCTION,
  HEADER_WORDS,
  addressOf,
  blockField,
  blockFlags,
  chunkId,
  chunkOfAddress,
  codeWords,
  offsetOfAddress,
} from "@impower/sparkdown/src/program/ProgramChunk";
import { Op, opOf } from "@impower/sparkdown/src/program/ProgramInstructions";
import type {
  ProgramRoot,
  SequenceRow,
} from "@impower/sparkdown/src/program/ProgramRoot";

const INSTRUCTION_WORDS = 2;

const GOES_ELSEWHERE: ReadonlySet<number> = new Set([
  Op.Call,
  Op.Done,
  Op.End,
  Op.EnterBlock,
  Op.Jump,
  Op.JumpIfFalse,
  Op.JumpIfKeep,
  Op.JumpSym,
  Op.JumpVar,
  Op.Leave,
  Op.Return,
  Op.TunnelReturn,
]);

const CALLS_BACK_OR_ENTERS: ReadonlySet<number> = new Set([
  Op.CallValue,
  Op.CallVar,
]);

const instructionFrom = (
  root: ProgramRoot,
  from: SequenceRow,
  entryFrom: number,
  offsetFrom: number,
): ProgramAddress | undefined => {
  let sequence = from;
  let entry = entryFrom;
  let offset = offsetFrom;
  for (;;) {
    const chunks = sequence.arrays.chunks;
    while (entry < chunks.length && offset >= codeWords(chunks[entry]!)) {
      entry += 1;
      offset = 0;
    }
    const chunk = chunks[entry];
    if (chunk) {
      return addressOf(chunkId(chunk), offset);
    }
    const owner = root.ownerOf(sequence);
    const held = owner?.sequence.arrays.chunks[owner.entry];
    if (!owner || !held || blockFlags(held, sequence.block) & BLOCK_FUNCTION) {
      return undefined;
    }
    offset = blockField(held, sequence.block, B_RESUME);
    entry = owner.entry;
    sequence = owner.sequence;
  }
};

export const instructionAt = (
  root: ProgramRoot,
  address: ProgramAddress,
): ProgramAddress | undefined => {
  const at = root.position(chunkOfAddress(address));
  return at && instructionFrom(root, at.sequence, at.entry, offsetOfAddress(address));
};

export const instructionAfterChunk = (
  root: ProgramRoot,
  address: ProgramAddress,
): ProgramAddress | undefined => {
  const at = root.position(chunkOfAddress(address));
  return at && instructionFrom(root, at.sequence, at.entry + 1, 0);
};

const resumedAt = (
  root: ProgramRoot,
  executed: readonly ProgramAddress[],
  start: number,
  next: ProgramAddress | null,
): number => {
  const address = executed[start]!;
  const at = root.position(chunkOfAddress(address));
  const chunk = at?.sequence.arrays.chunks[at.entry];
  const op = chunk && opOf(chunk[HEADER_WORDS + offsetOfAddress(address)]!);
  if (op === undefined || GOES_ELSEWHERE.has(op)) {
    return start + 1;
  }
  const after = instructionAt(root, address + INSTRUCTION_WORDS);
  if (after === undefined || executed[start + 1] === after) {
    return start + 1;
  }
  if (CALLS_BACK_OR_ENTERS.has(op)) {
    return next === after && executed.indexOf(after, start + 1) < 0
      ? executed.length
      : start + 1;
  }
  const resumed = executed.indexOf(after, start + 1);
  return resumed < 0 ? executed.length : resumed;
};

export const stepStarts = (
  root: ProgramRoot,
  executed: readonly ProgramAddress[],
  next: ProgramAddress | null,
): number[] => {
  const starts: number[] = [];
  let start = 0;
  while (start < executed.length) {
    starts.push(start);
    const follows =
      start + 1 >= executed.length ||
      executed[start + 1] === executed[start]! + INSTRUCTION_WORDS;
    start = follows ? start + 1 : resumedAt(root, executed, start, next);
  }
  return starts;
};
