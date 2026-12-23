export interface HeldPresence {
  arrival?: number;
}

export class PresenceRecords<E extends object, R extends HeldPresence> {
  protected _current = new Map<E, R>();

  protected _later = new Map<E, R[]>();

  protected _unseen = new Set<E>();

  get(element: E): R | undefined {
    return this._current.get(element);
  }

  all(element: E): R[] {
    const current = this._current.get(element);
    return [...(current ? [current] : []), ...(this._later.get(element) ?? [])];
  }

  holds(element: E, record: R | undefined): boolean {
    return record !== undefined && this.all(element).includes(record);
  }

  set(element: E, record: R): void {
    if (record.arrival == null) {
      this._current.set(element, record);
    } else {
      this._later.set(element, [...(this._later.get(element) ?? []), record]);
    }
  }

  remove(element: E, record: R): boolean {
    if (!this.holds(element, record)) {
      return false;
    }
    if (this._current.get(element) === record) {
      this._current.delete(element);
      return true;
    }
    const later = this._later.get(element)!.filter((other) => other !== record);
    if (later.length > 0) {
      this._later.set(element, later);
    } else {
      this._later.delete(element);
      this._unseen.delete(element);
    }
    return true;
  }

  delete(element: E): boolean {
    const held = this.all(element).length > 0;
    this._current.delete(element);
    this._later.delete(element);
    this._unseen.delete(element);
    return held;
  }

  clear(): void {
    this._current.clear();
    this._later.clear();
    this._unseen.clear();
  }

  waits(element: E): boolean {
    return this._unseen.has(element);
  }

  noteUnseen(element: E): void {
    this._unseen.add(element);
  }

  noteSeen(element: E): void {
    this._unseen.delete(element);
  }

  hasLater(element: E): boolean {
    return this._later.has(element);
  }

  *[Symbol.iterator](): IterableIterator<[E, R]> {
    yield* this._current;
    for (const [element, records] of this._later) {
      for (const record of records) {
        yield [element, record];
      }
    }
  }
}
