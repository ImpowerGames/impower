import type { SnapshotId } from "../../vm";
import { chainOf, type ProgramImage } from "../ProgramImages";

let nextSnapshotId = 1;

const AGE_FLOOR = 1024;

const dependenciesOf = (image: ProgramImage): ProgramImage[] => {
  const needs = chainOf(image).filter((link) => link !== image);
  const menu = image.afterChoice?.menu;
  if (menu && !needs.includes(menu)) {
    needs.push(menu);
  }
  return needs;
};

export class StorySnapshots {
  protected _ids = new WeakMap<ProgramImage, SnapshotId>();
  protected _images = new Map<SnapshotId, ProgramImage>();
  protected _aged = new Map<SnapshotId, WeakRef<ProgramImage>>();
  protected _owned = new Map<SnapshotId, ProgramImage>();
  protected _paused = new WeakSet<ProgramImage>();
  protected _released = new Set<SnapshotId>();
  protected _unsettled = new Set<SnapshotId>();
  protected _ageAt = AGE_FLOOR;
  protected _handing: readonly ProgramImage[] = [];
  protected _recorded = new Set<ProgramImage>();
  protected _bridgedUnowned = new Set<ProgramImage>();
  protected _forgotten = false;

  constructor(protected readonly recorded: () => readonly ProgramImage[]) {}

  own(image: ProgramImage, paused: boolean): SnapshotId {
    const known = this._ids.has(image);
    const id = this.idOf(image);
    this._owned.set(id, image);
    this._released.delete(id);
    this._unsettled.delete(id);
    if (!known) {
      this.notePaused(image, paused);
    }
    return id;
  }

  notePaused(image: ProgramImage, paused: boolean): void {
    if (paused) {
      this._paused.add(image);
    }
  }

  idOf(image: ProgramImage): SnapshotId {
    const known = this._ids.get(image);
    if (known !== undefined && this._images.has(known)) {
      return known;
    }
    if (known !== undefined && this._aged.has(known)) {
      this._aged.delete(known);
      this._images.set(known, image);
      return known;
    }
    const id = nextSnapshotId++;
    this._ids.set(image, id);
    this._images.set(id, image);
    if (this._images.size >= this._ageAt) {
      this.age(image);
    }
    return id;
  }

  image(id: SnapshotId): ProgramImage | null {
    this.forgetIfReleased(id);
    return this.known(id);
  }

  knowsOtherwise(image: ProgramImage, paused: boolean): boolean {
    return this._ids.has(image) && this._paused.has(image) !== paused;
  }

  capturedPaused(image: ProgramImage): boolean {
    return this._paused.has(image);
  }

  needs(id: SnapshotId): SnapshotId[] | null {
    const image = this.image(id);
    if (!image) {
      return null;
    }
    const needs = dependenciesOf(image);
    this._handing = [image, ...needs];
    try {
      return needs.map((need) => this.idOf(need));
    } finally {
      this._handing = [];
    }
  }

  release(id: SnapshotId): void {
    this._owned.delete(id);
    if (this._images.has(id) || this._aged.has(id)) {
      this._released.add(id);
      this._unsettled.add(id);
    }
  }

  ageUnneeded(): void {
    const recorded = this.recorded();
    const needed = this.needed(recorded);
    this.forgetReleased(needed);
    this._ageAt = Math.max(AGE_FLOOR, (this._owned.size + recorded.length) * 2);
    if (this._images.size >= this._ageAt) {
      this.age(null, needed);
    }
  }

  bridgeable(image: ProgramImage): boolean {
    if (this.owns(image)) {
      return true;
    }
    if (!this.recorded().includes(image)) {
      return false;
    }
    this._bridgedUnowned.add(image);
    return true;
  }

  settle(): void {
    if (this._unsettled.size === 0) {
      return;
    }
    const needed = this.needed();
    for (const id of this._unsettled) {
      this.forgetUnless(id, needed);
    }
    this._unsettled.clear();
  }

  noteHistory(): void {
    const recorded = this.recorded();
    const previous = this._recorded;
    const historyChanged =
      recorded.length !== previous.size || !recorded.every((image) => previous.has(image));
    if (!historyChanged && !this._forgotten) {
      return;
    }
    this._recorded = new Set(recorded);
    const needed = this.needed(recorded);
    this.forgetReleased(needed);
    for (const image of this._bridgedUnowned) {
      if (!needed.has(image) && !this.owns(image)) {
        image.images.unbridgeTo(image);
        this._bridgedUnowned.delete(image);
      }
    }
    this._forgotten = false;
  }

  protected owns(image: ProgramImage): boolean {
    const id = this._ids.get(image);
    return id !== undefined && this._owned.has(id);
  }

  protected known(id: SnapshotId): ProgramImage | null {
    return this._owned.get(id) ?? this._images.get(id) ?? this._aged.get(id)?.deref() ?? null;
  }

  protected forgetIfReleased(id: SnapshotId): void {
    if (this._released.has(id)) {
      this.forgetUnless(id, this.needed());
    }
  }

  protected forgetUnless(id: SnapshotId, needed: ReadonlySet<ProgramImage>): void {
    if (!this._released.has(id)) {
      return;
    }
    const image = this.known(id);
    if (image && needed.has(image)) {
      return;
    }
    this.forget(id, image);
  }

  protected forget(id: SnapshotId, image: ProgramImage | null): void {
    this._released.delete(id);
    this._unsettled.delete(id);
    this._images.delete(id);
    this._aged.delete(id);
    if (image) {
      this._ids.delete(image);
      image.images.unbridgeTo(image);
    }
    this._forgotten = true;
  }

  protected needed(recorded: readonly ProgramImage[] = this.recorded()): Set<ProgramImage> {
    const needed = new Set<ProgramImage>(recorded);
    const pending = [...recorded, ...this._owned.values()];
    while (pending.length > 0) {
      for (const need of dependenciesOf(pending.pop()!)) {
        if (!needed.has(need)) {
          needed.add(need);
          pending.push(need);
        }
      }
    }
    return needed;
  }

  protected forgetReleased(needed: ReadonlySet<ProgramImage>): void {
    for (const id of [...this._released]) {
      this.forgetUnless(id, needed);
    }
  }

  protected age(adding: ProgramImage | null, known?: ReadonlySet<ProgramImage>): void {
    const needed = new Set(known ?? this.needed());
    this.forgetReleased(needed);
    for (const [id, ref] of this._aged) {
      if (!ref.deref()) {
        this.forget(id, null);
      }
    }
    const kept = adding ? [adding, ...dependenciesOf(adding)] : [];
    for (const image of [...kept, ...this._handing]) {
      needed.add(image);
    }
    for (const [id, image] of this._images) {
      if (!this._owned.has(id) && !needed.has(image)) {
        this._images.delete(id);
        this._aged.set(id, new WeakRef(image));
      }
    }
    this._ageAt = Math.max(AGE_FLOOR, this._images.size * 2);
  }
}
