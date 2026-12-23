import { BoolValue, NullValue, ObjectValue, StringValue, type AbstractValue } from "./Value";

type Entries = Map<string, AbstractValue>;
type Written = (table: ObjectValue) => void;

const DEFINE_MARKER = "__define";
const INDEX_MARKER = "__index";
const UNDECLARED = "__undeclared";
const DISPLACED_FIELDS = "__displacedFields";
const RESTATED_FIELDS = "__restatedFields";

const metaEntry = (table: ObjectValue, key: string): AbstractValue | undefined =>
  (table.metatable?.value as Entries | null | undefined)?.get(key);

const changeMeta = (
  type: ObjectValue,
  change: (meta: Entries) => void,
  written: Written,
): void => {
  const meta: Entries = new Map(type.metatable?.value as Entries | null | undefined);
  change(meta);
  written(type);
  type.metatable = new ObjectValue(meta);
};

const fieldIn = (type: ObjectValue, kind: string, key: string): AbstractValue | undefined => {
  const fields = metaEntry(type, kind);
  return fields instanceof ObjectValue ? (fields.value as Entries).get(key) : undefined;
};

const setFieldIn = (
  type: ObjectValue,
  kind: string,
  key: string,
  value: AbstractValue,
  written: Written,
): void => {
  const held = metaEntry(type, kind);
  const fields: Entries = new Map(held instanceof ObjectValue ? (held.value as Entries) : undefined);
  fields.set(key, value);
  changeMeta(type, (meta) => meta.set(kind, new ObjectValue(fields)), written);
};

const levelsAbove = (level: ObjectValue): ObjectValue[] => {
  const levels = new Set<ObjectValue>();
  let above = metaEntry(level, INDEX_MARKER);
  while (above instanceof ObjectValue && !levels.has(above)) {
    levels.add(above);
    above = metaEntry(above, INDEX_MARKER);
  }
  return [...levels];
};

export const isMemberNamed = (
  type: ObjectValue,
  value: unknown,
  key: string,
): value is ObjectValue => {
  if (!(value instanceof ObjectValue)) return false;
  const name = metaEntry(value, DEFINE_MARKER);
  return name instanceof StringValue && name.value === key && levelsAbove(value).includes(type);
};

export const holdsMember = (type: ObjectValue, key: string): boolean =>
  isMemberNamed(type, type.value?.get(key), key);

export const markUndeclared = (type: ObjectValue): void =>
  changeMeta(type, (meta) => meta.set(UNDECLARED, new BoolValue(true)), () => {});

export const isUndeclared = (type: ObjectValue): boolean =>
  metaEntry(type, UNDECLARED) !== undefined;

export const markDeclared = (type: ObjectValue, written: Written): void => {
  if (isUndeclared(type)) {
    changeMeta(type, (meta) => meta.delete(UNDECLARED), written);
  }
};

export const displacedField = (type: ObjectValue, key: string): AbstractValue | undefined =>
  fieldIn(type, DISPLACED_FIELDS, key);

export const setDisplacedField = (
  type: ObjectValue,
  key: string,
  value: AbstractValue,
  written: Written,
): void => setFieldIn(type, DISPLACED_FIELDS, key, value, written);

export const setRestatedField = (
  type: ObjectValue,
  key: string,
  value: AbstractValue,
  written: Written,
): void => setFieldIn(type, RESTATED_FIELDS, key, value, written);

export const shadowedField = (type: ObjectValue, key: string): AbstractValue | undefined =>
  displacedField(type, key) ?? fieldIn(type, RESTATED_FIELDS, key);

export const placeMember = (
  type: ObjectValue,
  key: string,
  member: ObjectValue,
  written: Written,
): void => {
  const held = type.value!.get(key);
  if (held !== undefined && type.metatable && !isMemberNamed(type, held, key)) {
    setDisplacedField(type, key, held, written);
  }
  written(type);
  type.value!.set(key, member);
};

export const inheritedEntry = (
  level: ObjectValue,
  key: string,
  read: (table: ObjectValue) => void = () => {},
): AbstractValue | undefined => {
  read(level);
  const held = level.value?.get(key);
  if (!isMemberNamed(level, held, key)) return held;
  for (const table of [level, ...levelsAbove(level)]) {
    read(table);
    const entry = table.value?.get(key);
    const field = isMemberNamed(table, entry, key) ? shadowedField(table, key) : entry;
    if (field !== undefined) return field instanceof NullValue ? undefined : field;
  }
  return held;
};

export const inheritedEntries = (level: ObjectValue): ReadonlyMap<string, AbstractValue> => {
  const entries: Entries = new Map();
  for (const key of level.value!.keys()) {
    const entry = inheritedEntry(level, key);
    if (entry !== undefined) entries.set(key, entry);
  }
  return entries;
};

export const setOwnField = (
  table: ObjectValue,
  key: string,
  value: AbstractValue,
  written: Written = () => {},
): void => {
  if (holdsMember(table, key)) {
    if (displacedField(table, key) !== undefined) {
      setDisplacedField(table, key, value, written);
    } else {
      setRestatedField(table, key, value, written);
    }
    return;
  }
  written(table);
  if (value instanceof NullValue) {
    table.value!.delete(key);
  } else {
    table.value!.set(key, value);
  }
};
