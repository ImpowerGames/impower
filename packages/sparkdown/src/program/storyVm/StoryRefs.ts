import { type ObjectValue, SymbolValue } from "../../runtime/Value";
import type { FunctionId, TableId, ValueRef } from "../../vm";

export type TableMap = Map<string, unknown>;

export type StoryFunction = ObjectValue | SymbolValue;

type RefKind = "table" | "function";

interface Slot {
  readonly kind: RefKind;
  readonly target: object;
}

interface Hold extends Slot {
  count: number;
}

let nextRefId = 1;

const PRUNE_FLOOR = 1024;

export class StoryRefs {
  protected _ids = new WeakMap<object, number>();
  protected _slots = new Map<number, Slot>();
  protected _tables = new WeakMap<TableMap, ObjectValue>();
  protected _holds = new Map<number, Hold>();
  protected _recent = new Set<number>();
  protected _pruneAt = PRUNE_FLOOR;

  constructor(protected readonly reachable: () => Iterable<ObjectValue>) {}

  tableId(table: ObjectValue): TableId {
    const map = table.value as TableMap;
    this._tables.set(map, table);
    return this.idOf("table", map);
  }

  mapId(map: TableMap): TableId {
    return this.idOf("table", map);
  }

  functionId(value: StoryFunction): FunctionId {
    return this.idOf("function", value);
  }

  map(id: TableId): TableMap | null {
    return (this.target("table", id) as TableMap | null) ?? null;
  }

  table(id: TableId): ObjectValue | null {
    const map = this.map(id);
    return map ? (this._tables.get(map) ?? null) : null;
  }

  knowTable(table: ObjectValue): void {
    this._tables.set(table.value as TableMap, table);
  }

  storyFunction(id: FunctionId): StoryFunction | null {
    return (this.target("function", id) as StoryFunction | null) ?? null;
  }

  hold(ref: ValueRef): boolean {
    if (ref.kind === "value") {
      return true;
    }
    const id = ref.kind === "table" ? ref.table : ref.function;
    const target = this.target(ref.kind, id);
    if (!target) {
      return false;
    }
    const held = this._holds.get(id);
    if (held) {
      held.count += 1;
    } else {
      this._holds.set(id, { kind: ref.kind, target, count: 1 });
    }
    return true;
  }

  release(ref: ValueRef): void {
    if (ref.kind === "value") {
      return;
    }
    const id = ref.kind === "table" ? ref.table : ref.function;
    const held = this._holds.get(id);
    if (held?.kind === ref.kind) {
      held.count -= 1;
      if (held.count <= 0) {
        this._holds.delete(id);
      }
    }
  }

  forgetRecent(): void {
    this._recent.clear();
  }

  invalidate(): void {
    this._ids = new WeakMap();
    this._slots.clear();
    this._tables = new WeakMap();
    this._holds.clear();
    this._recent.clear();
  }

  protected idOf(kind: RefKind, target: object): number {
    let id = this._ids.get(target);
    if (id === undefined) {
      id = nextRefId++;
      this._ids.set(target, id);
    }
    this._recent.add(id);
    if (!this._slots.has(id)) {
      this._slots.set(id, { kind, target });
      if (this._slots.size >= this._pruneAt) {
        this.prune();
      }
    }
    return id;
  }

  protected target(kind: RefKind, id: number): object | null {
    const held = this._holds.get(id);
    if (held) {
      return held.kind === kind ? held.target : null;
    }
    const slot = this._slots.get(id);
    return slot?.kind === kind ? slot.target : null;
  }

  protected prune(): void {
    const reached = new Set<object>();
    for (const table of this.reachable()) {
      reached.add(table);
      if (table.value) {
        reached.add(table.value);
      }
    }
    for (const [id, slot] of this._slots) {
      if (
        !this._recent.has(id) &&
        !this._holds.has(id) &&
        !reached.has(slot.target) &&
        !(slot.target instanceof SymbolValue)
      ) {
        this._slots.delete(id);
      }
    }
    this._pruneAt = Math.max(PRUNE_FLOOR, this._slots.size * 2);
  }
}
