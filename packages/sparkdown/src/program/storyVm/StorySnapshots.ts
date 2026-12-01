import type { SnapshotId } from "../../vm";
import { chainOf, type ProgramImage } from "../ProgramImages";

let nextSnapshotId = 1;

export type Pause = "inLine" | "beforeLine";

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
  protected _pauses = new WeakMap<ProgramImage, Pause>();

  own(image: ProgramImage, pause: Pause | null): SnapshotId {
    const id = this.idOf(image);
    this._owned.set(id, image);
    this.notePause(image, pause);
    return id;
  }

  notePause(image: ProgramImage, pause: Pause | null): void {
    if (pause) {
      this._pauses.set(image, pause);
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
    return this._owned.get(id) ?? this._images.get(id)?.deref() ?? null;
  }

  known(image: ProgramImage): boolean {
    return this._ids.has(image);
  }

  pauseOf(image: ProgramImage): Pause | null {
    return this._pauses.get(image) ?? null;
  }

  needs(id: SnapshotId): SnapshotId[] | null {
    const image = this.image(id);
    return image ? dependenciesOf(image).map((need) => this.idOf(need)) : null;
  }

  release(id: SnapshotId, recorded: readonly ProgramImage[]): void {
    if (!this._owned.delete(id)) {
      return;
    }
    const image = this._images.get(id)?.deref();
    if (!image || this.needed(recorded).has(image)) {
      return;
    }
    this._images.delete(id);
    this._ids.delete(image);
  }

  protected needed(recorded: readonly ProgramImage[]): Set<ProgramImage> {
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
      }
    }
  }
}
