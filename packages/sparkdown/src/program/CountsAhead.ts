import {
  BLOCK_LOOP,
  B_BREAK,
  B_RESUME,
  blockCount,
  blockField,
  blockFlags,
  chunkOfAddress,
  offsetOfAddress,
  type ProgramChunk,
} from "./ProgramChunk";
import type { ProgramRoot, SequenceRow } from "./ProgramRoot";
import { countReadsOf, earliestReachedFrom } from "./countReadsOf";

export interface StoryPlace {
  readonly sequence: number;
  readonly entry: number;
  readonly offset: number;
}

export interface StoryPlaces {
  readonly places: readonly StoryPlace[];
  readonly nested: boolean;
}

export type ReadsCount = (symbol: number) => boolean;

interface PlacedRead {
  readonly sequence: SequenceRow;
  readonly entry: number;
  readonly offset: number;
}

interface PlacedJump {
  readonly entry: number;
  readonly offset: number;
  readonly symbol: number | null;
  readonly returns: boolean;
}

interface Reached {
  readonly from: Map<number, { entry: number; offset: number }>;
}

export interface PlacesAhead {
  includes(address: number): boolean;
  includesNested(address: number): boolean;
}

const isAtOrAfter = (
  at: { entry: number; offset: number },
  from: { entry: number; offset: number } | undefined,
): boolean =>
  from !== undefined &&
  (at.entry > from.entry ||
    (at.entry === from.entry && at.offset >= from.offset));

const readsEvery: ReadsCount = () => true;

export class CountsAhead {
  protected readonly _reads = new Map<number, PlacedRead[]>();

  protected readonly _jumps = new Map<number, readonly PlacedJump[]>();

  protected readonly _functions: SequenceRow[] = [];

  protected readonly _known = new Map<string, ReadsCount>();

  constructor(protected readonly _root: ProgramRoot) {
    for (const sequence of _root.sequences()) {
      if (_root.inFunction(sequence)) {
        this._functions.push(sequence);
      }
      sequence.arrays.chunks.forEach((chunk, entry) => {
        for (const { offset, symbol } of countReadsOf(chunk).reads) {
          const placed = { sequence, entry, offset };
          const reads = this._reads.get(symbol);
          if (reads) {
            reads.push(placed);
          } else {
            this._reads.set(symbol, [placed]);
          }
        }
      });
    }
  }

  readsFrom({ places, nested }: StoryPlaces, within?: string): ReadsCount {
    const key = `${within ?? ""}|${nested}|${places
      .map(({ sequence, entry, offset }) => `${sequence}:${entry}:${offset}`)
      .join(",")}`;
    let reads = this._known.get(key);
    if (!reads) {
      reads = this.findReadsFrom({ places, nested }, within);
      this._known.set(key, reads);
    }
    return reads;
  }

  placesFrom(story: StoryPlaces, within?: string): PlacesAhead | null {
    const reached = this.reachedFrom(story, within);
    if (!reached) {
      return null;
    }
    const { outer, inner } = reached;
    const includesNested = (address: number) => this.holds(address, inner);
    return {
      includes: (address) => this.holds(address, outer) || includesNested(address),
      includesNested,
    };
  }

  protected holds(address: number, reached: Reached): boolean {
    const at = this._root.position(chunkOfAddress(address));
    return (
      at !== undefined &&
      this.isReached({ ...at, offset: offsetOfAddress(address) }, reached)
    );
  }

  protected reachedFrom(
    { places, nested }: StoryPlaces,
    within: string | undefined,
  ): { outer: Reached; inner: Reached } | null {
    const outer: Reached = { from: new Map() };
    const inner: Reached = { from: new Map() };
    const open: { place: StoryPlace; reached: Reached }[] = places.map((place) => ({
      place,
      reached: nested || within === undefined ? inner : outer,
    }));
    for (const { id } of this._functions) {
      open.push({ place: { sequence: id, entry: 0, offset: 0 }, reached: inner });
    }
    for (let next = open.pop(); next; next = open.pop()) {
      for (const { symbol, returns } of this.newlyReached(next.place, next.reached)) {
        if (symbol === null) {
          return null;
        }
        const place = this._root.place(symbol);
        if (!place) {
          continue;
        }
        const { sequence, entry, offset } = place;
        const leaves =
          next.reached === outer &&
          !returns &&
          this._root.sceneOf(sequence) !== within;
        if (!leaves) {
          open.push({
            place: { sequence: sequence.id, entry, offset },
            reached: returns ? inner : next.reached,
          });
        }
      }
    }
    return { outer, inner };
  }

  protected findReadsFrom(
    story: StoryPlaces,
    within: string | undefined,
  ): ReadsCount {
    const reached = this.reachedFrom(story, within);
    if (!reached) {
      return readsEvery;
    }
    const { outer, inner } = reached;
    const read = new Map<number, boolean>();
    return (symbol) => {
      let isRead = read.get(symbol);
      if (isRead === undefined) {
        isRead = (this._reads.get(symbol) ?? []).some(
          (at) => this.isReached(at, outer) || this.isReached(at, inner),
        );
        read.set(symbol, isRead);
      }
      return isRead;
    };
  }

  protected newlyReached(place: StoryPlace, reached: Reached): PlacedJump[] {
    const found: PlacedJump[] = [];
    let sequence = this._root.sequence(place.sequence);
    let { entry, offset } = place;
    while (sequence) {
      const chunk = sequence.arrays.chunks[entry];
      if (chunk) {
        offset = earliestReachedFrom(countReadsOf(chunk), offset);
      }
      const at = { entry, offset };
      const from = reached.from.get(sequence.id);
      if (isAtOrAfter(at, from)) {
        break;
      }
      reached.from.set(sequence.id, at);
      for (const jump of this.jumpsIn(sequence)) {
        if (isAtOrAfter(jump, at) && !isAtOrAfter(jump, from)) {
          found.push(jump);
        }
      }
      const owner = this._root.ownerOf(sequence);
      if (!owner || this._root.inFunction(sequence)) {
        break;
      }
      const ownerChunk = owner.sequence.arrays.chunks[owner.entry]!;
      const resume = blockField(ownerChunk, sequence.block, B_RESUME);
      offset =
        blockFlags(ownerChunk, sequence.block) & BLOCK_LOOP
          ? Math.min(resume, blockField(ownerChunk, sequence.block, B_BREAK))
          : resume;
      sequence = owner.sequence;
      entry = owner.entry;
    }
    return found;
  }

  protected jumpsIn(sequence: SequenceRow): readonly PlacedJump[] {
    const known = this._jumps.get(sequence.id);
    if (known) {
      return known;
    }
    const jumps: PlacedJump[] = [];
    this._jumps.set(sequence.id, jumps);
    sequence.arrays.chunks.forEach((chunk: ProgramChunk, entry) => {
      const { jumps: own, unknown, enters } = countReadsOf(chunk);
      for (const { offset, symbol, returns } of own) {
        jumps.push({ entry, offset, symbol, returns });
      }
      for (const offset of unknown) {
        jumps.push({ entry, offset, symbol: null, returns: false });
      }
      for (let block = 0; block < blockCount(chunk); block += 1) {
        const body = this._root.body(chunk, block);
        if (body) {
          const offset = enters.get(block) ?? Infinity;
          for (const { symbol, returns } of this.jumpsIn(body)) {
            jumps.push({ entry, offset, symbol, returns });
          }
        }
      }
    });
    return jumps;
  }

  protected isReached(read: PlacedRead, reached: Reached): boolean {
    let sequence: SequenceRow | undefined = read.sequence;
    let { entry, offset } = read;
    while (sequence) {
      if (isAtOrAfter({ entry, offset }, reached.from.get(sequence.id))) {
        return true;
      }
      const owner = this._root.ownerOf(sequence);
      if (!owner) {
        return false;
      }
      const chunk = owner.sequence.arrays.chunks[owner.entry]!;
      offset = countReadsOf(chunk).enters.get(sequence.block) ?? Infinity;
      entry = owner.entry;
      sequence = owner.sequence;
    }
    return false;
  }
}

const aheadOf = new WeakMap<ProgramRoot, CountsAhead>();

export const countsAheadOf = (root: ProgramRoot): CountsAhead => {
  let ahead = aheadOf.get(root);
  if (!ahead) {
    ahead = new CountsAhead(root);
    aheadOf.set(root, ahead);
  }
  return ahead;
};
