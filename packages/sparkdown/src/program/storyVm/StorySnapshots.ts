import type { SnapshotId } from "../../vm";
import { chainOf, type ProgramImage } from "../ProgramImages";

let nextSnapshotId = 1;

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
  protected _images = new Map<SnapshotId, WeakRef<ProgramImage>>();
  protected _owned = new Map<SnapshotId, ProgramImage>();
  protected _paused = new WeakSet<ProgramImage>();
  protected _released = new Set<SnapshotId>();
  protected _unsettled = new Set<SnapshotId>();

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
    const id = nextSnapshotId++;
    this._ids.set(image, id);
    this._images.set(id, new WeakRef(image));
    if (this._images.size % 1024 === 0) {
      this.prune();
    }
    return id;
  }

  image(id: SnapshotId): ProgramImage | null {
    this.forgetIfReleased(id);
    return this._owned.get(id) ?? this._images.get(id)?.deref() ?? null;
  }

  knowsOtherwise(image: ProgramImage, paused: boolean): boolean {
    return this._ids.has(image) && this._paused.has(image) !== paused;
  }

  capturedPaused(image: ProgramImage): boolean {
    return this._paused.has(image);
  }

  needs(id: SnapshotId): SnapshotId[] | null {
    const image = this.image(id);
    return image ? dependenciesOf(image).map((need) => this.idOf(need)) : null;
  }

  release(id: SnapshotId): void {
    this._owned.delete(id);
    if (this._images.has(id)) {
      this._released.add(id);
      this._unsettled.add(id);
    }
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

  protected forgetIfReleased(id: SnapshotId): void {
    if (this._released.has(id)) {
      this.forgetUnless(id, this.needed());
    }
  }

  protected forgetUnless(id: SnapshotId, needed: ReadonlySet<ProgramImage>): void {
    if (!this._released.has(id)) {
      return;
    }
    const image = this._images.get(id)?.deref();
    if (image && needed.has(image)) {
      return;
    }
    this._released.delete(id);
    this._images.delete(id);
    if (image) {
      this._ids.delete(image);
    }
  }

  protected needed(): Set<ProgramImage> {
    const recorded = this.recorded();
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

  protected prune(): void {
    for (const [id, ref] of this._images) {
      if (!ref.deref() && !this._owned.has(id)) {
        this._images.delete(id);
        this._released.delete(id);
        this._unsettled.delete(id);
      }
    }
  }
}
