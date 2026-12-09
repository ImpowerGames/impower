import type { ProgramAddress } from "../../src/compiler/types/ProgramAddress";
import { addressOf, chunkId, codeWords } from "../../src/program/ProgramChunk";
import type { ProgramRoot } from "../../src/program/ProgramRoot";

export const addressesOf = (root: ProgramRoot): ProgramAddress[] => {
  const addresses: ProgramAddress[] = [];
  for (const sequence of root.sequences()) {
    for (const chunk of sequence.arrays.chunks) {
      const id = chunkId(chunk);
      const words = Math.max(codeWords(chunk), 1);
      for (let offset = 0; offset < words; offset += 2) {
        addresses.push(addressOf(id, offset));
      }
    }
  }
  return addresses;
};
