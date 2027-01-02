import type { SnapshotId } from "@impower/sparkdown/src/vm";

export const KEPT_LIMIT = 2048;

export const KEPT_ROUTE_LIMIT = 8;

export interface KeepableEntry<Mark> {
  readonly snapshot: SnapshotId;
  readonly folded: boolean;
  mark: Mark | undefined;
  inRun: boolean;
  keptBy: number;
}

export interface KeptCheckpoints<Mark, Route> {
  readonly route: Route;
  readonly length: number;
  snapshotOf(index: number): SnapshotId | undefined;
  markOf(index: number): Mark | undefined;
}

export interface LeavingCheckpoints<Mark, Route> {
  route(): Route;
  markAt(index: number): Mark;
  coveredBy(kept: KeptCheckpoints<Mark, Route>): boolean;
  covers(kept: KeptCheckpoints<Mark, Route>): boolean;
}

export class KeptRun<Entry extends KeepableEntry<Mark>, Mark, Route>
  implements KeptCheckpoints<Mark, Route>
{
  readonly entries: Entry[];

  readonly route: Route;

  constructor(entries: Entry[], route: Route) {
    this.entries = entries;
    this.route = route;
  }

  get length(): number {
    return this.entries.length;
  }

  snapshotOf(index: number): SnapshotId | undefined {
    const entry = this.entries[index];
    return entry && !entry.folded ? entry.snapshot : undefined;
  }

  markOf(index: number): Mark | undefined {
    return this.entries[index]?.mark;
  }

  sharedWith(entries: readonly Entry[]): number {
    const fork = this.entries.findIndex((entry, i) => entry !== entries[i]);
    return fork < 0 ? this.entries.length : fork;
  }
}

export class KeptRuns<Entry extends KeepableEntry<Mark>, Mark, Route> {
  protected readonly _limit: number;

  protected readonly _free: (entry: Entry) => void;

  protected _runs: KeptRun<Entry, Mark, Route>[] = [];
  get runs(): readonly KeptRun<Entry, Mark, Route>[] {
    return this._runs;
  }

  protected _keptOnly = 0;

  constructor(limit: number, free: (entry: Entry) => void) {
    this._limit = Math.max(0, limit);
    this._free = free;
  }

  enterRun(entry: Entry): void {
    if (!entry.inRun) {
      entry.inRun = true;
      if (entry.keptBy > 0) {
        this._keptOnly -= 1;
      }
    }
  }

  leaveRun(entry: Entry): void {
    entry.inRun = false;
    if (entry.keptBy > 0) {
      this._keptOnly += 1;
    } else {
      this._free(entry);
    }
  }

  setAside(
    entries: readonly Entry[],
    leaving: LeavingCheckpoints<Mark, Route>,
  ): void {
    const covering = this._runs.find((run) => leaving.coveredBy(run));
    if (covering) {
      this.use(covering);
      return;
    }
    for (const run of this._runs.filter((run) => leaving.covers(run))) {
      this.drop(run);
    }
    const run = new KeptRun<Entry, Mark, Route>([...entries], leaving.route());
    for (const entry of run.entries) {
      entry.keptBy += 1;
      if (entry.keptBy === 1 && !entry.inRun) {
        this._keptOnly += 1;
      }
    }
    this._runs.unshift(run);
  }

  use(run: KeptRun<Entry, Mark, Route>): void {
    if (this._runs.includes(run)) {
      this._runs = [run, ...this._runs.filter((other) => other !== run)];
    }
  }

  drop(run: KeptRun<Entry, Mark, Route>): void {
    this._runs = this._runs.filter((other) => other !== run);
    while (run.entries.length > 0) {
      this.releaseLast(run);
    }
  }

  dropAll(): void {
    for (const run of this._runs) {
      this.drop(run);
    }
  }

  trim(): void {
    while (this._runs.length > KEPT_ROUTE_LIMIT) {
      this.drop(this._runs.at(-1)!);
    }
    while (this._keptOnly > this._limit) {
      const oldest = this._runs.at(-1)!;
      while (this._keptOnly > this._limit && this.holdsItsLastAlone(oldest)) {
        this.releaseLast(oldest);
      }
      if (!this.holdsItsLastAlone(oldest)) {
        this.drop(oldest);
      }
    }
  }

  protected holdsItsLastAlone(run: KeptRun<Entry, Mark, Route>): boolean {
    const last = run.entries.at(-1);
    return last?.keptBy === 1 && !last.inRun;
  }

  protected releaseLast(run: KeptRun<Entry, Mark, Route>): void {
    const entry = run.entries.pop()!;
    entry.keptBy -= 1;
    if (entry.keptBy === 0 && !entry.inRun) {
      this._keptOnly -= 1;
      this._free(entry);
    }
  }
}
