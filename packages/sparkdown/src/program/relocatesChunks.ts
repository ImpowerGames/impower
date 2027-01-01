import { B_SEQUENCE, blockCount, blockField, chunkId, type ProgramChunk } from "./ProgramChunk";
import type { ChunkPosition, ProgramRoot } from "./ProgramRoot";

const heldBefore = (before: ProgramRoot, chunk: ProgramChunk): ChunkPosition[] => {
  const at = before.position(chunkId(chunk));
  if (at) {
    return [at];
  }
  const held: ChunkPosition[] = [];
  for (let block = 0; block < blockCount(chunk); block += 1) {
    const body = before.sequence(blockField(chunk, block, B_SEQUENCE));
    const owner = body && before.ownerOf(body);
    if (owner) {
      held.push(owner);
    }
  }
  return held;
};

export const relocatesChunks = (before: ProgramRoot, after: ProgramRoot): boolean => {
  for (const { id, arrays, kind, flow } of after.sequences()) {
    const was = before.sequence(id);
    if (was && (was.kind !== kind || was.flow !== flow)) {
      return true;
    }
    if (was?.arrays === arrays) {
      continue;
    }
    let last = -1;
    for (const chunk of arrays.chunks) {
      for (const { sequence, entry } of heldBefore(before, chunk)) {
        if (sequence.id !== id || entry < last) {
          return true;
        }
        last = entry;
      }
    }
  }
  return false;
};
