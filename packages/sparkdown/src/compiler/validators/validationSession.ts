import type { PassWorkCounter } from "../diagnostics/passWork";
import { getContextEntry, sameContextEntry } from "../syntax/contextEntries";
import {
  isInputTable,
  tableKeyId,
  type DerivedTable,
  type FactPlace,
  type GroupOutcome,
  type GroupValidator,
  type InputTable,
  type Outcome,
  type ProjectCheck,
  type ProjectInputs,
  type ProjectOutcome,
  type ProjectReadView,
  type StatementValidator,
  type Table,
} from "./contracts";

export type ValidationContext = { [type: string]: { [name: string]: any } };

export const READ_HAS = 0;
export const READ_ENTRY = 1;
export const READ_NAMES = 2;
export const READ_TYPES = 3;
export const READ_GET = 4;

export interface RecordedRead {
  readonly op: number;
  readonly type?: string;
  readonly name?: string;
  readonly table?: Table<any, any>;
  readonly key?: unknown;
  readonly value: unknown;
}

export interface TableEntry {
  readonly value: unknown;
  readonly reads: readonly RecordedRead[] | null;
  verifiedAt: number;
}

export interface NameArray {
  readonly keys: readonly string[];
  readonly array: readonly string[];
}

export interface Layer {
  tables: Map<Table<any, any>, Map<string, TableEntry>>;
  names: Map<string, NameArray>;
  types?: readonly string[];
}

export interface PlaceRead {
  readonly fact: number;
  readonly offset: number;
  readonly value: FactPlace;
}

export type Evaluation =
  | {
      kind: "validator";
      validator: StatementValidator<any, any>;
      item: unknown;
      reads: readonly RecordedRead[];
      outcomes: readonly Outcome[];
      facts: readonly (readonly [string, unknown])[];
    }
  | {
      kind: "table";
      table: DerivedTable<any, any>;
      key: unknown;
      reads: readonly RecordedRead[];
      value: unknown;
    }
  | {
      kind: "project";
      check: ProjectCheck<any>;
      key: unknown;
      reads: readonly RecordedRead[];
      outcomes: readonly ProjectOutcome[];
    }
  | {
      kind: "group";
      group: GroupValidator<any>;
      key: string;
      facts: readonly unknown[];
      reads: readonly RecordedRead[];
      places: readonly PlaceRead[];
      outcomes: readonly GroupOutcome[];
    };

export const now = () =>
  typeof performance !== "undefined" ? performance.now() : Date.now();

export const STRICT =
  typeof process !== "undefined" && !!process.env?.["VITEST"];

export const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
  }
  return value;
};

export const freezeProjectOutcome = (outcome: ProjectOutcome): void => {
  for (const [key, value] of Object.entries(outcome)) {
    if (key === "place") Object.freeze(value);
    else deepFreeze(value);
  }
  Object.freeze(outcome);
};

const sameKeys = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((key, i) => key === b[i]);

const hasOwnKey = (record: object | undefined) => {
  for (const key in record) {
    if (Object.hasOwn(record, key)) return true;
  }
  return false;
};

export const sameStructure = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every(
    (key) => Object.hasOwn(b, key) && sameStructure((a as any)[key], (b as any)[key]),
  );
};

const readKeys = new WeakMap<RecordedRead, string>();
const tableIds = new WeakMap<Table<any, any>, number>();
let nextTableId = 0;

const readKeyOf = (read: RecordedRead): string => {
  let key = readKeys.get(read);
  if (key === undefined) {
    if (read.op === READ_GET) {
      let id = tableIds.get(read.table!);
      if (id === undefined) {
        id = nextTableId;
        nextTableId += 1;
        tableIds.set(read.table!, id);
      }
      key = `${read.op}\u0000${id}\u0000${tableKeyId(read.key)}`;
    } else {
      key = `${read.op}\u0000${read.type ?? ""}\u0000${read.name ?? ""}`;
    }
    readKeys.set(read, key);
  }
  return key;
};

export class DistinctReads {
  protected readonly byKey = new Map<string, RecordedRead>();

  add(reads: readonly RecordedRead[]): void {
    for (const read of reads) {
      const key = readKeyOf(read);
      if (!this.byKey.has(key)) this.byKey.set(key, read);
    }
  }

  list(): RecordedRead[] {
    return [...this.byKey.values()];
  }
}

export const distinct = (reads: readonly RecordedRead[]): RecordedRead[] => {
  const found = new DistinctReads();
  found.add(reads);
  return found.list();
};

export interface ValidationSessionHost {
  readonly work: PassWorkCounter;
  readonly strict: boolean;
  readonly evaluations: Evaluation[];
}

export interface ValidationSessionOptions {
  readonly host: ValidationSessionHost;
  readonly revision: number;
  readonly commit: boolean;
  readonly context: ValidationContext | undefined;
  readonly authored: ValidationContext | undefined;
  readonly readInputs: () => ProjectInputs;
  readonly canonical: Layer;
  readonly overlay: Layer | undefined;
}

export class ValidationSession {
  readonly host: ValidationSessionHost;
  readonly revision: number;
  readonly commit: boolean;
  readonly context: ValidationContext | undefined;
  readonly authored: ValidationContext | undefined;
  readonly readInputs: () => ProjectInputs;
  readonly canonical: Layer;
  readonly overlay: Layer | undefined;
  readonly verified = new Set<object>();
  readonly names = new Map<string, readonly string[]>();
  types?: readonly string[];
  readonly computing = new Set<string>();
  compareMs = 0;
  comparedReads = 0;
  timing: "compare" | "compute" | undefined;
  timingSince = 0;
  protected _inputs?: ProjectInputs;
  protected _view?: ProjectReadView;

  constructor(options: ValidationSessionOptions) {
    this.host = options.host;
    this.revision = options.revision;
    this.commit = options.commit;
    this.context = options.context;
    this.authored = options.authored;
    this.readInputs = options.readInputs;
    this.canonical = options.canonical;
    this.overlay = options.overlay;
  }

  get view(): ProjectReadView {
    return (this._view ??= this.recorder([]));
  }

  get inputs(): ProjectInputs {
    return (this._inputs ??= this.readInputs());
  }

  refreshInputs(): void {
    this._inputs = undefined;
  }

  protected get writable(): Layer {
    return this.overlay ?? this.canonical;
  }

  isVerified(entry: { verifiedAt: number }): boolean {
    return this.commit
      ? entry.verifiedAt === this.revision
      : this.verified.has(entry);
  }

  markVerified(entry: { verifiedAt: number }): void {
    if (this.commit) entry.verifiedAt = this.revision;
    else this.verified.add(entry);
  }

  namesOf(type: string): readonly string[] {
    const memo = this.names.get(type);
    if (memo) return memo;
    const table =
      this.authored && Object.hasOwn(this.authored, type)
        ? this.authored[type]
        : undefined;
    const keys = Object.keys(table ?? {});
    const previous =
      this.overlay?.names.get(type) ?? this.canonical.names.get(type);
    let array: readonly string[];
    if (previous && sameKeys(previous.keys, keys)) {
      array = previous.array;
    } else {
      const sorted = [...keys].sort();
      array =
        previous && sameKeys(previous.array, sorted)
          ? previous.array
          : Object.freeze(sorted);
      this.writable.names.set(type, { keys, array });
    }
    this.names.set(type, array);
    return array;
  }

  typesNow(): readonly string[] {
    if (this.types) return this.types;
    const found = Object.keys(this.authored ?? {})
      .filter((type) => hasOwnKey(this.authored![type]))
      .sort();
    const previous = this.overlay?.types ?? this.canonical.types;
    const array =
      previous && sameKeys(previous, found) ? previous : Object.freeze(found);
    if (array !== previous) this.writable.types = array;
    this.types = array;
    return array;
  }

  answer(read: RecordedRead): unknown {
    switch (read.op) {
      case READ_HAS:
        return getContextEntry(this.context, read.type!, read.name!) !== undefined;
      case READ_ENTRY:
        return getContextEntry(this.context, read.type!, read.name!);
      case READ_NAMES:
        return this.namesOf(read.type!);
      case READ_TYPES:
        return this.typesNow();
      default:
        return this.tableValue(read.table!, read.key);
    }
  }

  time(
    mode: "compare" | "compute" | undefined,
  ): "compare" | "compute" | undefined {
    const at = now();
    if (this.timing === "compare") this.compareMs += at - this.timingSince;
    const previous = this.timing;
    this.timing = mode;
    this.timingSince = at;
    return previous;
  }

  stillValid(reads: readonly RecordedRead[]): boolean {
    if (reads.length === 0) return true;
    const previous = this.time("compare");
    try {
      for (const read of reads) {
        this.comparedReads += 1;
        const answer = this.answer(read);
        if (
          answer !== read.value &&
          !(read.op === READ_ENTRY && sameContextEntry(answer, read.value))
        ) {
          return false;
        }
      }
      return true;
    } finally {
      this.time(previous);
    }
  }

  recorder(reads: RecordedRead[]): ProjectReadView {
    return {
      has: (type, name) => {
        const value = getContextEntry(this.context, type, name) !== undefined;
        reads.push({ op: READ_HAS, type, name, value });
        return value;
      },
      entry: (type, name) => {
        const value = getContextEntry(this.context, type, name);
        reads.push({ op: READ_ENTRY, type, name, value });
        return value;
      },
      names: (type) => {
        const value = this.namesOf(type);
        reads.push({ op: READ_NAMES, type, value });
        return value;
      },
      types: () => {
        const value = this.typesNow();
        reads.push({ op: READ_TYPES, value });
        return value;
      },
      get: <Key, Value>(table: Table<Key, Value>, key: Key): Value => {
        const value = this.tableValue(table, key);
        reads.push({ op: READ_GET, table, key, value });
        return value;
      },
    };
  }

  tableValue<Key, Value>(table: Table<Key, Value>, key: Key): Value {
    const id = tableKeyId(key);
    const entry =
      this.overlay?.tables.get(table)?.get(id) ??
      this.canonical.tables.get(table)?.get(id);
    if (entry && this.isVerified(entry)) {
      return entry.value as Value;
    }
    if (isInputTable(table)) {
      return this.inputValue(table, key, id, entry);
    }
    const work = this.host.work.pass(table.name, "keys");
    if (entry && this.stillValid(entry.reads!)) {
      this.markVerified(entry);
      work.reused += 1;
      return entry.value as Value;
    }
    const cycle = `${table.name}\u0000${id}`;
    if (this.computing.has(cycle)) {
      throw new Error(`Table ${table.name} reads its own key ${id}`);
    }
    this.computing.add(cycle);
    const recorded: RecordedRead[] = [];
    let value: Value;
    const previous = this.time("compute");
    try {
      value = table.compute(key, this.recorder(recorded));
    } finally {
      this.time(previous);
      this.computing.delete(cycle);
    }
    work.evaluated += 1;
    const reads = distinct(recorded);
    if (
      entry &&
      (entry.value === value || table.equal?.(entry.value as Value, value))
    ) {
      value = entry.value as Value;
    } else if (this.host.strict) {
      deepFreeze(value);
    }
    if (this.host.strict) {
      Object.freeze(reads);
      this.host.evaluations.push({ kind: "table", table, key, reads, value });
    }
    const next: TableEntry = { value, reads, verifiedAt: -1 };
    this.markVerified(next);
    this.store(table, id, next);
    return value;
  }

  protected inputValue<Key, Value>(
    table: InputTable<Key, Value>,
    key: Key,
    id: string,
    entry: TableEntry | undefined,
  ): Value {
    const value = table.input(key, this.inputs);
    if (
      entry &&
      (entry.value === value || table.equal?.(entry.value as Value, value))
    ) {
      this.markVerified(entry);
      return entry.value as Value;
    }
    const next: TableEntry = { value, reads: null, verifiedAt: -1 };
    this.markVerified(next);
    this.store(table, id, next);
    return value;
  }

  protected store(table: Table<any, any>, id: string, entry: TableEntry): void {
    const layer = this.writable;
    let byKey = layer.tables.get(table);
    if (!byKey) {
      byKey = new Map();
      layer.tables.set(table, byKey);
    }
    byKey.set(id, entry);
  }
}

export function buildRunnerSnapshot(params: {
  revision: number;
  canonical: Layer;
  statements: ReadonlyMap<
    string,
    ReadonlyMap<
      string,
      ReadonlyMap<
        unknown,
        {
          verifiedAt: number;
          outcomes: readonly unknown[];
          reads: readonly RecordedRead[];
        }
      >
    >
  >;
  projectChecks: ReadonlyMap<
    string,
    ReadonlyMap<
      string,
      {
        verifiedAt: number;
        outcomes: readonly unknown[];
        reads: readonly RecordedRead[];
      }
    >
  >;
  groups: ReadonlyMap<
    string,
    ReadonlyMap<
      string,
      {
        verifiedAt: number;
        facts: readonly unknown[];
        outcomes: readonly unknown[];
        reads: readonly RecordedRead[];
      }
    >
  >;
}): ReadonlyMap<string, readonly unknown[]> {
  const { revision, canonical, statements, projectChecks, groups } = params;
  const leaves = new Map<string, readonly unknown[]>();
  leaves.set("revision", [revision]);
  leaves.set("types", [canonical.types]);
  for (const [type, found] of canonical.names) {
    leaves.set(`names\u0000${type}`, [found.array, found.keys]);
  }
  for (const [table, byKey] of canonical.tables) {
    for (const [id, entry] of byKey) {
      leaves.set(`table\u0000${table.name}\u0000${id}`, [
        entry,
        entry.value,
        entry.reads,
        entry.verifiedAt,
        ...(entry.reads ?? []).map((read) => read.value),
      ]);
    }
  }
  for (const [validator, byUri] of statements) {
    for (const [uri, byKey] of byUri) {
      let index = 0;
      for (const [key, entry] of byKey) {
        leaves.set(`statement\u0000${validator}\u0000${uri}\u0000${index}`, [
          key,
          entry,
          entry.verifiedAt,
          ...entry.outcomes,
          ...entry.reads.map((read) => read.value),
        ]);
        index += 1;
      }
    }
  }
  for (const [check, byKey] of projectChecks) {
    for (const [key, entry] of byKey) {
      leaves.set(`project\u0000${check}\u0000${key}`, [
        entry,
        entry.verifiedAt,
        ...entry.outcomes,
        ...entry.reads.map((read) => read.value),
      ]);
    }
  }
  for (const [group, byKey] of groups) {
    for (const [key, entry] of byKey) {
      leaves.set(`group\u0000${group}\u0000${key}`, [
        entry,
        entry.verifiedAt,
        ...entry.facts,
        ...entry.outcomes,
        ...entry.reads.map((read) => read.value),
      ]);
    }
  }
  return leaves;
}
