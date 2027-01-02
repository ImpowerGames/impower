import { tableFromPairs } from "../evaluation";
import type { InkObject } from "../Object";
import { blockFields, continues, definitionNamedBy, fieldChanges, fieldOf, instanceOrigin, isInStyle, namesDefinition } from "../definitionBlocks";
import { entriesOf, isList, numberedItems } from "../tableEntries";
import { changedDefinitionOf, DEFINE_MARKER, DEFINE_PARENT_MARKER, definitionNameField, isDefinitionField, metaText } from "../typeFields";
import type { VmContext } from "../VmContext";
import { canonicalParts, deepFreeze, type StoryPart } from "../../display/storyParts";
import { PartsValue } from "../PartsValue";
import { stdLibMarkerMapName } from "../StdLibMarker";
import {
  AbstractValue,
  BoolValue,
  FloatValue,
  IntValue,
  MultiValue,
  NullValue,
  ObjectValue,
  StringValue,
  SymbolValue,
  Value as StoryValue,
} from "../Value";
import type { Argument, Scalar, Value, ValueMap, ValueRef } from "../../vm";
import type { StoryFunction, StoryRefs } from "./StoryRefs";

const KEYED_BY_REFERENCE = /^__(tableid:\d+|stdlibfn:.+)$/;

export const isKeyedByReference = (key: string): boolean => KEYED_BY_REFERENCE.test(key);

const isClosure = (map: Map<string, unknown>): boolean =>
  map.get("__closure_fn") instanceof SymbolValue &&
  map.get("__closure_upvals") instanceof ObjectValue &&
  map.get("__closure_user_arity") instanceof IntValue;

export const isStoryFunction = (value: unknown): value is StoryFunction =>
  value instanceof SymbolValue ||
  (value instanceof ObjectValue &&
    value.value !== null &&
    (isClosure(value.value) || stdLibMarkerMapName(value.value) !== null));

export const isStoryTable = (value: unknown): value is ObjectValue =>
  value instanceof ObjectValue && value.value !== null && !isStoryFunction(value);

const single = (value: InkObject | null | undefined): InkObject | null | undefined =>
  value instanceof MultiValue ? (value.values[0] ?? null) : value;

export const scalarOf = (value: InkObject | null | undefined): Scalar | undefined => {
  const one = single(value);
  if (one == null || one instanceof NullValue || !(one instanceof StoryValue)) {
    return one == null || one instanceof NullValue ? null : undefined;
  }
  if (
    one instanceof BoolValue ||
    one instanceof IntValue ||
    one instanceof FloatValue ||
    one instanceof StringValue
  ) {
    return one.value;
  }
  return undefined;
};

const copyName = (definition: ObjectValue): ValueMap =>
  Object.fromEntries(["$type", "$name"].map((field) => [field, scalarOf(definitionNameField(definition, field)) ?? null]));

const copyOrigin = (origin: ObjectValue): ValueMap => {
  const [name, type] = [metaText(origin, DEFINE_MARKER), metaText(origin, DEFINE_PARENT_MARKER)];
  return type === null ? { $type: name, $name: null } : { $type: type, $name: name };
};

const isWithinStyle = (path: ReadonlySet<ObjectValue>): boolean => {
  const nearest = [...path].reverse().find((table) => isInStyle(table) || namesDefinition(table));
  return nearest !== undefined && isInStyle(nearest);
};

const isMap = (value: Value | undefined): value is ValueMap => typeof value === "object" && value !== null && !Array.isArray(value);

const copyChanges = (record: ObjectValue, source: ObjectValue, changes: ObjectValue | null, within: Set<ObjectValue>): ValueMap => {
  const path = new Set(within).add(record);
  const fields: [string, Value][] = [];
  for (const [key, { value, isWritten, within }] of fieldChanges(record, source, changes)) {
    if (isKeyedByReference(key)) continue;
    if (within && !path.has(within.record)) {
      const nested = copyChanges(within.record, within.source, within.changes, path);
      if (isWritten || Object.keys(nested).length > 0) fields.push([key, nested]);
      continue;
    }
    const field = copyEntry(record, key, value, path);
    if (field !== undefined) fields.push([key, field]);
  }
  return Object.fromEntries(fields);
};

const copyEntry = (
  holder: ObjectValue,
  key: string,
  value: InkObject | undefined,
  path: Set<ObjectValue>,
  above: ObjectValue | null = null,
): Value | undefined => {
  const one = single(value);
  if (isDefinitionField(holder, one, key)) return copyName(one);
  if (!(one instanceof ObjectValue)) return copyOutOrUndefined(one, path);
  if (path.has(one)) return undefined;
  const held = above ? fieldOf(above, key) : undefined;
  if (continues(one, held)) return copyChanges(one, held, null, path);
  const definition = definitionNamedBy(one);
  if (definition && definition !== one) {
    return { ...copyName(definition), ...copyChanges(one, definition, changedDefinitionOf(one)?.changes ?? null, path) };
  }
  const copy = copyOutOrUndefined(one, path);
  const origin = instanceOrigin(one);
  return origin && isMap(copy) && isWithinStyle(path) ? { ...copyOrigin(origin), ...copy } : copy;
};

const copyMap = (
  table: ObjectValue,
  path: Set<ObjectValue>,
  keep: (field: InkObject, key: string) => boolean,
  entries: ReadonlyMap<string, InkObject>,
  above: ObjectValue | null = null,
): ValueMap => {
  const fields: [string, Value][] = [];
  for (const [key, value] of entries) {
    if (isKeyedByReference(key) || !keep(value, key)) {
      continue;
    }
    const field = copyEntry(table, key, value, path, above);
    if (field !== undefined) {
      fields.push([key, field]);
    }
  }
  return Object.fromEntries(fields);
};

const copyTable = (table: ObjectValue, within: Set<ObjectValue>): Value => {
  const map = blockFields(table);
  const path = new Set(within).add(table);
  if (isList(map)) {
    return numberedItems(map).map((item, i) => copyEntry(table, String(i + 1), item, path) ?? null);
  }
  return copyMap(table, path, () => true, new Map(entriesOf(map)));
};

export const copyFields = (
  table: ObjectValue,
  keep: (field: InkObject, key: string) => boolean,
  entries: ReadonlyMap<string, InkObject> = table.value!,
  above: ObjectValue | null = null,
): ValueMap => copyMap(table, new Set([table]), keep, entries, above);

export const copyParts = (runs: readonly StoryPart[]): StoryPart[] => JSON.parse(JSON.stringify(runs)) as StoryPart[];

const copyOutOrUndefined = (
  value: InkObject | null | undefined,
  within: Set<ObjectValue>,
): Value | undefined => {
  const one = single(value);
  if (isStoryTable(one)) {
    return copyTable(one, within);
  }
  if (one instanceof PartsValue) {
    return copyParts(one.parts) as unknown as Value;
  }
  return scalarOf(one);
};

export const copyOut = (value: InkObject | null | undefined): Value =>
  copyOutOrUndefined(value, new Set()) ?? null;

export type NamesFlow = (value: SymbolValue) => boolean;

const flowText = (one: InkObject | null | undefined, namesFlow: NamesFlow): string | null =>
  one instanceof SymbolValue && namesFlow(one) ? `-> ${one.valueObject}` : null;

export const copyReturned = (value: InkObject | null | undefined, namesFlow: NamesFlow): Value => {
  const one = single(value);
  return flowText(one, namesFlow) ?? copyOut(one);
};

export const copyIn = (value: Value, context: VmContext): AbstractValue => {
  if (value === null) {
    return new NullValue();
  }
  if (Array.isArray(value)) {
    const pairs: AbstractValue[] = [];
    value.forEach((item, i) => {
      if (item !== null) {
        pairs.push(new IntValue(i + 1), copyIn(item, context));
      }
    });
    return tableFromPairs(context, pairs, 0);
  }
  if (typeof value === "object") {
    const pairs: AbstractValue[] = [];
    for (const [key, item] of Object.entries(value as ValueMap)) {
      if (item !== null) {
        pairs.push(new StringValue(key), copyIn(item, context));
      }
    }
    return tableFromPairs(context, pairs, 0);
  }
  return StoryValue.Create(value) as AbstractValue;
};

export const refOut = (value: InkObject | null | undefined, refs: StoryRefs): ValueRef => {
  const one = single(value);
  if (isStoryFunction(one)) {
    return { kind: "function", function: refs.functionId(one) };
  }
  if (isStoryTable(one)) {
    return { kind: "table", table: refs.tableId(one) };
  }
  if (one instanceof PartsValue) {
    return { kind: "text", text: copyParts(one.parts) };
  }
  return { kind: "value", value: scalarOf(one) ?? null };
};

export const refReturned = (
  value: InkObject | null | undefined,
  refs: StoryRefs,
  namesFlow: NamesFlow,
): ValueRef => {
  const one = single(value);
  const text = flowText(one, namesFlow);
  return text !== null ? { kind: "value", value: text } : refOut(one, refs);
};

export interface RefTargets {
  table(id: number): ObjectValue | null;
  storyFunction(id: number): StoryFunction | null;
}

export const argumentIn = (
  argument: Argument,
  targets: RefTargets,
  context: VmContext,
): AbstractValue | null => {
  switch (argument.kind) {
    case "value":
      return copyIn(argument.value, context);
    case "text": {
      const parts = canonicalParts(argument.text);
      return parts ? new PartsValue(deepFreeze(parts)) : null;
    }
    case "table":
      return targets.table(argument.table);
    case "function":
      return targets.storyFunction(argument.function);
  }
};

export const keyText = (key: string | number): string =>
  typeof key === "string" ? key : String(StoryValue.Create(key));
