import { PRESENCE_ATTRIBUTE, PRESENCE_WAITING } from "../../../../../../sparkle-style-transformer/src/utils/sparkleSelector";

export interface HeldPresence {
  arrival?: number;
}

export interface PlayedPresence extends HeldPresence {
  element: string;
}

export class PresenceRecords<E extends { id: string }, R extends HeldPresence> {
  protected _current = new Map<E, R>();

  protected _later = new Map<E, R[]>();

  protected _unseen = new Set<E>();

  protected _begun = new WeakSet<R>();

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

  wait(element: E): Record<string, string> {
    this.delete(element);
    this._unseen.add(element);
    return { [PRESENCE_ATTRIBUTE]: PRESENCE_WAITING };
  }

  waitBehind(element: E): void {
    this._unseen.add(element);
  }

  dropLater(element: E): void {
    this._later.delete(element);
    this._unseen.delete(element);
  }

  play<T extends string[] | undefined>(
    elements: readonly E[],
    records: ReadonlyMap<E, R>,
    send: (effects: PlayedPresence[]) => Promise<T>,
  ): Promise<T> {
    const later = records.get(elements[0]!)?.arrival != null;
    const play = (played: readonly E[]) =>
      send(
        played.map((element) => ({
          element: element.id,
          ...(later ? { arrival: records.get(element)!.arrival } : {}),
        })),
      );
    return play(elements).then((begun) => {
      const arrived = later
        ? elements.filter((element) => begun?.includes(element.id) && this.holds(element, records.get(element)))
        : [];
      for (const element of arrived) {
        this._unseen.delete(element);
        this._begun.add(records.get(element)!);
      }
      return arrived.length > 0 ? play(arrived) : begun;
    });
  }

  running(element: E): R | undefined {
    const [record, ...others] = this.all(element);
    return record && others.length === 0 && (record.arrival == null || this._begun.has(record)) ? record : undefined;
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
