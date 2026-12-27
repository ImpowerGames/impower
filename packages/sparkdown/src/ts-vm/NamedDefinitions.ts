import { DEFINE_MARKER, DEFINE_PARENT_MARKER } from "./typeFields";
import { ObjectValue, StringValue, type AbstractValue } from "./Value";

const keyOf = (kind: string, name: string): string => `${kind}.${name}`;

const nameFields = (kind: string, name: string): Map<string, AbstractValue> =>
  new Map([
    ["$type", new StringValue(kind)],
    ["$name", new StringValue(name)],
  ]);

export const namingTable = (kind: string, name: string): ObjectValue => new ObjectValue(nameFields(kind, name));

export class NamedDefinitions {
  protected _awaited: Map<string, ObjectValue> | null = null;
  protected _completions: (() => void)[] = [];

  begin(): void {
    this._awaited = new Map();
    this._completions = [];
  }

  atEnd(complete: () => void): void {
    if (this._awaited) this._completions.push(complete);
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
    for (const table of this._awaited?.values() ?? []) table.metatable = null;
    this._awaited = null;
    for (const complete of this._completions.splice(0)) complete();
  }
}
