import type { ObjectValue, SymbolValue } from "../../runtime/Value";
import type { FunctionId, TableId, ValueRef } from "../../vm";

export type TableMap = Map<string, unknown>;

export type StoryFunction = ObjectValue | SymbolValue;

type RefKind = "table" | "function";

interface Slot {
  readonly kind: RefKind;
  readonly ref: WeakRef<object>;
}

interface Hold {
  readonly kind: RefKind;
  readonly target: object;
  count: number;
}

let nextRefId = 1;

export class StoryRefs {
  protected _ids = new WeakMap<object, number>();
  protected _slots = new Map<number, Slot>();
  protected _tables = new WeakMap<TableMap, ObjectValue>();
  protected _holds = new Map<number, Hold>();
  protected _recent = new Set<object>();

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
    this._recent.add(target);
    const known = this._ids.get(target);
    if (known !== undefined) {
      return known;
    }
    const id = nextRefId++;
    this._ids.set(target, id);
    this._slots.set(id, { kind, ref: new WeakRef(target) });
    if (this._slots.size % 1024 === 0) {
      this.prune();
    }
    return id;
  }

  protected target(kind: RefKind, id: number): object | null {
    const held = this._holds.get(id);
    if (held) {
      return held.kind === kind ? held.target : null;
    }
    const slot = this._slots.get(id);
    return slot?.kind === kind ? (slot.ref.deref() ?? null) : null;
  }

  protected prune(): void {
    for (const [id, slot] of this._slots) {
      if (!slot.ref.deref() && !this._holds.has(id)) {
        this._slots.delete(id);
      }
    }
  }
}
