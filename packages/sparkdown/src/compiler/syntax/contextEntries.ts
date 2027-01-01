import { hashText } from "../../morph/hash";
import { setStructField } from "../../program/StructDefinition";

export const CONTEXT_ENTRY_READER = Symbol("contextEntryReader");

export const getContextEntry = (
  context: { [type: string]: { [name: string]: any } } | undefined,
  type: string,
  name: string,
): any => {
  if (!context) return undefined;
  const reader = (context as any)[CONTEXT_ENTRY_READER] as
    | ((type: string, name: string) => any)
    | undefined;
  if (reader) return reader(type, name);
  if (!Object.hasOwn(context, type)) return undefined;
  const table = context[type];
  return table && Object.hasOwn(table, name) ? table[name] : undefined;
};

export const ensureTable = (
  context: { [type: string]: { [name: string]: any } },
  type: string,
): { [name: string]: any } => {
  if (!Object.hasOwn(context, type) || !context[type]) setStructField(context, type, {});
  return context[type]!;
};

export const setContextEntry = (
  context: { [type: string]: { [name: string]: any } },
  type: string,
  name: string,
  value: any,
): void => {
  Object.defineProperty(ensureTable(context, type), name, {
    value, enumerable: true, configurable: true, writable: true,
  });
};

type Context = { [type: string]: { [name: string]: any } };

export interface ContextReads {
  listed: boolean;
  types: Set<string>;
  tables: Set<string>;
  entries: Map<string, Set<string>>;
}

export const recordContextReads = <T extends Context>(
  context: T,
): { view: T; reads: ContextReads } => {
  const reads: ContextReads = {
    listed: false,
    types: new Set(),
    tables: new Set(),
    entries: new Map(),
  };
  const namesRead = (type: string): Set<string> => {
    let names = reads.entries.get(type);
    if (!names) {
      names = new Set();
      reads.entries.set(type, names);
    }
    return names;
  };
  const readEntry = (type: string, name: string): any => {
    reads.types.add(type);
    namesRead(type).add(name);
    if (!Object.hasOwn(context, type)) return undefined;
    const table = context[type];
    return table && Object.hasOwn(table, name) ? table[name] : undefined;
  };
  const tableView = (type: string, table: object): object => {
    const read = namesRead(type);
    return new Proxy(table, {
      get(target, name) {
        if (typeof name === "string") read.add(name);
        return (target as any)[name];
      },
      has(target, name) {
        if (typeof name === "string") read.add(name);
        return name in target;
      },
      getOwnPropertyDescriptor(target, name) {
        if (typeof name === "string") read.add(name);
        return Reflect.getOwnPropertyDescriptor(target, name);
      },
      ownKeys(target) {
        reads.tables.add(type);
        return Reflect.ownKeys(target);
      },
    });
  };
  const views = new Map<string, { table: unknown; view: unknown }>();
  const viewOf = (target: Context, type: string): unknown => {
    const table = Object.hasOwn(target, type) ? target[type] : undefined;
    const known = views.get(type);
    if (known && known.table === table) return known.view;
    reads.types.add(type);
    const view = table && typeof table === "object" ? tableView(type, table) : (target as any)[type];
    views.set(type, { table, view });
    return view;
  };
  const view = new Proxy(context, {
    get(target, type) {
      if (type === CONTEXT_ENTRY_READER) return readEntry;
      return typeof type === "string" ? viewOf(target, type) : (target as any)[type];
    },
    has(target, type) {
      if (typeof type === "string") reads.types.add(type);
      return type in target;
    },
    getOwnPropertyDescriptor(target, type) {
      if (typeof type === "string") reads.types.add(type);
      return Reflect.getOwnPropertyDescriptor(target, type);
    },
    ownKeys(target) {
      reads.listed = true;
      return Reflect.ownKeys(target);
    },
  });
  return { view, reads };
};

const ownTable = (context: Context, type: string): Context[string] | undefined =>
  Object.hasOwn(context, type) ? context[type] : undefined;

const isTable = (table: unknown): table is Record<string, unknown> => !!table && typeof table === "object";

export const holdContextReads = (context: Context, reads: ContextReads): ((other: Context) => boolean) => {
  const kindIn = (from: Context, type: string) => {
    const table: unknown = ownTable(from, type);
    return isTable(table) ? "table" : table;
  };
  const rowsIn = (from: Context, type: string): [string, unknown][] => Object.entries(ownTable(from, type) ?? {});
  const entryIn = (from: Context, type: string, name: string): unknown => {
    const table: unknown = ownTable(from, type);
    return isTable(table) && Object.hasOwn(table, name) ? table[name] : undefined;
  };
  const listed = reads.listed ? Object.keys(context) : undefined;
  const kinds = [...reads.types].map((type) => ({ type, kind: kindIn(context, type) }));
  const tables = [...reads.tables].map((type) => ({ type, rows: rowsIn(context, type) }));
  const entries = [...reads.entries].flatMap(([type, names]) =>
    reads.tables.has(type) ? [] : [...names].map((name) => ({ type, name, value: entryIn(context, type, name) })),
  );
  const listsAlike = (other: Context) => {
    if (!listed) return true;
    const types = Object.keys(other);
    return types.length === listed.length && listed.every((type, at) => types[at] === type);
  };
  return (other) =>
    listsAlike(other) &&
    kinds.every(({ type, kind }) => kindIn(other, type) === kind) &&
    entries.every(({ type, name, value }) => entryIn(other, type, name) === value) &&
    tables.every(({ type, rows }) => {
      const now = rowsIn(other, type);
      return now.length === rows.length && rows.every(([name, value], at) => now[at]![0] === name && now[at]![1] === value);
    });
};

const entryHashes = new WeakMap<object, string>();
let unhashable = 0;

const TAG_KEY = /^\$+(?:undefined|number|bigint|map|set)$/;

const escapeTagKeys = (value: object): object =>
  Object.fromEntries(Object.entries(value).map(([key, inner]) => [TAG_KEY.test(key) ? `$${key}` : key, inner]));

function tagged(this: unknown, key: string, value: unknown): unknown {
  const original = (this as Record<string, unknown>)[key];
  if (original === undefined) return { $undefined: true };
  if (typeof original === "number" && !Number.isFinite(original)) return { $number: String(original) };
  if (typeof original === "bigint") return { $bigint: String(original) };
  if (original instanceof Map) return { $map: [...original] };
  if (original instanceof Set) return { $set: [...original] };
  if (typeof original === "function") throw new Error("A function holds no value to compare");
  if (typeof original === "symbol") throw new Error("A symbol holds no value to compare");
  if (value !== original) throw new Error("A value with its own JSON form holds no value to compare");
  if (original !== null && typeof original === "object" && !Array.isArray(original)) {
    const prototype = Object.getPrototypeOf(original);
    if (prototype !== Object.prototype && prototype !== null) throw new Error("An instance holds no value to compare");
    if (Object.keys(original).some((name) => TAG_KEY.test(name))) return escapeTagKeys(original);
  }
  return value;
}

const valueHash = (value: unknown): string => {
  if (value === null || typeof value !== "object") {
    if (typeof value === "function") return "f";
    try {
      return `v${JSON.stringify(value, tagged)}`;
    } catch {
      return `x${(unhashable += 1)}`;
    }
  }
  const known = entryHashes.get(value);
  if (known !== undefined) return known;
  let hash: string;
  try {
    hash = `h${hashText(JSON.stringify(value, tagged))}`;
  } catch {
    hash = `x${(unhashable += 1)}`;
  }
  entryHashes.set(value, hash);
  return hash;
};

export const sameContextEntry = (a: unknown, b: unknown): boolean =>
  a === b || (a !== null && b !== null && typeof a === "object" && typeof b === "object" && valueHash(a) === valueHash(b));

const ownValueHash = (table: unknown, name: string): string =>
  table && typeof table === "object" && Object.hasOwn(table, name)
    ? valueHash((table as Record<string, unknown>)[name])
    : "-";

export const contextReadsFingerprint = (
  context: Context,
  reads: ContextReads,
): string => {
  const parts: string[] = [];
  if (reads.listed) {
    parts.push(`L${Object.keys(context).join("\u0001")}`);
  }
  const tableOf = (type: string) => ownTable(context, type);
  for (const type of [...reads.types].sort()) {
    const table = tableOf(type);
    parts.push(
      `T${type}\u0001${table === undefined ? "-" : table && typeof table === "object" ? "o" : valueHash(table)}`,
    );
  }
  for (const type of [...reads.tables].sort()) {
    const table = tableOf(type);
    const rows = [`W${type}`];
    if (table && typeof table === "object") {
      for (const name of Object.keys(table)) {
        rows.push(`${name}\u0002${ownValueHash(table, name)}`);
      }
    }
    parts.push(rows.join("\u0001"));
  }
  for (const type of [...reads.entries.keys()].sort()) {
    if (reads.tables.has(type)) continue;
    const table = tableOf(type);
    const rows = [`E${type}`];
    for (const name of [...reads.entries.get(type)!].sort()) {
      rows.push(`${name}\u0002${ownValueHash(table, name)}`);
    }
    parts.push(rows.join("\u0001"));
  }
  return hashText(parts.join("\u0000"));
};

export type VariableLiteral = string | number | boolean;

export type VariableLiterals = ReadonlyMap<string, VariableLiteral | null>;

export type VariableLookup = (name: string) => VariableLiteral | null | undefined;

export const GIVEN_TABLE = "\u0000table";

export interface VariableFields {
  [key: string]: string | VariableFields;
}

export interface DefineVariables {
  type: string;
  name: string;
  fields: VariableFields;
}

export class ContextVariable {
  constructor(readonly name: string) {}
}

export class UnreadValue {}

export const UNREAD_VALUE = new UnreadValue();

export class ResolvedContextValue {
  constructor(
    readonly value: unknown,
    readonly isRead: () => boolean,
  ) {}
}

const readCopies = new WeakMap<object, { conditions: readonly ResolvedContextValue[]; copy: object }>();

function copyAsRead(value: unknown, conditions: ResolvedContextValue[]): unknown {
  if (value instanceof ResolvedContextValue) {
    conditions.push(value);
    return value.value;
  }
  if (!value || typeof value !== "object" || value instanceof ContextVariable || value instanceof UnreadValue) {
    return value;
  }
  const found = conditions.length;
  if (Array.isArray(value)) {
    const items = value.map((item) => copyAsRead(item, conditions));
    return conditions.length > found ? items : value;
  }
  const fields: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) setStructField(fields, key, copyAsRead(field, conditions));
  return conditions.length > found ? fields : value;
}

export function withReadValues<T extends object>(value: T): T {
  let held = readCopies.get(value);
  if (!held) {
    const conditions: ResolvedContextValue[] = [];
    held = { copy: copyAsRead(value, conditions) as object, conditions };
    readCopies.set(value, held);
  }
  return held.conditions.every((condition) => condition.isRead()) ? (held.copy as T) : value;
}

export function resolveContextVariables(value: unknown, lookup: VariableLookup, unread: Record<string, unknown> = {}): unknown {
  if (value instanceof ContextVariable) return lookup(value.name) ?? undefined;
  if (value instanceof ResolvedContextValue) return value.isRead() ? value.value : undefined;
  if (value instanceof UnreadValue) return undefined;
  if (Array.isArray(value)) {
    const items = value.map((item) => resolveContextVariables(item, lookup));
    return items.includes(undefined) ? undefined : items;
  }
  if (!value || typeof value !== "object") return value;
  const fields: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    const unreadWithin: Record<string, unknown> = {};
    const resolved = resolveContextVariables(field, lookup, unreadWithin);
    if (resolved !== undefined) setStructField(fields, key, resolved);
    if (resolved === undefined) setStructField(unread, key, true);
    else if (Object.keys(unreadWithin).length > 0) setStructField(unread, key, unreadWithin);
  }
  return fields;
}

const holdingVariables = new WeakMap<object, boolean>();

export function holdsContextVariable(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  if (value instanceof ContextVariable || value instanceof ResolvedContextValue || value instanceof UnreadValue) {
    return true;
  }
  let holds = holdingVariables.get(value);
  if (holds === undefined) {
    holds = Object.values(value).some(holdsContextVariable);
    holdingVariables.set(value, holds);
  }
  return holds;
}

export function resolveVariableFields(fields: VariableFields, lookup: VariableLookup): Record<string, unknown> | null {
  let resolved: Record<string, unknown> | null = null;
  for (const [key, field] of Object.entries(fields)) {
    if (key === GIVEN_TABLE) continue;
    const value = typeof field === "string" ? lookup(field) : resolveVariableFields(field, lookup);
    if (value === null || value === undefined) continue;
    setStructField((resolved ??= {}), key, value);
  }
  return resolved;
}

export function withResolvedFields(struct: unknown, resolved: Record<string, unknown>): Record<string, unknown> {
  const base = struct && typeof struct === "object" && !Array.isArray(struct) ? (struct as Record<string, unknown>) : {};
  const merged: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(base)) setStructField(merged, key, value);
  for (const [key, value] of Object.entries(resolved)) {
    const inner = Object.hasOwn(base, key) ? base[key] : undefined;
    setStructField(
      merged,
      key,
      value && typeof value === "object" && !Array.isArray(value) ? withResolvedFields(inner, value as Record<string, unknown>) : value,
    );
  }
  return merged;
}

export function recordVariableReads(literals: VariableLiterals): {
  lookup: VariableLookup;
  reads: Map<string, VariableLiteral | null | undefined>;
} {
  const reads = new Map<string, VariableLiteral | null | undefined>();
  const lookup: VariableLookup = (name) => {
    const value = literals.get(name);
    reads.set(name, value);
    return value;
  };
  return { lookup, reads };
}

export function holdsVariableReads(
  literals: VariableLiterals,
  reads: ReadonlyMap<string, VariableLiteral | null | undefined>,
): boolean {
  for (const [name, value] of reads) {
    if (literals.get(name) !== value) return false;
  }
  return true;
}

export function normalizeKeyframes(value: unknown, emptyAsArray = false): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  if (emptyAsArray && Object.keys(value as Record<string, unknown>).length === 0) return [];
  return [value];
}

const SAFE_CSS_EASING = /^[a-zA-Z0-9_().,% \t+-]+$/;

export function isSafeCssEasing(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || !SAFE_CSS_EASING.test(trimmed)) return false;
  let depth = 0;
  for (const ch of trimmed) {
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}
