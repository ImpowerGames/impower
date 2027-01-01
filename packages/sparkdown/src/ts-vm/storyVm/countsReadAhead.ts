import { countsAheadOf, type StoryPlaces } from "../../program/CountsAhead";
import { chunkId } from "../../program/ProgramChunk";
import type { ProgramRoot } from "../../program/ProgramRoot";
import type { ProgramSnapshot } from "../ProgramSnapshots";
import type { PositionalCopy, PositionCopy, ThreadCopy } from "../ProgramStoryState";

const placesOf = ({ position, threads, choices }: PositionalCopy): StoryPlaces => {
  const positions: (PositionCopy | null)[] = [position];
  const stacks: ThreadCopy[] = [...threads];
  for (const choice of choices) {
    positions.push(choice.target);
    stacks.push(choice.thread);
  }
  for (const { resume, elements } of stacks) {
    positions.push(resume?.position ?? null);
    for (const { frame } of elements) {
      positions.push(frame?.returnTo ?? null);
    }
  }
  return {
    places: positions.filter((at) => at !== null),
    nested: threads.length > 1 || stacks.some(({ elements }) => elements.length > 1),
  };
};

const symbolsByCount = new WeakMap<ProgramRoot, readonly number[]>();

const symbolsByCountIn = (root: ProgramRoot): readonly number[] => {
  let symbols = symbolsByCount.get(root);
  if (!symbols) {
    const found: number[] = [];
    root.table.countIds.forEach((id, symbol) => {
      if (id >= 0) found[id] = symbol;
    });
    symbols = found;
    symbolsByCount.set(root, symbols);
  }
  return symbols;
};

const holdsPlace = (root: ProgramRoot, { chunk, sequence, entry }: PositionCopy): boolean => {
  const at = root.sequence(sequence)?.arrays.chunks[entry];
  return (at ? chunkId(at) : -1) === chunk;
};

export const countsReadAhead = (
  root: ProgramRoot,
  snapshot: ProgramSnapshot,
  within: string | undefined,
): ((countId: number) => boolean) | undefined => {
  if (snapshot.generation !== root.generation) {
    return undefined;
  }
  const { places, nested } = placesOf(snapshot.positional);
  if (!places.every((place) => holdsPlace(root, place as PositionCopy))) {
    return undefined;
  }
  const reads = countsAheadOf(root).readsFrom({ places, nested }, within);
  const symbols = symbolsByCountIn(root);
  return (countId) => {
    const symbol = symbols[countId];
    return symbol === undefined || reads(symbol);
  };
};
