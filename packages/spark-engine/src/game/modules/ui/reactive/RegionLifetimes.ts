export interface LivedRegion<Owner extends object = object> {
  parent: Owner;
  ended?: true;
}

export class RegionLifetimes<Owner extends object, Region extends LivedRegion<Owner>> {
  protected readonly _regions = new WeakMap<Owner, Set<Region>>();

  protected readonly _gone = new WeakMap<Owner, (() => void)[]>();

  constructor(protected readonly _release: (region: Region) => void) {}

  place(region: Region): void {
    const regions = this._regions.get(region.parent);
    if (regions) {
      regions.add(region);
    } else {
      this._regions.set(region.parent, new Set([region]));
    }
  }

  stop(region: Region): void {
    region.ended = true;
  }

  stopIn(owner: Owner): void {
    this._regions.get(owner)?.forEach((region) => this.stop(region));
  }

  end(regions: Iterable<Region>): void {
    for (const region of regions) {
      this.stop(region);
      this._regions.get(region.parent)?.delete(region);
      this._release(region);
    }
  }

  onceGone(owners: readonly Owner[], then: () => void): void {
    if (owners.length === 0) {
      then();
      return;
    }
    let left = owners.length;
    const gone = () => {
      left -= 1;
      if (left === 0) {
        then();
      }
    };
    for (const owner of owners) {
      const waiting = this._gone.get(owner);
      if (waiting) {
        waiting.push(gone);
      } else {
        this._gone.set(owner, [gone]);
      }
    }
  }

  ownerGone(owner: Owner): void {
    const regions = this._regions.get(owner);
    if (regions) {
      this._regions.delete(owner);
      this.end(regions);
    }
    const waiting = this._gone.get(owner);
    if (waiting) {
      this._gone.delete(owner);
      waiting.forEach((gone) => gone());
    }
  }
}
