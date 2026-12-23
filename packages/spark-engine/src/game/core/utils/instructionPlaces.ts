import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import {
  B_RESUME,
  BLOCK_FUNCTION,
  addressOf,
  blockField,
  blockFlags,
  chunkId,
  chunkOfAddress,
  codeWords,
  offsetOfAddress,
} from "@impower/sparkdown/src/program/ProgramChunk";
import type {
  ProgramRoot,
  SequenceRow,
} from "@impower/sparkdown/src/program/ProgramRoot";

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
