import type { InkObject } from "./Object";
import { NullValue } from "./Value";

type TableMap<Entry extends InkObject> = ReadonlyMap<string, Entry>;

export function valueIn<Entry extends InkObject>(map: TableMap<Entry>, key: string): Entry | undefined {
  const entry = map.get(key);
  return entry instanceof NullValue ? undefined : entry;
}

export const holdsValue = (map: TableMap<InkObject>, key: string): boolean => valueIn(map, key) !== undefined;

export const entriesOf = <Entry extends InkObject>(map: TableMap<Entry>): [string, Entry][] =>
  [...map].filter(([, entry]) => !(entry instanceof NullValue));

export const keysOf = (map: TableMap<InkObject>): string[] => entriesOf(map).map(([key]) => key);

export function sizeOf(map: TableMap<InkObject>): number {
  let size = 0;
  for (const entry of map.values()) if (!(entry instanceof NullValue)) size += 1;
  return size;
}

export function numberedItems<Entry extends InkObject>(map: TableMap<Entry>): Entry[] {
  const items: Entry[] = [];
  for (let item = valueIn(map, "1"); item !== undefined; item = valueIn(map, String(items.length + 1))) items.push(item);
  return items;
}

export function isList(map: TableMap<InkObject>): boolean {
  const size = sizeOf(map);
  for (let i = 1; i <= size; i += 1) if (!holdsValue(map, String(i))) return false;
  return size > 0;
}
