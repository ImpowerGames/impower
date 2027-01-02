import type { ProgramTable } from "../program/ProgramTable";
import type { InkObject } from "./Object";
import {
  type AbstractValue,
  ObjectValue,
  Value,
  VariablePointerValue,
} from "./Value";
import { PartMark, PartsValue } from "./PartsValue";
import type {
  DeclaredGlobals,
  SnapshotBarrier,
} from "./VariablesState";
import type { ProgramRoot } from "../program/ProgramRoot";
import { countIdOf } from "../program/ProgramSymbols";
import type {
  PlacedPositional,
  PositionCopy,
  PositionalCopy,
  ProgramStoryState,
} from "./ProgramStoryState";

export interface ContentWatch {
  changing(value: ObjectValue | VariablePointerValue): void;
}

export class ProgramSnapshots {
  contentWatch: ContentWatch | null = null;

  protected _tables = new WeakMap<ObjectValue, TableCopy>();
  protected _writtenTables = new Set<ObjectValue>();
  protected _agedTables: WeakRef<ObjectValue>[] = [];
  protected _cells = new WeakMap<VariablePointerValue, CellCopy>();
  protected _writtenCells = new Set<VariablePointerValue>();
  protected _agedCells: WeakRef<VariablePointerValue>[] = [];
  protected _nextId = 0;
  protected _targets = new WeakMap<ProgramSnapshot, BridgeTarget>();

  bridgeable: (snapshot: ProgramSnapshot) => boolean = () => true;

  readonly stats = {
    keyframes: 0,
    deltas: 0,
    restores: 0,
    counts: 0,
    globals: 0,
    tables: 0,
    cells: 0,
    pristineTables: 0,
    pristineCells: 0,
    frames: 0,
    outputs: 0,
    wholeRestores: 0,
    restoredKeys: 0,
    walked: 0,
  };

  protected _identities = new WeakMap<object, number>();
  protected _nextIdentity = 0;

  identityOf(obj: object): number {
    let id = this._identities.get(obj);
    if (id === undefined) {
      id = this._nextIdentity++;
      this._identities.set(obj, id);
    }
    return id;
  }

  nextId(): number {
    return this._nextId++;
  }

  keepTable(table: ObjectValue): void {
    if (!this._tables.has(table)) {
      this._tables.set(table, copyTable(table));
      this._writtenTables.add(table);
      if (this._writtenTables.size >= AGE_AT) {
        this._agedTables = aged(this._writtenTables, this._agedTables);
      }
      this.stats.pristineTables += 1;
    }
  }

  keepCell(cell: VariablePointerValue): void {
    if (!this._cells.has(cell)) {
      this._cells.set(cell, copyCell(cell));
      this._writtenCells.add(cell);
      if (this._writtenCells.size >= AGE_AT) {
        this._agedCells = aged(this._writtenCells, this._agedCells);
      }
      this.stats.pristineCells += 1;
    }
  }

  pristineTable(table: ObjectValue): TableCopy | undefined {
    return this._tables.get(table);
  }

  pristineCell(cell: VariablePointerValue): CellCopy | undefined {
    return this._cells.get(cell);
  }

  linkTo(snapshot: ProgramSnapshot, keys: Keys): BridgeLink {
    let target = this._targets.get(snapshot);
    if (!target) {
      target = { snapshot, keys: new WeakMap() };
      this._targets.set(snapshot, target);
    }
    const link = { target };
    target.keys.set(link, keys);
    return link;
  }

  unbridgeTo(snapshot: ProgramSnapshot): void {
    const target = this._targets.get(snapshot);
    if (target) {
      target.snapshot = null;
      target.keys = new WeakMap();
      this._targets.delete(snapshot);
    }
  }

  writtenTables(): ObjectValue[] {
    const out = [...this._writtenTables];
    this._agedTables = live(this._agedTables, out);
    return out;
  }

  writtenCells(): VariablePointerValue[] {
    const out = [...this._writtenCells];
    this._agedCells = live(this._agedCells, out);
    return out;
  }
}

const AGE_AT = 1024;

const aged = <T extends object>(written: Set<T>, refs: WeakRef<T>[]): WeakRef<T>[] => {
  const kept = refs.filter((ref) => ref.deref() !== undefined);
  for (const value of written) {
    kept.push(new WeakRef(value));
  }
  written.clear();
  return kept;
};

const live = <T extends object>(refs: readonly WeakRef<T>[], out: T[]): WeakRef<T>[] => {
  const kept: WeakRef<T>[] = [];
  for (const ref of refs) {
    const value = ref.deref();
    if (value) {
      out.push(value);
      kept.push(ref);
    }
  }
  return kept;
};

export interface TableCopy {
  readonly entries: ReadonlyMap<string, AbstractValue> | null;
  readonly metatable: ObjectValue | null;
  readonly frozen: boolean;
  readonly capacity: number | undefined;
  readonly boundary: number | undefined;
}

export interface CellCopy {
  readonly closed: boolean;
  readonly value: InkObject | null;
  readonly contextIndex: number;
  readonly scopeIndex: number;
}

export const copyTable = (table: ObjectValue): TableCopy => {
  const map = table.value as (Map<string, AbstractValue> & Hints) | null;
  return {
    entries: map ? new Map(map) : null,
    metatable: table.metatable,
    frozen: table.isFrozen,
    capacity: map?.__luauCapacity,
    boundary: map?.__luauBoundary,
  };
};

interface Hints {
  __luauCapacity?: number;
  __luauBoundary?: number;
}

export const putTable = (table: ObjectValue, copy: TableCopy): void => {
  const map = table.value as (Map<string, AbstractValue> & Hints) | null;
  if (map && copy.entries) {
    map.clear();
    for (const [key, value] of copy.entries) {
      map.set(key, value);
    }
    if (copy.capacity === undefined) delete map.__luauCapacity;
    else map.__luauCapacity = copy.capacity;
    if (copy.boundary === undefined) delete map.__luauBoundary;
    else map.__luauBoundary = copy.boundary;
  }
  table.metatable = copy.metatable;
  table.RestoreFrozen(copy.frozen);
};

export const copyCell = (cell: VariablePointerValue): CellCopy => ({
  closed: cell.isClosed,
  value: cell.isClosed ? cell.closedValue : null,
  contextIndex: cell.contextIndex,
  scopeIndex: cell.scopeIndex,
});

export const putCell = (cell: VariablePointerValue, copy: CellCopy): void => {
  if (copy.closed) {
    cell.closedValue = copy.value;
  } else {
    cell.Reopen();
  }
  cell.contextIndex = copy.contextIndex;
  cell.scopeIndex = copy.scopeIndex;
};

export interface UnreachedCopies {
  readonly tables: WeakMap<ObjectValue, TableCopy>;
  readonly cells: WeakMap<VariablePointerValue, CellCopy>;
}

export interface ProgramSnapshot {
  readonly id: number;
  readonly snapshots: ProgramSnapshots;
  readonly parent: ProgramSnapshot | null;
  readonly keyframe: ProgramSnapshot;
  readonly depth: number;
  readonly reached: WeakSet<object> | null;
  readonly unreached: UnreachedCopies | null;
  readonly link: BridgeLink | null;
  readonly table: ProgramTable;
  readonly generation: number;
  readonly engine: object;
  readonly declared: DeclaredGlobals;
  readonly positional: PositionalCopy;
  readonly visits: Uint32Array | null;
  readonly turns: Int32Array | null;
  readonly countIds: Int32Array | null;
  readonly countVisits: Uint32Array | null;
  readonly countTurns: Int32Array | null;
  readonly globals: ReadonlyMap<string, InkObject | undefined>;
  readonly tables: ReadonlyMap<ObjectValue, TableCopy>;
  readonly cells: ReadonlyMap<VariablePointerValue, CellCopy>;
  beat?: { flags: number; readonly decisions: number[] };
  afterChoice?: { readonly menu: ProgramSnapshot; readonly address: number };
}

export class SnapshotTracker implements SnapshotBarrier {
  base: ProgramSnapshot | null = null;
  readonly tables = new Set<ObjectValue>();
  readonly cells = new Set<VariablePointerValue>();
  readonly globals = new Set<string>();
  readonly counts = new Set<number>();

  protected _fresh = new WeakSet<ObjectValue>();

  constructor(readonly snapshots: ProgramSnapshots) {}

  made(table: ObjectValue): void {
    this._fresh.add(table);
  }

  table(table: ObjectValue): void {
    this.snapshots.contentWatch?.changing(table);
    if (!this.isFresh(table)) {
      this.snapshots.keepTable(table);
    }
    this.tables.add(table);
  }

  prepare(table: ObjectValue): void {
    this.snapshots.contentWatch?.changing(table);
    if (!this.isFresh(table)) {
      this.snapshots.keepTable(table);
    }
  }

  isFresh(table: ObjectValue): boolean {
    return this._fresh.has(table);
  }

  global(name: string): void {
    this.globals.add(name);
  }

  readonly cell = (cell: VariablePointerValue): void => {
    this.snapshots.contentWatch?.changing(cell);
    this.snapshots.keepCell(cell);
    this.cells.add(cell);
  };

  count(id: number): void {
    this.counts.add(id);
  }

  reset(base: ProgramSnapshot | null): void {
    if (base === null) {
      this.snapshots.contentWatch = null;
    }
    this.base = base;
    this.tables.clear();
    this.cells.clear();
    this.globals.clear();
    this.counts.clear();
    this._fresh = new WeakSet();
  }
}

export const MAX_DELTA_DEPTH = 64;

export const MAX_BRIDGED_KEYFRAMES = 8;

export const captureSnapshot = (
  state: ProgramStoryState,
  tracker: SnapshotTracker,
  engine: object,
  keyframe = false,
): ProgramSnapshot => {
  const snapshots = tracker.snapshots;
  const stats = snapshots.stats;
  const parent = tracker.base;
  const whole =
    keyframe || parent === null || parent.depth >= MAX_DELTA_DEPTH;
  const positional = state.copyPositional();
  stats.frames += positional.frames;
  stats.outputs += positional.output.length;
  const root = state.root;
  const continued =
    parent !== null && sameRun(parent, engine, root.generation);
  let snapshot: ProgramSnapshot;
  if (whole) {
    const globals = new Map<string, InkObject | undefined>(
      state.variablesState.globalEntries,
    );
    const reached = reachedFrom(
      state.variablesState.globalEntries.values(),
      positional,
      liveContent,
      liveClosedValue,
    );
    stats.walked += reached.tables.size + reached.cells.size;
    const tables = new Map<ObjectValue, TableCopy>();
    for (const table of reached.tables) {
      if (snapshots.pristineTable(table) || tracker.tables.has(table)) {
        tables.set(table, copyTable(table));
      }
    }
    const cells = new Map<VariablePointerValue, CellCopy>();
    for (const cell of reached.cells) {
      if (snapshots.pristineCell(cell)) cells.set(cell, copyCell(cell));
    }
    const before = parent ? viewChain(parent) : null;
    const unreached: UnreachedCopies = { tables: new WeakMap(), cells: new WeakMap() };
    for (const table of snapshots.writtenTables()) {
      if (!reached.tables.has(table)) {
        const kept =
          before && !tracker.tables.has(table)
            ? tableIn(before, table, snapshots)
            : undefined;
        unreached.tables.set(table, kept ?? copyTable(table));
      }
    }
    for (const cell of snapshots.writtenCells()) {
      if (!reached.cells.has(cell)) {
        const kept =
          before && !tracker.cells.has(cell)
            ? cellIn(before, cell, snapshots)
            : undefined;
        unreached.cells.set(cell, kept ?? copyCell(cell));
      }
    }
    const reachedSet = weakSetOf(reached);
    stats.keyframes += 1;
    stats.counts += state.visits.length;
    stats.globals += globals.size;
    stats.tables += tables.size;
    stats.cells += cells.size;
    const self: { -readonly [K in keyof ProgramSnapshot]: ProgramSnapshot[K] } = {
      id: snapshots.nextId(),
      snapshots,
      parent: null,
      keyframe: null!,
      depth: 0,
      reached: reachedSet,
      unreached,
      link:
        parent && continued && snapshots.bridgeable(parent)
          ? snapshots.linkTo(parent, {
              counts: new Set(tracker.counts),
              globals: new Set(tracker.globals),
              tables: new Set(tracker.tables),
              cells: new Set(tracker.cells),
            })
          : null,
      table: root.table,
      generation: root.generation,
      engine,
      declared: state.variablesState.Declared,
      positional,
      visits: state.visits.slice(),
      turns: state.turns.slice(),
      countIds: null,
      countVisits: null,
      countTurns: null,
      globals,
      tables,
      cells,
    };
    self.keyframe = self;
    snapshot = self;
    if (parent && continued && !keyframe) {
      keepDigestOrigin(snapshot, parent, tracker);
    }
    unbridgeBeyond(snapshot);
  } else {
    const live = state.variablesState.globalEntries;
    let ids: Int32Array | null = null;
    let countVisits: Uint32Array | null = null;
    let countTurns: Int32Array | null = null;
    let globals: Map<string, InkObject | undefined>;
    if (continued) {
      const changed = Int32Array.from(tracker.counts);
      const visits = new Uint32Array(changed.length);
      const turns = new Int32Array(changed.length);
      changed.forEach((id, i) => {
        visits[i] = state.visits[id] ?? 0;
        turns[i] = state.turns[id] ?? NEVER_VISITED;
      });
      ids = changed;
      countVisits = visits;
      countTurns = turns;
      globals = new Map();
      for (const name of tracker.globals) {
        globals.set(name, live.get(name));
      }
    } else {
      globals = new Map(live);
    }
    const tables = new Map<ObjectValue, TableCopy>();
    for (const table of tracker.tables) {
      tables.set(table, copyTable(table));
    }
    const cells = new Map<VariablePointerValue, CellCopy>();
    for (const cell of tracker.cells) {
      cells.set(cell, copyCell(cell));
    }
    stats.deltas += 1;
    stats.counts += ids ? ids.length : state.visits.length;
    stats.globals += globals.size;
    stats.tables += tables.size;
    stats.cells += cells.size;
    snapshot = {
      id: snapshots.nextId(),
      snapshots,
      parent,
      keyframe: parent!.keyframe,
      depth: parent!.depth + 1,
      reached: null,
      unreached: null,
      link: null,
      table: root.table,
      generation: root.generation,
      engine,
      declared: state.variablesState.Declared,
      positional,
      visits: continued ? null : state.visits.slice(),
      turns: continued ? null : state.turns.slice(),
      countIds: ids,
      countVisits,
      countTurns,
      globals,
      tables,
      cells,
    };
  }
  tracker.reset(snapshot);
  return snapshot;
};

interface Reached {
  tables: Set<ObjectValue>;
  cells: Set<VariablePointerValue>;
}

interface TableContent {
  readonly entries: Iterable<unknown>;
  readonly metatable: ObjectValue | null;
}

const liveContent = (table: ObjectValue): TableContent => ({
  entries: table.value?.values() ?? [],
  metatable: table.metatable,
});

const liveClosedValue = (cell: VariablePointerValue): unknown =>
  cell.isClosed ? cell.closedValue : null;

const weakSetOf = (reached: Reached): WeakSet<object> => {
  const set = new WeakSet<object>();
  reached.tables.forEach((table) => set.add(table));
  reached.cells.forEach((cell) => set.add(cell));
  return set;
};

const reachedFrom = (
  globals: Iterable<unknown>,
  positional: PositionalCopy,
  contentOf: (table: ObjectValue) => TableContent,
  closedValueOf: (cell: VariablePointerValue) => unknown,
): Reached => {
  const tables = new Set<ObjectValue>();
  const cells = new Set<VariablePointerValue>();
  const pending: unknown[] = [];
  const visit = (value: unknown) => {
    if (value instanceof ObjectValue) {
      if (!tables.has(value)) {
        tables.add(value);
        pending.push(value);
      }
    } else if (value instanceof VariablePointerValue) {
      if (!cells.has(value)) {
        cells.add(value);
        visit(closedValueOf(value));
      }
    } else if (value && Array.isArray((value as { values?: unknown }).values)) {
      for (const inner of (value as { values: unknown[] }).values) visit(inner);
    }
  };
  for (const value of globals) visit(value);
  positional.evaluationStack.forEach(visit);
  positional.output.forEach(visit);
  positional.carried?.output.forEach(visit);
  const thread = (copy: PositionalCopy["threads"][number]) => {
    for (const element of copy.elements) {
      for (const scope of element.scopes) {
        for (const value of scope.values()) visit(value);
      }
      element.open.forEach(visit);
      element.borrowed.forEach(visit);
    }
  };
  positional.threads.forEach(thread);
  for (const choice of positional.choices) thread(choice.thread);
  while (pending.length > 0) {
    const content = contentOf(pending.pop() as ObjectValue);
    for (const value of content.entries) visit(value);
    visit(content.metatable);
  }
  return { tables, cells };
};

const reachedAtSnapshot = new WeakMap<ProgramSnapshot, WeakSet<object>>();

const reachedAt = (snapshot: ProgramSnapshot): WeakSet<object> => {
  if (snapshot.reached) {
    return snapshot.reached;
  }
  let reached = reachedAtSnapshot.get(snapshot);
  if (!reached) {
    const chain = viewChain(snapshot);
    const snapshots = snapshot.snapshots;
    reached = weakSetOf(
      reachedFrom(
        snapshot.globals.values(),
        snapshot.positional,
        (table) => {
          const copy = tableIn(chain, table, snapshots);
          return copy
            ? { entries: copy.entries?.values() ?? [], metatable: copy.metatable }
            : liveContent(table);
        },
        (cell) => {
          const copy = cellIn(chain, cell, snapshots);
          return copy ? (copy.closed ? copy.value : null) : liveClosedValue(cell);
        },
      ),
    );
    reachedAtSnapshot.set(snapshot, reached);
  }
  return reached;
};

export const NEVER_VISITED = -0x80000000;

const sameRun = (snapshot: ProgramSnapshot, engine: object, generation: number): boolean =>
  snapshot.engine === engine && snapshot.generation === generation;

const holdsAllCountsAndGlobals = (snapshot: ProgramSnapshot): boolean => snapshot.visits !== null;

export const chainOf = (snapshot: ProgramSnapshot): ProgramSnapshot[] => {
  const chain: ProgramSnapshot[] = [];
  for (let at: ProgramSnapshot | null = snapshot; at; at = at.parent) {
    chain.push(at);
    if (at === snapshot.keyframe) {
      break;
    }
  }
  return chain.reverse();
};

export interface KeyedState {
  visits: Uint32Array;
  turns: Int32Array;
  globals: Map<string, InkObject>;
  tables: Map<ObjectValue, TableCopy>;
  cells: Map<VariablePointerValue, CellCopy>;
}

export const keyedStateOf = (snapshot: ProgramSnapshot): KeyedState => {
  const chain = chainOf(snapshot);
  const from = chain.findLastIndex(holdsAllCountsAndGlobals);
  const base = chain[from]!;
  let size = base.visits!.length;
  for (let i = from + 1; i < chain.length; i += 1) {
    chain[i]!.countIds!.forEach((id) => {
      size = Math.max(size, id + 1);
    });
  }
  const visits = new Uint32Array(size);
  visits.set(base.visits!);
  const turns = new Int32Array(size).fill(NEVER_VISITED);
  turns.set(base.turns!);
  const globals = new Map<string, InkObject>();
  const tables = new Map<ObjectValue, TableCopy>();
  const cells = new Map<VariablePointerValue, CellCopy>();
  chain.forEach((at, i) => {
    if (i >= from) {
      at.countIds?.forEach((id, j) => {
        visits[id] = at.countVisits![j]!;
        turns[id] = at.countTurns![j]!;
      });
      for (const [name, value] of at.globals) {
        if (value === undefined) globals.delete(name);
        else globals.set(name, value);
      }
    }
    for (const [table, copy] of at.tables) tables.set(table, copy);
    for (const [cell, copy] of at.cells) cells.set(cell, copy);
  });
  return { visits, turns, globals, tables, cells };
};

export const restoreSnapshot = (
  state: ProgramStoryState,
  tracker: SnapshotTracker,
  engine: object,
  snapshot: ProgramSnapshot,
  translate?: (snapshot: ProgramSnapshot) => PlacedPositional | undefined,
): boolean => {
  if (snapshot.snapshots !== tracker.snapshots) {
    return false;
  }
  const placed: PlacedPositional | undefined =
    state.placePositional(snapshot.positional) ?? translate?.(snapshot);
  if (!placed) {
    return false;
  }
  const snapshots = tracker.snapshots;
  snapshots.stats.restores += 1;
  snapshots.contentWatch = null;
  const keys =
    snapshot.engine === engine && snapshot.generation === state.root.generation
      ? keysBetween(tracker, snapshot)
      : null;
  if (keys) {
    restoreKeys(state, snapshots, snapshot, keys);
    state.installPositional(placed);
    tracker.reset(snapshot);
    return true;
  }
  snapshots.stats.wholeRestores += 1;
  const keyed = keyedStateOf(snapshot);
  for (const table of snapshots.writtenTables()) {
    const copy =
      keyed.tables.get(table) ??
      snapshot.keyframe.unreached!.tables.get(table) ??
      snapshots.pristineTable(table);
    if (copy) putTable(table, copy);
  }
  for (const cell of snapshots.writtenCells()) {
    const copy =
      keyed.cells.get(cell) ??
      snapshot.keyframe.unreached!.cells.get(cell) ??
      snapshots.pristineCell(cell);
    if (copy) putCell(cell, copy);
  }
  const variables = state.variablesState;
  if (snapshot.engine !== engine) {
    for (const name of variables.constantNames) {
      const value = variables.DefaultGlobal(name);
      if (value !== undefined) keyed.globals.set(name, value);
    }
  }
  variables.RestoreGlobals(keyed.globals);
  const root = state.root;
  if (snapshot.generation === root.generation) {
    state.visits = keyed.visits;
    state.turns = keyed.turns;
  } else {
    const counts = remapCounts(keyed, snapshot, root);
    state.visits = counts.visits;
    state.turns = counts.turns;
  }
  state.installPositional(placed);
  tracker.reset(snapshot);
  return true;
};

const viewChain = (snapshot: ProgramSnapshot): ProgramSnapshot[] =>
  chainOf(snapshot).reverse();

const countIn = (chain: readonly ProgramSnapshot[], id: number): [number, number] => {
  for (const at of chain) {
    if (holdsAllCountsAndGlobals(at)) {
      return [at.visits![id] ?? 0, at.turns![id] ?? NEVER_VISITED];
    }
    const i = at.countIds!.indexOf(id);
    if (i >= 0) {
      return [at.countVisits![i]!, at.countTurns![i]!];
    }
  }
  return [0, NEVER_VISITED];
};

const globalIn = (
  chain: readonly ProgramSnapshot[],
  name: string,
): InkObject | undefined => {
  for (const at of chain) {
    if (holdsAllCountsAndGlobals(at) || at.globals.has(name)) return at.globals.get(name);
  }
  return undefined;
};

const tableIn = (
  chain: readonly ProgramSnapshot[],
  table: ObjectValue,
  snapshots: ProgramSnapshots,
): TableCopy | undefined => {
  for (const at of chain) {
    const copy = at.tables.get(table);
    if (copy) return copy;
  }
  return (
    chain[chain.length - 1]!.unreached!.tables.get(table) ??
    snapshots.pristineTable(table)
  );
};

const cellIn = (
  chain: readonly ProgramSnapshot[],
  cell: VariablePointerValue,
  snapshots: ProgramSnapshots,
): CellCopy | undefined => {
  for (const at of chain) {
    const copy = at.cells.get(cell);
    if (copy) return copy;
  }
  return (
    chain[chain.length - 1]!.unreached!.cells.get(cell) ??
    snapshots.pristineCell(cell)
  );
};

interface Keys {
  counts: Set<number>;
  globals: Set<string>;
  tables: Set<ObjectValue>;
  cells: Set<VariablePointerValue>;
}

const keysOf = (deltas: readonly ProgramSnapshot[], into?: Keys): Keys => {
  const keys = into ?? {
    counts: new Set<number>(),
    globals: new Set<string>(),
    tables: new Set<ObjectValue>(),
    cells: new Set<VariablePointerValue>(),
  };
  for (const delta of deltas) {
    delta.countIds?.forEach((id) => keys.counts.add(id));
    for (const name of delta.globals.keys()) keys.globals.add(name);
    for (const table of delta.tables.keys()) keys.tables.add(table);
    for (const cell of delta.cells.keys()) keys.cells.add(cell);
  }
  return keys;
};

const keysBetween = (tracker: SnapshotTracker, snapshot: ProgramSnapshot): Keys | null => {
  if (!tracker.base) {
    return null;
  }
  const sides = [tracker.base, snapshot].map((start) => ({
    at: start as ProgramSnapshot | null,
    steps: [] as ProgramSnapshot[],
    seen: new Map<ProgramSnapshot, number>(),
  }));
  let meet: { side: number; other: number } | null = null;
  while (!meet && (sides[0]!.at || sides[1]!.at)) {
    for (let s = 0; s < 2 && !meet; s += 1) {
      const side = sides[s]!;
      const at = side.at;
      if (!at) continue;
      const other = sides[1 - s]!.seen.get(at);
      if (other !== undefined) {
        meet = { side: s, other };
        break;
      }
      side.seen.set(at, side.steps.length);
      side.steps.push(at);
      side.at = stepBefore(at);
    }
  }
  if (!meet) {
    return null;
  }
  const keys = keysOf([]);
  const self = sides[meet.side]!.steps;
  const other = sides[1 - meet.side]!.steps.slice(0, meet.other);
  for (const at of [...self, ...other]) {
    addKeys(keys, at.keyframe === at ? bridgeOf(at.link) : keysOf([at]));
  }
  for (const id of tracker.counts) keys.counts.add(id);
  for (const name of tracker.globals) keys.globals.add(name);
  for (const table of tracker.tables) keys.tables.add(table);
  for (const cell of tracker.cells) keys.cells.add(cell);
  return keys;
};

const stepBefore = (snapshot: ProgramSnapshot): ProgramSnapshot | null => {
  const before =
    snapshot.keyframe === snapshot ? (snapshot.link?.target.snapshot ?? null) : snapshot.parent;
  return before && sameRun(before, snapshot.engine, snapshot.generation) ? before : null;
};

export interface BridgeTarget {
  snapshot: ProgramSnapshot | null;
  keys: WeakMap<BridgeLink, Keys>;
}

export interface BridgeLink {
  target: BridgeTarget;
}

const CUT: BridgeTarget = { snapshot: null, keys: new WeakMap() };

const bridgeOf = (link: BridgeLink | null): Keys | null =>
  link ? (link.target.keys.get(link) ?? null) : null;

const cut = (link: BridgeLink): void => {
  link.target.keys.delete(link);
  link.target = CUT;
};

const unbridgeBeyond = (keyframe: ProgramSnapshot): void => {
  let at = keyframe;
  for (let hops = 0; at.link?.target.snapshot; hops += 1) {
    if (hops === MAX_BRIDGED_KEYFRAMES) {
      cut(at.link);
      return;
    }
    at = at.link.target.snapshot.keyframe;
  }
};

const addKeys = (into: Keys, keys: Keys | null): void => {
  if (!keys) return;
  for (const id of keys.counts) into.counts.add(id);
  for (const name of keys.globals) into.globals.add(name);
  for (const table of keys.tables) into.tables.add(table);
  for (const cell of keys.cells) into.cells.add(cell);
};

const restoreKeys = (
  state: ProgramStoryState,
  snapshots: ProgramSnapshots,
  snapshot: ProgramSnapshot,
  keys: Keys,
): void => {
  const chain = viewChain(snapshot);
  for (const id of keys.counts) {
    const [visits, turn] = countIn(chain, id);
    state.SetCount(id, visits, turn);
  }
  const variables = state.variablesState;
  for (const name of keys.globals) {
    variables.RestoreGlobal(name, globalIn(chain, name));
  }
  for (const table of keys.tables) {
    const copy = tableIn(chain, table, snapshots);
    if (copy) putTable(table, copy);
  }
  for (const cell of keys.cells) {
    const copy = cellIn(chain, cell, snapshots);
    if (copy) putCell(cell, copy);
  }
  snapshots.stats.restoredKeys +=
    keys.counts.size + keys.globals.size + keys.tables.size + keys.cells.size;
};

const remapCounts = (
  keyed: KeyedState,
  snapshot: ProgramSnapshot,
  root: ProgramRoot,
): { visits: Uint32Array; turns: Int32Array } => {
  const symbolOf: number[] = [];
  snapshot.table.countIds.forEach((id, symbol) => {
    if (id >= 0) symbolOf[id] = symbol;
  });
  const size = Math.max(root.table.counted, 16);
  const visits = new Uint32Array(size);
  const turns = new Int32Array(size).fill(NEVER_VISITED);
  keyed.visits.forEach((value, id) => {
    const turn = keyed.turns[id]!;
    if (value === 0 && turn === NEVER_VISITED) return;
    const symbol = symbolOf[id];
    const now =
      symbol === undefined ? undefined : root.symbolFrom(symbol, snapshot.generation);
    const to = now === undefined ? -1 : countIdOf(root.table, now);
    if (to >= 0 && to < size) {
      visits[to] = value;
      turns[to] = turn;
    }
  });
  return { visits, turns };
};

interface DigestOrigin {
  readonly snapshot: ProgramSnapshot;
  readonly changed: Keys;
}

const digestOrigins = new WeakMap<ProgramSnapshot, DigestOrigin>();

const digested = new WeakSet<ProgramSnapshot>();

const digestOriginOf = (base: ProgramSnapshot): DigestOrigin => {
  let origin = digestOrigins.get(base);
  if (!origin) {
    origin = { snapshot: base, changed: keysOf([]) };
    digestOrigins.set(base, origin);
  }
  return origin;
};

const keepDigestOrigin = (
  keyframe: ProgramSnapshot,
  parent: ProgramSnapshot,
  since: Keys,
): void => {
  if (!digested.has(parent)) {
    return;
  }
  const chain = chainOf(parent);
  const from = chain.findLastIndex(holdsAllCountsAndGlobals);
  const origin = digestOriginOf(chain[from]!);
  const changed = keysOf([]);
  addKeys(changed, origin.changed);
  keysOf(chain.slice(from + 1), changed);
  addKeys(changed, since);
  digestOrigins.set(keyframe, { snapshot: origin.snapshot, changed });
};

export const programSnapshotDigest = (
  snapshot: ProgramSnapshot,
  readsCount: (countId: number) => boolean = () => true,
): string => {
  const out = new DigestStream();
  const snapshots = snapshot.snapshots;
  const chain = viewChain(snapshot);
  const held = chain.find(holdsAllCountsAndGlobals)!;
  digested.add(snapshot);
  const origin = digestOriginOf(held);
  const base = origin.snapshot;
  const atBase = viewChain(base);
  const stable = reachedAt(base);
  const values = new ValueHasher(snapshots, stable, chain);
  out.add(`k${base.id}`);
  const p = snapshot.positional;
  const position = (at: PositionCopy | null) =>
    out.add(at ? `${at.chunk}:${at.entry}:${at.offset}:${at.sequence}` : "-");
  const list = (objects: readonly InkObject[]) => {
    out.add(`[${objects.length}`);
    for (const obj of objects) out.add(values.hash(obj));
  };
  const thread = (t: PositionalCopy["threads"][number]) => {
    out.add("t");
    position(t.resume?.position ?? null);
    out.add(`${t.resume?.previousFlow ?? ""}`);
    for (const e of t.elements) {
      out.add(`e${e.type}:${e.inExpression}:${e.height}:${e.start}`);
      if (e.frame) {
        position(e.frame.returnTo);
        out.add(`f${e.frame.symbol}`);
      }
      for (const scope of e.scopes) {
        out.add(`s${scope.size}`);
        for (const [name, value] of scope) {
          out.add(name);
          out.add(values.hash(value));
        }
      }
      for (const cell of e.open) out.add(`o${values.hash(cell)}`);
      for (const cell of e.borrowed) out.add(`b${values.hash(cell)}`);
    }
  };
  position(p.position);
  list(p.evaluationStack);
  list(p.output);
  out.add(
    `${p.lineEndPending}:${p.lineJoinable}:${p.outputCut}:${p.didSafeExit}:${p.turn}:${p.seed}:${p.previousRandom}:${p.previousFlow}`,
  );
  if (p.carried) {
    out.add(`c${p.carried.lineEndPending}`);
    list(p.carried.output);
  }
  p.threads.forEach(thread);
  for (const choice of p.choices) {
    out.add(JSON.stringify(choice.parts));
    out.add(`${choice.tags?.length ?? -1}`);
    for (const tag of choice.tags ?? []) out.add(tag);
    out.add(`${choice.sourcePath}`);
    out.add(`${choice.isInvisibleDefault}:${choice.previousFlow}`);
    position(choice.target);
    thread(choice.thread);
  }
  const ordered = chainOf(snapshot);
  const keys = keysOf([]);
  addKeys(keys, origin.changed);
  keysOf(ordered.slice(ordered.indexOf(held) + 1), keys);
  for (const id of [...keys.counts].filter(readsCount).sort((a, b) => a - b)) {
    const [visits, turn] = countIn(chain, id);
    if (
      visits !== (base.visits![id] ?? 0) ||
      turn !== (base.turns![id] ?? NEVER_VISITED)
    ) {
      out.add(`#${id}:${visits}:${turn}`);
    }
  }
  const same = (a: InkObject | null | undefined, b: InkObject | null | undefined) =>
    sameValue(a, b, snapshots, stable, chain);
  for (const name of [...keys.globals].sort()) {
    const now = globalIn(chain, name);
    const then = base.globals.get(name);
    if (!same(now, then)) {
      out.add(`g${name}=${values.hash(now)}`);
    }
  }
  const byIdentity = <T extends object>(objects: Iterable<T>): T[] =>
    [...objects]
      .filter((obj) => stable.has(obj))
      .map((obj) => [snapshots.identityOf(obj), obj] as const)
      .sort((a, b) => a[0] - b[0])
      .map(([, obj]) => obj);
  for (const table of byIdentity(keys.tables)) {
    const now = tableIn(chain, table, snapshots);
    const then = tableIn(atBase, table, snapshots);
    if (now && (!then || !sameTable(now, then, same))) {
      out.add(`t${snapshots.identityOf(table)}=${values.copy(now)}`);
    }
  }
  for (const cell of byIdentity(keys.cells)) {
    const now = cellIn(chain, cell, snapshots);
    const then = cellIn(atBase, cell, snapshots);
    if (
      now &&
      (!then || now.closed !== then.closed || !same(now.value, then.value))
    ) {
      out.add(
        `c${snapshots.identityOf(cell)}=${now.closed}:${values.hash(now.value)}`,
      );
    }
  }
  return out.digest();
};

const sameValue = (
  a: InkObject | null | undefined,
  b: InkObject | null | undefined,
  snapshots: ProgramSnapshots,
  stable: WeakSet<object>,
  chain: readonly ProgramSnapshot[],
): boolean =>
  a === b ||
  new ValueHasher(snapshots, stable, chain).hash(a) ===
    new ValueHasher(snapshots, stable, chain).hash(b);

const sameTable = (
  a: TableCopy,
  b: TableCopy,
  same: (a: InkObject | null | undefined, b: InkObject | null | undefined) => boolean,
): boolean => {
  if (
    a.metatable !== b.metatable ||
    a.frozen !== b.frozen ||
    a.capacity !== b.capacity ||
    a.boundary !== b.boundary ||
    (a.entries?.size ?? -1) !== (b.entries?.size ?? -1)
  ) {
    return false;
  }
  if (!a.entries || !b.entries) {
    return true;
  }
  const other = b.entries.entries();
  for (const [key, value] of a.entries) {
    const [otherKey, otherValue] = other.next().value!;
    if (key !== otherKey || !same(value, otherValue)) {
      return false;
    }
  }
  return true;
};

class ValueHasher {
  protected _seen = new Map<object, string>();
  protected _next = 0;

  constructor(
    protected _snapshots: ProgramSnapshots,
    protected _stable: WeakSet<object> | null,
    protected _chain: readonly ProgramSnapshot[],
  ) {}

  hash(obj: InkObject | null | undefined): string {
    if (obj === null || obj === undefined) {
      return "nil";
    }
    if (obj instanceof ObjectValue || obj instanceof VariablePointerValue) {
      if (this._stable?.has(obj)) {
        return `#${this._snapshots.identityOf(obj)}`;
      }
      const seen = this._seen.get(obj);
      if (seen !== undefined) {
        return seen;
      }
      const ref = `@${this._next++}`;
      this._seen.set(obj, ref);
      let hash: string;
      if (obj instanceof ObjectValue) {
        hash = this.copy(
          tableIn(this._chain, obj, this._snapshots) ?? copyTable(obj),
        );
      } else {
        const cell = cellIn(this._chain, obj, this._snapshots) ?? copyCell(obj);
        hash = cell.closed
          ? `C(${this.hash(cell.value)})`
          : `V(${obj.variableName}:${cell.contextIndex}:${cell.scopeIndex})`;
      }
      return `${ref}=${hash}`;
    }
    const multi = obj as { values?: unknown };
    if (Array.isArray(multi.values)) {
      const parts = (multi.values as InkObject[]).map((v) => this.hash(v));
      return `M${parts.length}(${parts.map((h) => `${h.length}:${h}`).join("")})`;
    }
    const text =
      obj instanceof PartsValue
        ? JSON.stringify(obj.parts)
        : obj instanceof PartMark
          ? JSON.stringify(obj.mark)
          : obj instanceof Value && Object.is(obj.value, -0)
            ? "-0"
            : String(obj);
    return `${obj.constructor.name}:${text.length}:${text}`;
  }

  copy(copy: TableCopy): string {
    const out = new DigestStream();
    out.add(`T${copy.frozen}:${copy.capacity}:${copy.boundary}`);
    for (const [key, value] of copy.entries ?? []) {
      out.add(key);
      out.add(this.hash(value));
    }
    out.add(`m${this.hash(copy.metatable)}`);
    return out.digest();
  }
}

class DigestStream {
  protected _h1 = 0xdeadbeef;
  protected _h2 = 0x41c6ce57;

  add(text: string): void {
    let h1 = Math.imul(this._h1 ^ text.length, 2654435761);
    let h2 = Math.imul(this._h2 ^ text.length, 1597334677);
    for (let i = 0; i < text.length; i += 1) {
      const ch = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    this._h1 = Math.imul(h1 ^ 0x1f, 2654435761);
    this._h2 = Math.imul(h2 ^ 0x1f, 1597334677);
  }

  digest(): string {
    let h1 = this._h1;
    let h2 = this._h2;
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
    h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
    h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }
}
