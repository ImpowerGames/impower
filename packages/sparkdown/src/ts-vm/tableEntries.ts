import type { InkObject } from "./Object";
import { NullValue, type AbstractValue } from "./Value";

declare const TABLE_FIELDS: unique symbol;

export interface TableFields {
  readonly [TABLE_FIELDS]: true;
}

type Entries<Entry extends InkObject> = ReadonlyMap<string, Entry>;
type TableMap<Entry extends InkObject> = Entries<Entry> | TableFields;

export const asTableFields = (entries: Entries<AbstractValue>): TableFields => entries as unknown as TableFields;

export const withClearedEntries = (fields: TableFields): Entries<AbstractValue> => fields as unknown as Entries<AbstractValue>;

const mapOf = <Entry extends InkObject>(map: TableMap<Entry>): Entries<Entry> => map as Entries<Entry>;

export function valueIn<Entry extends InkObject = AbstractValue>(map: TableMap<Entry>, key: string): Entry | undefined {
  const entry = mapOf(map).get(key);
  return entry instanceof NullValue ? undefined : entry;
}

export const holdsValue = (map: TableMap<InkObject>, key: string): boolean => valueIn(map, key) !== undefined;

export const entriesOf = <Entry extends InkObject = AbstractValue>(map: TableMap<Entry>): [string, Entry][] =>
  [...mapOf(map)].filter(([, entry]) => !(entry instanceof NullValue));

export const keysOf = (map: TableMap<InkObject>): string[] => entriesOf(map).map(([key]) => key);

export function sizeOf(map: TableMap<InkObject>): number {
  let size = 0;
  for (const entry of mapOf(map).values()) if (!(entry instanceof NullValue)) size += 1;
  return size;
}

export function numberedItems<Entry extends InkObject = AbstractValue>(map: TableMap<Entry>): Entry[] {
  const items: Entry[] = [];
  for (let item = valueIn(map, "1"); item !== undefined; item = valueIn(map, String(items.length + 1))) items.push(item);
  return items;
}

export function isList(map: TableMap<InkObject>): boolean {
  const size = sizeOf(map);
  for (let i = 1; i <= size; i += 1) if (!holdsValue(map, String(i))) return false;
  return size > 0;
}
