import {
  HEADER_WORDS,
  addressOf,
  chunkId,
  codeWords,
  type ProgramChunk,
} from "./ProgramChunk";
import { isGlobalDeclaration } from "./declaresGlobal";
import { CHOICE_ONCE, Op, SET_VARARGS, flagsOf, opOf } from "./ProgramInstructions";
import type { ProgramRoot, SequenceRow } from "./ProgramRoot";
import { SymbolKind, UNDEFINED_KIND, countIdOf } from "./ProgramSymbols";
import { placeKey } from "./startingValueLiterals";

export const globalsDeclaredBy = (root: ProgramRoot, chunk: ProgramChunk): string[] => {
  const names: string[] = [];
  for (let at = 0; at < codeWords(chunk); at += 2) {
    if (isGlobalDeclaration(chunk[HEADER_WORDS + at]!)) {
      names.push(root.table.strings[chunk[HEADER_WORDS + at + 1]!]!);
    }
  }
  return names;
};

export const globalsReadBy = (root: ProgramRoot, chunk: ProgramChunk): string[] => {
  const names: string[] = [];
  for (let at = 0; at < codeWords(chunk); at += 2) {
    if (opOf(chunk[HEADER_WORDS + at]!) === Op.GetVar) {
      names.push(root.table.strings[chunk[HEADER_WORDS + at + 1]!]!);
    }
  }
  return names;
};

export const entryParameters = (
  root: ProgramRoot,
  flow: SequenceRow,
): { name: string; vararg: boolean }[] => {
  const entry = flow.arrays.chunks[0];
  const out: { name: string; vararg: boolean }[] = [];
  if (!entry || flow.arrays.lineStarts[0] !== -1) {
    return out;
  }
  for (let at = 0; at < codeWords(entry); at += 2) {
    const w0 = entry[HEADER_WORDS + at]!;
    if (opOf(w0) !== Op.SetVar) {
      break;
    }
    out.unshift({
      name: root.table.strings[entry[HEADER_WORDS + at + 1]!]!,
      vararg: (flagsOf(w0) & SET_VARARGS) !== 0,
    });
  }
  return out;
};

export const parametersOf = (root: ProgramRoot, from: string): string[] => {
  const flow = root.flowNamed(from);
  return (flow ? entryParameters(root, flow) : [])
    .filter((param) => !param.vararg)
    .map((param) => param.name);
};

export const isCountedFlow = (root: ProgramRoot, name: string): boolean => {
  const symbol = root.table.symbolIds.get(name);
  return (
    symbol !== undefined &&
    root.kindOf(symbol) !== UNDEFINED_KIND &&
    countIdOf(root.table, symbol) >= 0
  );
};

export interface CountedPlace {
  readonly key: string;
  readonly countId: number;
  readonly kind: "option" | "alternator";
  readonly uri: string;
  readonly line: number;
  readonly column: number;
}

const placesKept = new WeakMap<ProgramRoot, readonly CountedPlace[]>();

const scannedPlaces = (root: ProgramRoot): Omit<CountedPlace, "key">[] => {
  const places: Omit<CountedPlace, "key">[] = [];
  const seen = new Set<number>();
  for (const sequence of root.sequences()) {
    for (const chunk of sequence.arrays.chunks) {
      const words = codeWords(chunk);
      for (let at = 0; at < words; at += 2) {
        const w0 = chunk[HEADER_WORDS + at]!;
        const arg = chunk[HEADER_WORDS + at + 1]!;
        let symbol = -1;
        let kind: "option" | "alternator" | undefined;
        if (opOf(w0) === Op.Choice && flagsOf(w0) & CHOICE_ONCE) {
          const entry = at + 2 + arg;
          const visit = chunk[HEADER_WORDS + entry];
          if (visit !== undefined && opOf(visit) === Op.Visit) {
            symbol = chunk[HEADER_WORDS + entry + 1]!;
            kind = "option";
          }
        } else if (opOf(w0) === Op.Visit && root.kindOf(arg) === SymbolKind.Alternator) {
          symbol = arg;
          kind = "alternator";
        }
        if (!kind) {
          continue;
        }
        const countId = countIdOf(root.table, symbol);
        if (countId < 0 || seen.has(countId)) {
          continue;
        }
        const location = root.locationOf(addressOf(chunkId(chunk), at));
        if (!location) {
          continue;
        }
        seen.add(countId);
        places.push({
          countId,
          kind,
          uri: location.uri,
          line: location.startLine,
          column: location.startColumn,
        });
      }
    }
  }
  return places;
};

export const countedPlaces = (root: ProgramRoot): readonly CountedPlace[] => {
  const kept = placesKept.get(root);
  if (kept) {
    return kept;
  }
  const sorted = scannedPlaces(root).sort(
    (a, b) =>
      (a.uri < b.uri ? -1 : a.uri > b.uri ? 1 : 0) || a.line - b.line || a.column - b.column,
  );
  const places: CountedPlace[] = [];
  let index = 0;
  sorted.forEach((place, i) => {
    const previous = sorted[i - 1];
    index = previous && previous.uri === place.uri && previous.line === place.line ? index + 1 : 0;
    places.push({ ...place, key: placeKey(place.uri, place.line, index) });
  });
  placesKept.set(root, places);
  return places;
};
