export interface KeptDrawing {
  bytes: number;
  rank: number;
  listed: number;
  idle: boolean;
  shown: boolean;
  drop: () => void;
}

const AFTER_ITS_STILLS = 0.5;
const AFTER_EVERY_LINE = 1e6;

export class DrawingRoom {
  protected distances: ReadonlySet<number> = new Set();

  protected nearest = 1;

  protected seen = new Map<number, { most: number; least: number }>();

  constructor(
    protected kept: () => KeptDrawing[],
    protected budget: () => ((rank: number) => number) | undefined,
  ) {}

  protected at(rank: number): number {
    const room = this.budget()?.(rank) ?? Infinity;
    const seen = this.seen.get(rank);
    if (!seen || room > seen.most) this.seen.set(rank, { most: room, least: room });
    else seen.least = Math.min(seen.least, room);
    return room;
  }

  list(distances: Iterable<number>) {
    this.distances = new Set(distances);
    this.nearest = this.distances.size > 0 ? Math.min(...this.distances) : 1;
  }

  rank(distance: number, between: boolean): number {
    if (!between) return distance;
    return distance + (distance > this.nearest ? AFTER_EVERY_LINE : AFTER_ITS_STILLS);
  }

  see() {
    for (const distance of this.distances) {
      this.at(distance);
      this.at(this.rank(distance, true));
    }
  }

  forget() {
    this.seen.clear();
  }

  fitsLastingly(bytes: number, rank: number): boolean {
    this.at(rank);
    let room = this.seen.get(rank)!.least;
    for (const kept of this.kept()) if (!kept.shown && (!kept.idle || kept.rank <= rank)) room -= kept.bytes;
    return bytes <= room;
  }

  make(bytes: number, rank: number): boolean {
    const counted = this.kept()
      .filter((kept) => !kept.shown)
      .sort((a, b) => (a.rank === b.rank ? b.listed - a.listed || 0 : b.rank - a.rank));
    let held = counted.reduce((sum, kept) => sum + kept.bytes, bytes);
    for (let from = 0; from < counted.length; ) {
      const last = counted[from]!.rank;
      if (bytes > 0 && last <= rank) break;
      const room = this.at(last);
      let to = from;
      let working = 0;
      for (; counted[to]?.rank === last; to++) {
        const kept = counted[to]!;
        if (kept.idle && held > room) kept.drop();
        else {
          working += kept.bytes;
          continue;
        }
        held -= kept.bytes;
      }
      if (held <= room) return true;
      held -= working;
      from = to;
    }
    return held <= this.at(rank);
  }
}
