import { hashText } from "../../morph/hash";
import { CONTEXT_ENTRY_READER } from "./getContextEntry";

type Context = { [type: string]: { [name: string]: any } };

export interface ContextReads {
  listed: boolean;
  types: Set<string>;
  tables: Set<string>;
  entries: Map<string, Set<string>>;
}

export const emptyContextReads = (): ContextReads => ({
  listed: false,
  types: new Set(),
  tables: new Set(),
  entries: new Map(),
});

export const recordContextReads = <T extends Context>(
  context: T,
  reads: ContextReads = emptyContextReads(),
): { view: T; reads: ContextReads } => {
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

const entryHashes = new WeakMap<object, string>();
let unhashable = 0;

const valueHash = (value: unknown): string => {
  if (value === null || typeof value !== "object") {
    return typeof value === "function" ? "f" : `v${JSON.stringify(value) ?? "u"}`;
  }
  const known = entryHashes.get(value);
  if (known !== undefined) return known;
  let hash: string;
  try {
    hash = `h${hashText(JSON.stringify(value) ?? "u")}`;
  } catch {
    hash = `x${(unhashable += 1)}`;
  }
  entryHashes.set(value, hash);
  return hash;
};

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
  const tableOf = (type: string) =>
    Object.hasOwn(context, type) ? context[type] : undefined;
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
