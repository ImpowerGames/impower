import type { FieldSources, FieldValue, FieldOperation, FieldSetValue } from "@impower/sparkdown/src/compiler/utils/definitionFieldSources";

export type DraftValues = Record<string, FieldSetValue | readonly Readonly<Record<string, unknown>>[] | undefined>;

export interface DefinitionChange {
  label: string;
  operations: FieldOperation[];
  values: DraftValues;
}

type Table = Record<string, unknown>;

const isTable = (value: unknown): value is Table =>
  value != null && typeof value === "object" && !Array.isArray(value);

const isIndex = (key: string) => /^\d+$/.test(key);

export const valueAt = (table: unknown, path: string): unknown => {
  if (!path) return table;
  let value = table;
  for (const key of path.split(".")) {
    if (Array.isArray(value) && isIndex(key)) {
      value = value[Number(key)];
      continue;
    }
    if (!isTable(value)) return undefined;
    value = value[key];
  }
  return value;
};

export function fieldSetValue(value: unknown): FieldSetValue | undefined {
  if (typeof value === "number" || typeof value === "string" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    const items = value.map(fieldSetValue);
    return items.every((item) => item !== undefined) ? items as FieldSetValue[] : undefined;
  }
  if (!isTable(value)) return undefined;
  return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => {
    const written = key.startsWith("$") ? undefined : fieldSetValue(item);
    return written === undefined ? [] : [[key, written]];
  }));
}

const clone = <T>(value: T): T => (value === undefined ? value : structuredClone(value));

export function applyDefinitionValues(resolved: Table, inherited: Table | undefined, values: DraftValues): Table {
  let result = clone(resolved);
  for (const [path, value] of Object.entries(values)) {
    const next = value === undefined ? clone(valueAt(inherited, path)) : value;
    if (!path) {
      if (isTable(next)) result = { ...clone(next), ...(result["$type"] ? { $type: result["$type"] } : {}), ...(result["$name"] ? { $name: result["$name"] } : {}) };
      continue;
    }
    if (next === undefined) continue;
    const keys = path.split(".");
    let table = result;
    for (const key of keys.slice(0, -1)) {
      if (!isTable(table[key]) && !Array.isArray(table[key])) table[key] = {};
      table = table[key] as Table;
    }
    table[keys[keys.length - 1]!] = clone(next);
  }
  return result;
}

export const fieldTitle = (path: string) => path.split(".").map((part) => part.replaceAll("_", " ")).join(" ");

export function setField(path: string, value: FieldValue, step?: number): DefinitionChange {
  return {
    label: `Change ${fieldTitle(path)}`,
    operations: [{ kind: "set", path: path.split("."), value, ...(step ? { step } : {}) }],
    values: { [path]: value },
  };
}

export function resetField(path: string, wholeLabel = "Reset all fields"): DefinitionChange {
  return {
    label: path ? `Reset ${fieldTitle(path)}` : wholeLabel,
    operations: [{ kind: "reset", path: path ? path.split(".") : [] }],
    values: { [path]: undefined },
  };
}

const childrenOf = (fields: FieldSources, path: string) =>
  Object.keys(fields).filter((key) => key.startsWith(`${path}.`) && !key.includes(".", path.length + 1));

function writtenValue(fields: FieldSources, path: string): FieldSetValue | undefined {
  const source = fields[path];
  if (source?.kind === "literal") return source.value;
  if (source?.kind === "list") {
    const items = childrenOf(fields, path).map((key) => writtenValue(fields, key));
    return items.every((item) => item !== undefined) ? items as FieldSetValue[] : undefined;
  }
  if (source?.kind !== "table") return undefined;
  const children = childrenOf(fields, path);
  if (!children.length) return {};
  const entries = children
    .map((key) => [key.slice(path.length + 1), writtenValue(fields, key)] as const)
    .filter((entry): entry is readonly [string, FieldSetValue] => entry[1] !== undefined);
  return entries.length ? Object.fromEntries(entries) : undefined;
}

export function removedValues(fields: FieldSources | undefined, group: string): DraftValues {
  if (!fields) return {};
  return Object.fromEntries(childrenOf(fields, group)
    .filter((path) => path !== `${group}.on`)
    .map((path) => [path, writtenValue(fields, path)] as const)
    .filter((entry) => entry[1] !== undefined));
}

