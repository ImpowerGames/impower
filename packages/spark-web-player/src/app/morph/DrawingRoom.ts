export interface KeptDrawing {
  bytes: number;
  distance: number;
  listed: number;
  idle: boolean;
  shown: boolean;
  drop: () => void;
}

const AFTER_EVERY_LINE = 1e6;

export class DrawingRoom {
  protected distances: ReadonlySet<number> = new Set();

  protected nearest = 1;

  protected seen = new Map<number, { most: number; least: number }>();

  constructor(
    protected kept: () => KeptDrawing[],
    protected budget: () => ((distance: number) => number) | undefined,
  ) {}

  protected at(distance: number): number {
    const room = this.budget()?.(distance) ?? Infinity;
    const seen = this.seen.get(distance);
    if (!seen || room > seen.most) this.seen.set(distance, { most: room, least: room });
    else seen.least = Math.min(seen.least, room);
    return room;
  }

  list(distances: Iterable<number>) {
    this.distances = new Set(distances);
    this.nearest = this.distances.size > 0 ? Math.min(...this.distances) : 1;
  }

  rank(distance: number, between: boolean): number {
    return between && distance > this.nearest ? distance + AFTER_EVERY_LINE : distance;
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

  fitsLastingly(bytes: number, distance: number): boolean {
    this.at(distance);
    let room = this.seen.get(distance)!.least;
    for (const kept of this.kept()) if (!kept.shown && (!kept.idle || kept.distance <= distance)) room -= kept.bytes;
    return bytes <= room;
  }

  make(bytes: number, distance: number): boolean {
    const counted = this.kept()
      .filter((kept) => !kept.shown)
      .sort((a, b) => (a.distance === b.distance ? b.listed - a.listed || 0 : b.distance - a.distance));
    let held = counted.reduce((sum, kept) => sum + kept.bytes, bytes);
    for (let from = 0; from < counted.length; ) {
      const line = counted[from]!.distance;
      if (bytes > 0 && line <= distance) break;
      const room = this.at(line);
      let to = from;
      let working = 0;
      for (; counted[to]?.distance === line; to++) {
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
    return held <= this.at(distance);
  }
}
