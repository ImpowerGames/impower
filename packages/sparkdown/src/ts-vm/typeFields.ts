import { ObjectValue, StringValue, type AbstractValue } from "./Value";

type Entries = Map<string, AbstractValue>;
type Written = (table: ObjectValue | null | undefined) => void;

const DEFINE_MARKER = "__define";
const DISPLACED_FIELDS = "__displacedFields";
const RESTATED_FIELDS = "__restatedFields";

const metaEntry = (table: ObjectValue, key: string): AbstractValue | undefined =>
  (table.metatable?.value as Entries | null | undefined)?.get(key);

const fieldTable = (type: ObjectValue, kind: string): ObjectValue | null => {
  const held = metaEntry(type, kind);
  return held instanceof ObjectValue ? held : null;
};

const setField = (
  type: ObjectValue,
  kind: string,
  key: string,
  value: AbstractValue,
  written: Written,
): void => {
  let fields = fieldTable(type, kind);
  if (!fields) {
    fields = new ObjectValue(new Map<string, AbstractValue>());
    written(type.metatable);
    (type.metatable!.value as Entries).set(kind, fields);
  }
  written(fields);
  fields.value!.set(key, value);
};

export const isMemberNamed = (value: unknown, key: string): value is ObjectValue => {
  const name = value instanceof ObjectValue ? metaEntry(value, DEFINE_MARKER) : undefined;
  return name instanceof StringValue && name.value === key;
};

export const placeMember = (
  type: ObjectValue,
  key: string,
  member: ObjectValue,
  written: Written,
): void => {
  const held = type.value!.get(key);
  if (held !== undefined && type.metatable && !isMemberNamed(held, key)) {
    setField(type, DISPLACED_FIELDS, key, held, written);
  }
  written(type);
  type.value!.set(key, member);
};

export const displacedField = (type: ObjectValue, key: string): AbstractValue | undefined =>
  fieldTable(type, DISPLACED_FIELDS)?.value?.get(key);

export const setDisplacedField = (
  type: ObjectValue,
  key: string,
  value: AbstractValue,
  written: Written,
): void => setField(type, DISPLACED_FIELDS, key, value, written);

export const restatedField = (type: ObjectValue, key: string): AbstractValue | undefined =>
  fieldTable(type, RESTATED_FIELDS)?.value?.get(key);

export const setRestatedField = (
  type: ObjectValue,
  key: string,
  value: AbstractValue,
  written: Written,
): void => setField(type, RESTATED_FIELDS, key, value, written);

export const fieldTablesOf = (type: ObjectValue): ObjectValue[] =>
  [DISPLACED_FIELDS, RESTATED_FIELDS].flatMap((kind) => fieldTable(type, kind) ?? []);

export const inheritedEntry = (level: ObjectValue, key: string): AbstractValue | undefined => {
  const held = level.value?.get(key) as AbstractValue | undefined;
  return isMemberNamed(held, key)
    ? (displacedField(level, key) ?? restatedField(level, key) ?? held)
    : held;
};

export const inheritedTable = (level: ObjectValue): ObjectValue =>
  fieldTablesOf(level).length === 0
    ? level
    : new ObjectValue(
        new Map([...level.value!.keys()].map((key) => [key, inheritedEntry(level, key)!])),
      );
