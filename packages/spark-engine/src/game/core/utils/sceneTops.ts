import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import {
  HEADER_WORDS,
  addressOf,
  chunkId,
  codeWords,
  type ProgramChunk,
} from "@impower/sparkdown/src/program/ProgramChunk";
import {
  CALL_TUNNEL,
  ConstValue,
  Op,
  auxOf,
  flagsOf,
  opOf,
} from "@impower/sparkdown/src/program/ProgramInstructions";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import { SymbolKind } from "@impower/sparkdown/src/program/ProgramSymbols";
import { entryParameters } from "@impower/sparkdown/src/program/rootStartingValues";
import { instructionAt } from "./instructionPlaces";

export interface SceneTop {
  readonly scene: string;
  readonly address: ProgramAddress;
  readonly lastBinding: ProgramAddress | null;
}

export interface SceneTops {
  readonly byAddress: ReadonlyMap<ProgramAddress, SceneTop>;
  readonly byScene: ReadonlyMap<string, SceneTop>;
  readonly jumps: ReadonlySet<ProgramAddress>;
}

const leadsToTop = (root: ProgramRoot, chunk: ProgramChunk, offset: number): boolean => {
  const word = chunk[HEADER_WORDS + offset]!;
  const argument = chunk[HEADER_WORDS + offset + 1]!;
  const isScene = (symbol: number) => root.kindOf(symbol) === SymbolKind.Scene;
  switch (opOf(word)) {
    case Op.JumpSym:
      return isScene(argument);
    case Op.JumpVar:
      return true;
    case Op.Call:
      return (flagsOf(word) & CALL_TUNNEL) !== 0 && isScene(argument);
    case Op.CallVar:
      return (flagsOf(word) & CALL_TUNNEL) !== 0;
    case Op.TunnelReturn: {
      if (offset < 2) {
        return true;
      }
      const onward = chunk[HEADER_WORDS + offset - 2]!;
      return opOf(onward) === Op.Sym
        ? isScene(chunk[HEADER_WORDS + offset - 1]!)
        : !(opOf(onward) === Op.Const && auxOf(onward) === ConstValue.Void);
    }
    default:
      return false;
  }
};

export const sceneTops = (root: ProgramRoot): SceneTops => {
  const byAddress = new Map<ProgramAddress, SceneTop>();
  const byScene = new Map<string, SceneTop>();
  root.table.symbols.forEach((scene, symbol) => {
    const place = root.kindOf(symbol) === SymbolKind.Scene ? root.place(symbol) : undefined;
    const chunk = place?.sequence.arrays.chunks[place.entry];
    const address = place && chunk && instructionAt(root, addressOf(chunkId(chunk), place.offset));
    if (!place || address === undefined) {
      return;
    }
    const parameters = entryParameters(root, place.sequence).length;
    const top = {
      scene,
      address,
      lastBinding: parameters > 0 ? address + 2 * (parameters - 1) : null,
    };
    byAddress.set(address, top);
    byScene.set(scene, top);
  });
  const jumps = new Set<ProgramAddress>();
  for (const sequence of root.sequences()) {
    for (const chunk of sequence.arrays.chunks) {
      for (let offset = 0; offset < codeWords(chunk); offset += 2) {
        if (leadsToTop(root, chunk, offset)) {
          jumps.add(addressOf(chunkId(chunk), offset));
        }
      }
    }
  }
  return { byAddress, byScene, jumps };
};
