import { DEFINE_MARKER, DEFINE_PARENT_MARKER } from "./typeFields";
import { ObjectValue, StringValue, type AbstractValue } from "./Value";

const keyOf = (kind: string, name: string): string => `${kind}.${name}`;

const nameFields = (kind: string, name: string): Map<string, AbstractValue> =>
  new Map([
    ["$type", new StringValue(kind)],
    ["$name", new StringValue(name)],
  ]);

export const namingTable = (kind: string, name: string): ObjectValue => new ObjectValue(nameFields(kind, name));

export interface HeldChange {
  readonly stated: ObjectValue;
  readonly held: ObjectValue;
  readonly holder: ObjectValue;
  readonly field: string;
}

export interface FieldPlace {
  readonly root: ObjectValue;
  readonly path: readonly string[];
}

export class NamedDefinitions {
  protected _awaited: Map<string, ObjectValue> | null = null;
  protected _followers = new Map<ObjectValue, Set<ObjectValue>>();
  protected _updates = new Map<ObjectValue, () => void>();
  protected _written = new Set<ObjectValue>();
  protected _changes = new Map<unknown, HeldChange>();
  protected _made = new Map<ObjectValue, FieldPlace>();

  get declaring(): boolean {
    return this._awaited !== null;
  }

  changeAt(holder: ObjectValue, field: string, record: unknown): HeldChange | undefined {
    const change = this._changes.get(record);
    return change?.holder === holder && change.field === field ? change : undefined;
  }

  noteChange(record: ObjectValue, change: HeldChange): void {
    if (this.declaring) this._changes.set(record, change);
  }

  noteMade(record: ObjectValue, place: FieldPlace): void {
    if (this.declaring) this._made.set(record, place);
  }

  placeMade(record: ObjectValue): FieldPlace | undefined {
    return this._made.get(record);
  }

  release(record: ObjectValue): void {
    this._updates.delete(record);
    this._changes.delete(record);
    this._made.delete(record);
  }

  begin(): void {
    this._awaited = new Map();
    this._followers.clear();
    this._updates.clear();
    this._written.clear();
    this._changes.clear();
    this._made.clear();
  }

  follow(definition: ObjectValue, follower: ObjectValue, update: () => void): void {
    if (!this._awaited) return;
    const followers = this._followers.get(definition) ?? new Set<ObjectValue>();
    this._followers.set(definition, followers.add(follower));
    this._updates.set(follower, update);
  }

  wrote(table: ObjectValue): void {
    if (this._followers.has(table)) this._written.add(table);
  }

  settle(): void {
    for (const definition of this._written) {
      this._written.delete(definition);
      for (const follower of [...(this._followers.get(definition) ?? [])]) this._updates.get(follower)?.();
    }
  }

  named(kind: string, name: string): ObjectValue {
    const key = keyOf(kind, name);
    const known = this._awaited?.get(key);
    if (known) return known;
    const table = namingTable(kind, name);
    if (this._awaited) {
      table.metatable = new ObjectValue(
        new Map([
          [DEFINE_MARKER, new StringValue(name)],
          [DEFINE_PARENT_MARKER, new StringValue(kind)],
        ]),
      );
      this._awaited.set(key, table);
    }
    return table;
  }

  take(kind: string, name: string): ObjectValue | null {
    const key = keyOf(kind, name);
    const table = this._awaited?.get(key) ?? null;
    this._awaited?.delete(key);
    return table;
  }

  end(): void {
    for (const table of this._awaited?.values() ?? []) {
      table.metatable = null;
      this.wrote(table);
    }
    this._awaited = null;
    this.settle();
    this._followers.clear();
    this._updates.clear();
    this._changes.clear();
    this._made.clear();
  }
}
