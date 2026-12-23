import { Location, Position } from "../luau/Location";
import type { Scope } from "../luau/Scope";
import { Props, Property, TableIndexer, Type, TypeFun, TypeLevel, TypePackVar } from "../luau/Type";

const EQUIVALENT_TYPE_KINDS: ReadonlySet<string> = new Set([
  "PrimitiveType",
  "SingletonType",
  "FunctionType",
  "TableType",
  "MetatableType",
  "AnyType",
  "UnionType",
  "IntersectionType",
  "UnknownType",
  "NeverType",
  "NegationType",
  "NoRefineType",
  "GenericType",
  "GenericTypePack",
  "TypePack",
  "VariadicTypePack",
]);

const ALLOWED_PROTOTYPES: readonly object[] = [
  Object.prototype,
  Location.prototype,
  Position.prototype,
  TypeFun.prototype,
  TypeLevel.prototype,
  Property.prototype,
  TableIndexer.prototype,
];

function enqueueMaps(left: Map<unknown, unknown>, right: Map<unknown, unknown>, queue: [unknown, unknown][]): boolean {
  if (left.size !== right.size) return false;
  const entries = [...right];
  let i = 0;
  for (const [key, value] of left) {
    if (key !== entries[i]![0]) return false;
    queue.push([value, entries[i++]![1]]);
  }
  return true;
}

function compareTypeNodes(
  left: Type | TypePackVar,
  right: unknown,
  forward: Map<Type | TypePackVar, Type | TypePackVar>,
  reverse: Map<Type | TypePackVar, Type | TypePackVar>,
  queue: [unknown, unknown][],
): boolean {
  if (!(right instanceof left.constructor)) return false;
  const other = right as Type | TypePackVar;
  const prior = forward.get(left);
  if (prior) return prior === other;
  if (reverse.has(other)) return false;
  forward.set(left, other);
  reverse.set(other, left);
  if (left === other) return true;
  if (left.ty.kind !== other.ty.kind || left.persistent !== other.persistent) return false;
  if (!EQUIVALENT_TYPE_KINDS.has(left.ty.kind)) return false;
  if (left instanceof Type && other instanceof Type) queue.push([left.documentationSymbol, other.documentationSymbol]);
  queue.push([left.ty, other.ty]);
  return true;
}

function compareRecords(left: object, right: object, queue: [unknown, unknown][]): boolean {
  if (!ALLOWED_PROTOTYPES.includes(Object.getPrototypeOf(left))) return false;
  const l = left as Record<string, unknown>;
  const r = right as Record<string, unknown>;
  const generic = l["kind"] === "GenericType" || l["kind"] === "GenericTypePack";
  const keys = Object.keys(l).filter((key) => !(generic && key === "index")).sort();
  const otherKeys = Object.keys(r).filter((key) => !(generic && key === "index")).sort();
  if (keys.length !== otherKeys.length) return false;
  for (let j = 0; j < keys.length; j++) {
    const key = keys[j]!;
    if (key !== otherKeys[j]) return false;
    queue.push([l[key], r[key]]);
  }
  return true;
}

function compareObjects(left: unknown, right: unknown, queue: [unknown, unknown][]): boolean {
  if (left === right) return true;
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") return false;
  if (Object.getPrototypeOf(left) !== Object.getPrototypeOf(right)) return false;
  if (left instanceof Props && right instanceof Props) {
    queue.push([left.entries(), right.entries()]);
    return true;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) return false;
    for (let j = 0; j < left.length; j++) queue.push([left[j], right[j]]);
    return true;
  }
  return compareRecords(left, right, queue);
}

export function equivalentExports(a: Scope, b: Scope): boolean {
  if (a.parent !== b.parent) return false;
  const queue: [unknown, unknown][] = [];
  const forward = new Map<Type | TypePackVar, Type | TypePackVar>();
  const reverse = new Map<Type | TypePackVar, Type | TypePackVar>();
  if (!enqueueMaps(a.bindings, b.bindings, queue) || !enqueueMaps(a.privateTypeBindings, b.privateTypeBindings, queue)) return false;
  for (let i = 0; i < queue.length; i++) {
    if (queue.length > 100000) return false;
    const [left, right] = queue[i]!;
    const ok = left instanceof Type || left instanceof TypePackVar
      ? compareTypeNodes(left, right, forward, reverse, queue)
      : compareObjects(left, right, queue);
    if (!ok) return false;
  }
  const pairs = [...forward].sort(([left], [right]) => left.serial - right.serial);
  for (let i = 1; i < pairs.length; i++) if (pairs[i - 1]![1].serial >= pairs[i]![1].serial) return false;
  return true;
}
