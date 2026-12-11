import type { ProgramAddress } from "../../src/compiler/types/ProgramAddress";
import { addressOf, chunkId, codeWords } from "../../src/program/ProgramChunk";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { countIdOf, SymbolKind } from "../../src/program/ProgramSymbols";
import { countedPlaces } from "../../src/program/rootStartingValues";
import { visitsKey } from "../../src/program/startingValueLiterals";
import type { Position } from "./caseFormat";

export const addressesOf = (root: ProgramRoot): ProgramAddress[] => {
  const addresses: ProgramAddress[] = [];
  for (const sequence of root.sequences()) {
    for (const chunk of sequence.arrays.chunks) {
      const id = chunkId(chunk);
      const words = codeWords(chunk);
      for (let offset = 0; offset < words; offset += 2) {
        addresses.push(addressOf(id, offset));
      }
      addresses.push(addressOf(id, words));
    }
  }
  return addresses;
};

export const firstAddresses = (
  addresses: readonly ProgramAddress[],
  positionOf: (address: ProgramAddress) => Position,
): Map<Position, ProgramAddress> => {
  const first = new Map<Position, ProgramAddress>();
  for (const address of [...addresses].sort((a, b) => a - b)) {
    const position = positionOf(address);
    if (!first.has(position)) {
      first.set(position, address);
    }
  }
  return first;
};

const COUNTED_FLOWS = new Set<number>([SymbolKind.Scene, SymbolKind.Branch, SymbolKind.Label]);

export const visitKeysOf = (root: ProgramRoot): Map<number, string> => {
  const keys = new Map<number, string>();
  for (const [name, symbol] of root.table.symbolIds) {
    const count = countIdOf(root.table, symbol);
    if (count >= 0 && COUNTED_FLOWS.has(root.kindOf(symbol))) {
      keys.set(count, visitsKey(name));
    }
  }
  for (const place of countedPlaces(root)) {
    keys.set(place.countId, place.key);
  }
  return keys;
};
