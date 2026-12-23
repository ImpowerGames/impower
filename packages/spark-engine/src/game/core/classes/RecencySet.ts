export type RecencyEntry = string | number;

export class RecencySet implements Iterable<RecencyEntry> {
  protected _values: Set<RecencyEntry>;

  constructor(values?: Iterable<RecencyEntry>) {
    this._values = new Set(values);
  }

  static from(values: Iterable<RecencyEntry>): RecencySet {
    return new RecencySet(values);
  }

  get size(): number {
    return this._values.size;
  }

  has(value: RecencyEntry): boolean {
    return this._values.has(value);
  }

  add(value: RecencyEntry): this {
    this._values.delete(value);
    this._values.add(value);
    return this;
  }

  forEach(callback: (value: RecencyEntry) => void): void {
    this._values.forEach((value) => callback(value));
  }

  toArray(): RecencyEntry[] {
    return Array.from(this._values);
  }

  [Symbol.iterator](): IterableIterator<RecencyEntry> {
    return this._values.values();
  }
}
