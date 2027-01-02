import { BoolValue, NullValue, ObjectValue, StringValue, Value, type AbstractValue } from "./Value";

type Entries = Map<string, AbstractValue>;
type Written = (table: ObjectValue) => void;

export const DEFINE_MARKER = "__define";
export const DEFINE_PARENT_MARKER = "__defineParent";
export const INDEX_MARKER = "__index";
const CHANGES_MARKER = "__changes";
const UNDECLARED = "__undeclared";
const DISPLACED_FIELDS = "__displacedFields";
const RESTATED_FIELDS = "__restatedFields";
const DEFINITION_MARKS = [DEFINE_MARKER, DEFINE_PARENT_MARKER, UNDECLARED, DISPLACED_FIELDS, RESTATED_FIELDS];

export const isDefinitionMark = (key: string): boolean => DEFINITION_MARKS.includes(key);

export const definitionMarksOf = (metatable: ObjectValue): [string, AbstractValue][] =>
  [...(metatable.value as Entries)].filter(([key]) => isDefinitionMark(key));

export const metaEntry = (table: ObjectValue, key: string): AbstractValue | undefined =>
  (table.metatable?.value as Entries | null | undefined)?.get(key);

export const metaText = (table: ObjectValue, key: string): string | null => {
  const entry = metaEntry(table, key);
  return entry instanceof StringValue ? entry.value : null;
};

const changeMeta = (
  type: ObjectValue,
  change: (meta: Entries) => void,
  written: Written,
): void => {
  const metatable = type.metatable ?? new ObjectValue(new Map());
  written(type);
  written(metatable);
  change(metatable.value as Entries);
  type.metatable = metatable;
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

export const isDefinition = (value: unknown): value is ObjectValue =>
  value instanceof ObjectValue && metaText(value, DEFINE_PARENT_MARKER) !== null;

const isKind = (type: ObjectValue): boolean => metaText(type, DEFINE_PARENT_MARKER) === null;

export const isMemberNamed = (
  type: ObjectValue,
  value: unknown,
  key: string,
): value is ObjectValue => {
  if (!(value instanceof ObjectValue)) return false;
  if (metaText(value, DEFINE_MARKER) !== key || !isKind(type)) return false;
  const seen = new Set<ObjectValue>();
  let level = metaEntry(value, INDEX_MARKER);
  while (level instanceof ObjectValue && !seen.has(level)) {
    if (level === type) return true;
    seen.add(level);
    level = metaEntry(level, INDEX_MARKER);
  }
  return false;
};

export const isDeclaredUnder = (type: ObjectValue, value: unknown, key: string): value is ObjectValue => {
  if (!(value instanceof ObjectValue) || metaText(value, DEFINE_MARKER) !== key || !isKind(type)) return false;
  const declaredType = metaText(value, DEFINE_PARENT_MARKER);
  return declaredType !== null && declaredType === metaText(type, DEFINE_MARKER);
};

export const holdsDefinition = (holder: ObjectValue, value: unknown, key: string): value is ObjectValue =>
  isDefinition(value) && !isMemberNamed(holder, value, key) && !isDeclaredUnder(holder, value, key);

export const changedDefinitionMeta = (definition: ObjectValue, changes: ObjectValue): ObjectValue =>
  new ObjectValue(
    new Map([
      [INDEX_MARKER, definition],
      [CHANGES_MARKER, changes],
    ]),
  );

export const changedDefinitionOf = (table: ObjectValue): { definition: ObjectValue; changes: ObjectValue } | null => {
  const [definition, changes] = [metaEntry(table, INDEX_MARKER), metaEntry(table, CHANGES_MARKER)];
  return definition instanceof ObjectValue && changes instanceof ObjectValue ? { definition, changes } : null;
};

export const definitionOf = (table: ObjectValue): ObjectValue | null =>
  isDefinition(table) ? table : (changedDefinitionOf(table)?.definition ?? null);

export type FieldPath = readonly string[];

export const onlyNamesDefinition = ({ value, metatable }: ObjectValue): boolean =>
  !metatable &&
  value!.size > 0 && [...value!.keys()].every((key) => key === "$type" || key === "$name");

export const changesWithin = (change: AbstractValue | undefined): ObjectValue | null => {
  if (!(change instanceof ObjectValue) || onlyNamesDefinition(change)) return null;
  return change.metatable ? (changedDefinitionOf(change)?.changes ?? null) : change;
};

const pathsIn = (changes: ObjectValue, within: ReadonlySet<ObjectValue>): FieldPath[] => {
  const path = new Set(within).add(changes);
  return [...(changes.value as Entries)].flatMap(([key, change]): FieldPath[] => {
    const nested = changesWithin(change);
    const below = nested && !path.has(nested) ? pathsIn(nested, path) : [];
    return below.length === 0 ? [[key]] : below.map((fields) => [key, ...fields]);
  });
};

export const changedPaths = (record: ObjectValue): FieldPath[] => {
  const changed = changedDefinitionOf(record);
  return changed ? pathsIn(changed.changes, new Set()) : [];
};

export const changesAt = (paths: readonly FieldPath[]): ObjectValue => {
  const changes = new ObjectValue(new Map());
  for (const path of paths) {
    let level = changes;
    for (const key of path) {
      const below = level.value!.get(key);
      const next = below instanceof ObjectValue ? below : new ObjectValue(new Map());
      level.value!.set(key, next);
      level = next;
    }
  }
  return changes;
};

export const isSameValue = (value: AbstractValue, other: AbstractValue | undefined): boolean => {
  if (value === other) return true;
  if (!(value instanceof Value) || !(other instanceof Value) || value instanceof ObjectValue) return false;
  const [held, original]: unknown[] = [value.value, other.value];
  if (value.valueType !== other.valueType) return false;
  return Object.is(held, original) || (typeof held === "object" && JSON.stringify(held) === JSON.stringify(original));
};

export const definitionNameField = (table: ObjectValue, field: string): AbstractValue | undefined => {
  if (field !== "$type" && field !== "$name") return undefined;
  const definition = definitionOf(table);
  return definition ? metaEntry(definition, field === "$type" ? DEFINE_PARENT_MARKER : DEFINE_MARKER) : undefined;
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

export const fieldsBeside = (type: ObjectValue): ObjectValue[] =>
  [DISPLACED_FIELDS, RESTATED_FIELDS]
    .map((kind) => metaEntry(type, kind))
    .filter((fields): fields is ObjectValue => fields instanceof ObjectValue);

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

export const isDefinitionField = (holder: ObjectValue, value: unknown, key: string): value is ObjectValue =>
  holdsDefinition(holder, value, key) || (isDefinition(value) && shadowedField(holder, key) === value);

export const placeMember = (
  type: ObjectValue,
  key: string,
  member: ObjectValue,
  written: Written,
  awaited = false,
): void => {
  const held = type.value!.get(key);
  if (held !== undefined && type.metatable && (!isMemberNamed(type, held, key) || (awaited && held === member))) {
    setDisplacedField(type, key, held, written);
  }
  written(type);
  type.value!.set(key, member);
};

export const inheritedEntry = (level: ObjectValue, key: string): AbstractValue | undefined => {
  const held = level.value?.get(key);
  const field = isMemberNamed(level, held, key) ? shadowedField(level, key) : undefined;
  return field === undefined ? held : field instanceof NullValue ? undefined : field;
};

export const givesField = (level: ObjectValue, key: string): boolean =>
  inheritedEntry(level, key) !== undefined && !(holdsMember(level, key) && shadowedField(level, key) === undefined);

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
