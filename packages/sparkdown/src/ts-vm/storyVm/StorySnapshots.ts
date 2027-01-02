import type { SnapshotId } from "../../vm";
import { chainOf, type ProgramSnapshot } from "../ProgramSnapshots";

let nextSnapshotId = 1;

const AGE_FLOOR = 1024;

const dependenciesOf = (snapshot: ProgramSnapshot): ProgramSnapshot[] => {
  const needs = chainOf(snapshot).filter((link) => link !== snapshot);
  const menu = snapshot.afterChoice?.menu;
  if (menu && !needs.includes(menu)) {
    needs.push(menu);
  }
  return needs;
};

export class StorySnapshots {
  protected _ids = new WeakMap<ProgramSnapshot, SnapshotId>();
  protected _snapshots = new Map<SnapshotId, ProgramSnapshot>();
  protected _aged = new Map<SnapshotId, WeakRef<ProgramSnapshot>>();
  protected _owned = new Map<SnapshotId, ProgramSnapshot>();
  protected _paused = new WeakSet<ProgramSnapshot>();
  protected _released = new Set<SnapshotId>();
  protected _unsettled = new Set<SnapshotId>();
  protected _ageAt = AGE_FLOOR;
  protected _handing: readonly ProgramSnapshot[] = [];
  protected _recorded = new Set<ProgramSnapshot>();
  protected _bridgedUnowned = new Set<ProgramSnapshot>();
  protected _forgotten = false;

  constructor(protected readonly recorded: () => readonly ProgramSnapshot[]) {}

  own(snapshot: ProgramSnapshot, paused: boolean): SnapshotId {
    const known = this._ids.has(snapshot);
    const id = this.idOf(snapshot);
    this._owned.set(id, snapshot);
    this._released.delete(id);
    this._unsettled.delete(id);
    if (!known) {
      this.notePaused(snapshot, paused);
    }
    return id;
  }

  notePaused(snapshot: ProgramSnapshot, paused: boolean): void {
    if (paused) {
      this._paused.add(snapshot);
    }
  }

  idOf(snapshot: ProgramSnapshot): SnapshotId {
    const known = this._ids.get(snapshot);
    if (known !== undefined && this._snapshots.has(known)) {
      return known;
    }
    if (known !== undefined && this._aged.has(known)) {
      this._aged.delete(known);
      this._snapshots.set(known, snapshot);
      return known;
    }
    const id = nextSnapshotId++;
    this._ids.set(snapshot, id);
    this._snapshots.set(id, snapshot);
    if (this._snapshots.size >= this._ageAt) {
      this.age(snapshot);
    }
    return id;
  }

  programSnapshot(id: SnapshotId): ProgramSnapshot | null {
    this.forgetIfReleased(id);
    return this.known(id);
  }

  knowsOtherwise(snapshot: ProgramSnapshot, paused: boolean): boolean {
    return this._ids.has(snapshot) && this._paused.has(snapshot) !== paused;
  }

  capturedPaused(snapshot: ProgramSnapshot): boolean {
    return this._paused.has(snapshot);
  }

  needs(id: SnapshotId): SnapshotId[] | null {
    const snapshot = this.programSnapshot(id);
    if (!snapshot) {
      return null;
    }
    const needs = dependenciesOf(snapshot);
    this._handing = [snapshot, ...needs];
    try {
      return needs.map((need) => this.idOf(need));
    } finally {
      this._handing = [];
    }
  }

  release(id: SnapshotId): void {
    this._owned.delete(id);
    if (this._snapshots.has(id) || this._aged.has(id)) {
      this._released.add(id);
      this._unsettled.add(id);
    }
  }

  ageUnneeded(): void {
    const recorded = this.recorded();
    const needed = this.needed(recorded);
    this.forgetReleased(needed);
    this._ageAt = Math.max(AGE_FLOOR, (this._owned.size + recorded.length) * 2);
    if (this._snapshots.size >= this._ageAt) {
      this.age(null, needed);
    }
  }

  bridgeable(snapshot: ProgramSnapshot): boolean {
    if (this.owns(snapshot)) {
      return true;
    }
    if (!this.recorded().includes(snapshot)) {
      return false;
    }
    this._bridgedUnowned.add(snapshot);
    return true;
  }

  settle(): void {
    if (this._unsettled.size === 0) {
      return;
    }
    const needed = this.neededAmong(this.snapshotsOf(this._unsettled));
    for (const id of this._unsettled) {
      this.forgetUnless(id, needed);
    }
    this._unsettled.clear();
  }

  noteHistory(): void {
    const recorded = this.recorded();
    const previous = this._recorded;
    const historyChanged =
      recorded.length !== previous.size || !recorded.every((snapshot) => previous.has(snapshot));
    if (!historyChanged && !this._forgotten) {
      return;
    }
    this._recorded = new Set(recorded);
    if (this._released.size > 0 || this._bridgedUnowned.size > 0) {
      const candidates = this.snapshotsOf(this._released);
      for (const snapshot of this._bridgedUnowned) {
        candidates.add(snapshot);
      }
      const needed = this.neededAmong(candidates, recorded);
      this.forgetReleased(needed);
      for (const snapshot of this._bridgedUnowned) {
        if (!needed.has(snapshot) && !this.owns(snapshot)) {
          snapshot.snapshots.unbridgeTo(snapshot);
          this._bridgedUnowned.delete(snapshot);
        }
      }
    }
    this._forgotten = false;
  }

  protected owns(snapshot: ProgramSnapshot): boolean {
    const id = this._ids.get(snapshot);
    return id !== undefined && this._owned.has(id);
  }

  protected known(id: SnapshotId): ProgramSnapshot | null {
    return this._owned.get(id) ?? this._snapshots.get(id) ?? this._aged.get(id)?.deref() ?? null;
  }

  protected forgetIfReleased(id: SnapshotId): void {
    if (this._released.has(id)) {
      this.forgetUnless(id, this.neededAmong(this.snapshotsOf([id])));
    }
  }

  protected snapshotsOf(ids: Iterable<SnapshotId>): Set<ProgramSnapshot> {
    const snapshots = new Set<ProgramSnapshot>();
    for (const id of ids) {
      const snapshot = this.known(id);
      if (snapshot) {
        snapshots.add(snapshot);
      }
    }
    return snapshots;
  }

  protected neededAmong(
    candidates: ReadonlySet<ProgramSnapshot>,
    recorded: readonly ProgramSnapshot[] = this.recorded(),
  ): Set<ProgramSnapshot> {
    const found = new Set<ProgramSnapshot>();
    if (candidates.size === 0) {
      return found;
    }
    const seen = new Set<ProgramSnapshot>(recorded);
    for (const snapshot of recorded) {
      if (candidates.has(snapshot)) {
        found.add(snapshot);
      }
    }
    const pending = [...recorded, ...this._owned.values()];
    const visit = (need: ProgramSnapshot | null | undefined): void => {
      if (need && !seen.has(need)) {
        seen.add(need);
        pending.push(need);
        if (candidates.has(need)) {
          found.add(need);
        }
      }
    };
    while (pending.length > 0 && found.size < candidates.size) {
      const snapshot = pending.pop()!;
      visit(snapshot.parent);
      visit(snapshot.afterChoice?.menu);
    }
    return found;
  }

  protected forgetUnless(id: SnapshotId, needed: ReadonlySet<ProgramSnapshot>): void {
    if (!this._released.has(id)) {
      return;
    }
    const snapshot = this.known(id);
    if (snapshot && needed.has(snapshot)) {
      return;
    }
    this.forget(id, snapshot);
  }

  protected forget(id: SnapshotId, snapshot: ProgramSnapshot | null): void {
    this._released.delete(id);
    this._unsettled.delete(id);
    this._snapshots.delete(id);
    this._aged.delete(id);
    if (snapshot) {
      this._ids.delete(snapshot);
      snapshot.snapshots.unbridgeTo(snapshot);
      snapshot.snapshots.contentWatch = null;
    }
    this._forgotten = true;
  }

  protected needed(recorded: readonly ProgramSnapshot[] = this.recorded()): Set<ProgramSnapshot> {
    const needed = new Set<ProgramSnapshot>(recorded);
    const pending = [...recorded, ...this._owned.values()];
    const visit = (need: ProgramSnapshot | null | undefined): void => {
      if (need && !needed.has(need)) {
        needed.add(need);
        pending.push(need);
      }
    };
    while (pending.length > 0) {
      const snapshot = pending.pop()!;
      visit(snapshot.parent);
      visit(snapshot.afterChoice?.menu);
    }
    return needed;
  }

  protected forgetReleased(needed: ReadonlySet<ProgramSnapshot>): void {
    for (const id of [...this._released]) {
      this.forgetUnless(id, needed);
    }
  }

  protected age(adding: ProgramSnapshot | null, known?: ReadonlySet<ProgramSnapshot>): void {
    const needed = new Set(known ?? this.needed());
    this.forgetReleased(needed);
    for (const [id, ref] of this._aged) {
      if (!ref.deref()) {
        this.forget(id, null);
      }
    }
    const kept = adding ? [adding, ...dependenciesOf(adding)] : [];
    for (const snapshot of [...kept, ...this._handing]) {
      needed.add(snapshot);
    }
    for (const [id, snapshot] of this._snapshots) {
      if (!this._owned.has(id) && !needed.has(snapshot)) {
        this._snapshots.delete(id);
        this._aged.set(id, new WeakRef(snapshot));
      }
    }
    this._ageAt = Math.max(AGE_FLOOR, this._snapshots.size * 2);
  }
}
