import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import {
  HEADER_WORDS,
  addressOf,
  chunkId,
  codeWords,
  type ProgramChunk,
} from "@impower/sparkdown/src/program/ProgramChunk";
import {
  CHOICE_INVISIBLE_DEFAULT,
  Op,
  flagsOf,
  opOf,
} from "@impower/sparkdown/src/program/ProgramInstructions";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import { instructionAt } from "./instructionPlaces";

const defaultChoiceEntries = (chunk: ProgramChunk): ProgramAddress[] => {
  const entries: ProgramAddress[] = [];
  const words = codeWords(chunk);
  for (let offset = 0; offset < words; offset += 2) {
    const word = chunk[HEADER_WORDS + offset]!;
    if (opOf(word) === Op.Choice && flagsOf(word) & CHOICE_INVISIBLE_DEFAULT) {
      const jump = chunk[HEADER_WORDS + offset + 1]!;
      entries.push(addressOf(chunkId(chunk), offset + 2 + jump));
    }
  }
  return entries;
};

export const sceneArrivals = (
  root: ProgramRoot,
): Map<string, Set<ProgramAddress>> => {
  const arrivals = new Map<string, Set<ProgramAddress>>();
  const arriveAt = (entered: ProgramAddress): void => {
    const address = instructionAt(root, entered);
    const scene = address === undefined ? undefined : root.sceneAt(address);
    if (address === undefined || scene === undefined) {
      return;
    }
    const known = arrivals.get(scene);
    if (known) {
      known.add(address);
    } else {
      arrivals.set(scene, new Set([address]));
    }
  };
  const symbols = root.table.symbols.length;
  for (let symbol = 0; symbol < symbols; symbol += 1) {
    const place = root.place(symbol);
    const chunk = place?.sequence.arrays.chunks[place.entry];
    if (place && chunk) {
      arriveAt(addressOf(chunkId(chunk), place.offset));
    }
  }
  for (const sequence of root.sequences()) {
    for (const chunk of sequence.arrays.chunks) {
      defaultChoiceEntries(chunk).forEach(arriveAt);
    }
  }
  return arrivals;
};
