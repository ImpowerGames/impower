import { INDEX_DEPTH_LIMIT } from "./storedFields";
import { stdLibMarkerMapName } from "./StdLibMarker";
import { isList } from "./tableEntries";
import {
  changedDefinitionOf,
  changesWithin,
  DEFINE_MARKER,
  DEFINE_PARENT_MARKER,
  definitionNameField,
  definitionOf,
  INDEX_MARKER,
  inheritedEntries,
  inheritedEntry,
  isDeclaredUnder,
  isMemberNamed,
  isSameValue,
  metaEntry,
  metaText,
  onlyNamesDefinition,
} from "./typeFields";
import { ObjectValue, StringValue, type AbstractValue } from "./Value";

const HOLDER_MARKER = "__blockHolder";
const FIELD_MARKER = "__blockField";

type Fields = ReadonlyMap<string, AbstractValue>;
type Read = (table: ObjectValue) => void;

const unread: Read = () => {};

export const isPlainTable = (value: unknown): value is ObjectValue =>
  value instanceof ObjectValue &&
  value.value !== null &&
  !value.value.has("__closure_fn") &&
  !value.value.has("__userdata") &&
  stdLibMarkerMapName(value.value) === null;

export const isDefineTable = (value: unknown): value is ObjectValue =>
  value instanceof ObjectValue && metaText(value, DEFINE_MARKER) !== null;

export const isRecordTable = (value: unknown): value is ObjectValue =>
  isPlainTable(value) && metaText(value, DEFINE_MARKER) === null && !isList(value.value!);

export const isJoinedTable = (value: unknown): value is ObjectValue => isRecordTable(value) && !onlyNamesDefinition(value);

const namesLook = (table: ObjectValue): boolean => {
  const [type, name] = [table.value!.get("$type"), table.value!.get("$name")];
  const isLook = type instanceof StringValue && type.value === "filteredimage" && name instanceof StringValue && name.value!.includes(":");
  return isLook && onlyNamesDefinition(table);
};

export const isMergeable = (value: unknown): value is ObjectValue =>
  (isRecordTable(value) && !namesLook(value)) || isDefineTable(value) || isBlock(value);

export interface BlockPlace {
  readonly holder: ObjectValue;
  readonly field: string;
}

export const blockPlace = (table: ObjectValue): BlockPlace | null => {
  if (table.metatable === null) return null;
  const [holder, field] = [metaEntry(table, HOLDER_MARKER), metaText(table, FIELD_MARKER)];
  return holder instanceof ObjectValue && field !== null ? { holder, field } : null;
};

export const isBlock = (value: unknown): value is ObjectValue => value instanceof ObjectValue && blockPlace(value) !== null;

export const isPlacedAt = (value: unknown, holder: ObjectValue, field: string): value is ObjectValue => {
  const place = value instanceof ObjectValue ? blockPlace(value) : null;
  return place !== null && place.holder === holder && place.field === field;
};

const writtenInPlace = new WeakSet<ObjectValue>();

export const isWrittenInPlace = (value: unknown): value is ObjectValue => value instanceof ObjectValue && writtenInPlace.has(value);

export const settleWritten = (table: ObjectValue): void => {
  writtenInPlace.delete(table);
  for (const entry of table.value!.values()) if (isWrittenInPlace(entry)) settleWritten(entry);
};

export const markWritten = (table: ObjectValue): ObjectValue => {
  if (isList(table.value!)) settleWritten(table);
  else writtenInPlace.add(table);
  return table;
};

const blockMeta = ({ holder, field }: BlockPlace): ObjectValue =>
  new ObjectValue(
    new Map<string, AbstractValue>([
      [HOLDER_MARKER, holder],
      [FIELD_MARKER, new StringValue(field)],
    ]),
  );

export const blockIn = (
  holder: ObjectValue,
  field: string,
  fields: Fields,
  block = new ObjectValue(new Map()),
): ObjectValue => {
  for (const [key, value] of fields) block.value!.set(key, value);
  block.metatable = blockMeta({ holder, field });
  return block;
};

const endedBlocks = new WeakSet<ObjectValue>();

export const isEndedBlock = (table: ObjectValue): boolean => endedBlocks.has(table) && table.metatable === null;

export const noteEndedBlock = (table: ObjectValue): void => void endedBlocks.add(table);

export const keepBlocksLinked = (holder: ObjectValue, written: Read): void => {
  const place = new ObjectValue(new Map());
  place.metatable = holder.metatable;
  for (const [field, value] of holder.value!) {
    if (!isPlacedAt(value, holder, field)) continue;
    written(value);
    value.metatable = blockMeta({ holder: place, field });
  }
};

export const endBlock = (block: ObjectValue, fields: Fields, written: Read): void => {
  keepBlocksLinked(block, written);
  block.value!.clear();
  for (const [field, value] of fields) block.value!.set(field, value);
  noteEndedBlock(block);
};

const indexOf = (table: ObjectValue): ObjectValue | null => {
  const index = metaEntry(table, INDEX_MARKER);
  return isPlainTable(index) ? index : null;
};

export const isInStyle = (table: ObjectValue): boolean => {
  let holder = table;
  for (let depth = 0; depth <= INDEX_DEPTH_LIMIT; depth += 1) {
    const place = blockPlace(holder);
    if (!place) break;
    holder = place.holder;
  }
  return (metaText(holder, DEFINE_PARENT_MARKER) ?? metaText(holder, DEFINE_MARKER)) === "style";
};

export const defineTableOf = (value: unknown): ObjectValue | null => {
  let level: unknown = value;
  for (let depth = 0; level instanceof ObjectValue && depth <= INDEX_DEPTH_LIMIT; depth += 1) {
    if (isDefineTable(level)) return level;
    level = inheritedFrom(level);
  }
  return null;
};

export const instanceOrigin = (table: ObjectValue): ObjectValue | null =>
  isBlock(table) || isDefineTable(table) ? null : defineTableOf(table);

const holdsName = (table: ObjectValue): boolean => {
  const fields = !table.metatable || isBlock(table) ? blockFields(table) : null;
  return ["$type", "$name"].some((field) => fields?.has(field));
};

export const namesDefinition = (table: ObjectValue): boolean =>
  !(isBlock(table) && isInStyle(table)) && (holdsName(table) || defineTableOf(table) !== null);

export const isStyleBlock = (value: unknown): value is ObjectValue => isRecordTable(value) && !namesDefinition(value);

export const isMergeableIn = (holder: ObjectValue, value: unknown): value is ObjectValue =>
  isMergeable(value) && !(isInStyle(holder) && namesDefinition(value));

export const inheritedFrom = (table: ObjectValue, read = unread, depth = 0): ObjectValue | null => {
  const place = blockPlace(table);
  if (!place) return indexOf(table);
  if (depth > INDEX_DEPTH_LIMIT) return null;
  const from = inheritedFrom(place.holder, read, depth + 1);
  const above = from && fieldOf(from, place.field, read, depth + 1);
  return isMergeableIn(place.holder, above) && above !== table ? above : null;
};

export const fieldOf = (table: ObjectValue, field: string, read = unread, depth = 0): AbstractValue | undefined => {
  let level: ObjectValue | null = table;
  for (let at = depth; level && at <= INDEX_DEPTH_LIMIT; at += 1) {
    read(level);
    const own = inheritedEntry(level, field);
    if (own !== undefined) return own;
    level = inheritedFrom(level, read, at);
  }
  return undefined;
};

export const isWrittenBlock = (table: ObjectValue): boolean => blockPlace(table) !== null || changedDefinitionOf(table) !== null;

export const heldIn = (table: ObjectValue, field: string): AbstractValue | undefined =>
  isWrittenBlock(table) ? fieldOf(table, field) : table.value!.get(field);

export const definitionNamedBy = (table: ObjectValue, read = unread): ObjectValue | null => {
  let level: ObjectValue | null = table;
  for (let depth = 0; level && depth <= INDEX_DEPTH_LIMIT; depth += 1) {
    const definition = definitionOf(level);
    if (definition || blockPlace(level) === null) return definition;
    level = inheritedFrom(level, read);
  }
  return null;
};

export const nameFieldOf = (table: ObjectValue, field: string, read = unread): AbstractValue | undefined => {
  const isName = field === "$type" || field === "$name";
  const definition = isName ? definitionNamedBy(table, read) : null;
  return definition ? definitionNameField(definition, field) : undefined;
};

const levelsUntil = (table: ObjectValue, source: ObjectValue | null, read = unread): ObjectValue[] => {
  const levels: ObjectValue[] = [];
  let level: ObjectValue | null = table;
  for (let depth = 0; level && level !== source && !isDefineTable(level) && depth <= INDEX_DEPTH_LIMIT; depth += 1) {
    read(level);
    levels.unshift(level);
    level = blockPlace(level) ? inheritedFrom(level, read) : null;
  }
  return levels;
};

export const blockFields = (table: ObjectValue, read = unread, source: ObjectValue | null = null): Fields =>
  blockPlace(table) === null
    ? table.value!
    : new Map(levelsUntil(table, source, read).flatMap((level) => [...level.value!]));

export const storeCopies = new WeakMap<ObjectValue, string[]>();

export const writtenOrders = new WeakMap<ObjectValue, readonly string[]>();

const isRecord = (value: unknown): value is ObjectValue =>
  isJoinedTable(value) && (value.metatable === null || isBlock(value) || changedDefinitionOf(value) !== null);

const isSameTable = (table: AbstractValue, source: AbstractValue | undefined, depth = 0): boolean => {
  if (!isPlainTable(table) || !isPlainTable(source)) return isSameValue(table, source);
  if (table === source) return true;
  const isPlain = [table, source].every((side) => side.metatable === null || isBlock(side));
  if (!isPlain || depth > INDEX_DEPTH_LIMIT || definitionNamedBy(table) !== definitionNamedBy(source)) return false;
  const [fields, originals] = [blockFields(table), blockFields(source)];
  return fields.size === originals.size && [...fields].every(([key, field]) => isSameTable(field, originals.get(key), depth + 1));
};

export interface FieldChange {
  readonly value: AbstractValue;
  readonly isWritten: boolean;
  readonly isPlaced: boolean;
  readonly within: { readonly record: ObjectValue; readonly source: ObjectValue; readonly changes: ObjectValue | null } | null;
}

const isWrittenIn = (level: ObjectValue, key: string, changes: ObjectValue | null): boolean => {
  const listed = changedDefinitionOf(level)?.changes ?? changes;
  if (listed) return listed.value!.has(key);
  return blockPlace(level) !== null && !storeCopies.get(level)?.includes(key);
};

const inheritedLevels = (block: ObjectValue): ObjectValue[] => {
  const levels: ObjectValue[] = [];
  let level = inheritedFrom(block);
  for (let depth = 0; level && depth <= INDEX_DEPTH_LIMIT; depth += 1) {
    levels.unshift(level);
    level = inheritedFrom(level);
  }
  return levels;
};

export interface ShownField {
  readonly field: AbstractValue;
  readonly isOwn: boolean;
}

export const shownFields = (table: ObjectValue): ReadonlyMap<string, ShownField> => {
  const isBlockTable = isWrittenBlock(table);
  const fields = new Map<string, ShownField>();
  for (const level of isBlockTable ? inheritedLevels(table) : []) {
    for (const [key, field] of inheritedEntries(level)) {
      const isMember = isMemberNamed(level, field, key) || isDeclaredUnder(level, field, key);
      if (!isMember && !key.startsWith("__")) fields.set(key, { field, isOwn: false });
    }
  }
  for (const [key, field] of table.value!) fields.set(key, { field, isOwn: !isBlockTable || isWrittenIn(table, key, null) });
  return fields;
};

const reaches = (table: ObjectValue, source: ObjectValue): boolean => {
  let level: ObjectValue | null = table;
  for (let depth = 0; level && depth <= INDEX_DEPTH_LIMIT; depth += 1) {
    if (level === source) return true;
    level = blockPlace(level) ? inheritedFrom(level) : null;
  }
  return false;
};

const holdsOnly = (table: ObjectValue, changes: ObjectValue | null, depth = 0): boolean =>
  changes !== null &&
  depth <= INDEX_DEPTH_LIMIT &&
  [...table.value!].every(
    ([key, field]) => changes.value!.has(key) && (!isRecord(field) || holdsOnly(field, changesWithin(changes.value!.get(key)), depth + 1)),
  );

const isPartOf = (value: ObjectValue, source: ObjectValue, isWritten: boolean, changes: ObjectValue | null): boolean => {
  if (changedDefinitionOf(value) !== null || reaches(value, source)) return true;
  if (isWritten) return changes !== null && (isBlock(value) || !holdsOnly(value, changes));
  return [...blockFields(source).keys()].every((key) => key.startsWith("__") || value.value!.has(key));
};

export const fieldChanges = (
  record: ObjectValue,
  source: ObjectValue,
  changes: ObjectValue | null = null,
): Map<string, FieldChange> => {
  const written = new Set<string>();
  const fields = new Map<string, FieldChange>();
  for (const level of levelsUntil(record, source)) {
    for (const [key, value] of level.value as Map<string, AbstractValue>) {
      if (isWrittenIn(level, key, changes)) written.add(key);
      const original = fieldOf(source, key);
      const isWritten = written.has(key);
      if (!isWritten && isSameTable(value, original)) {
        fields.delete(key);
        continue;
      }
      const nested = changesWithin((changedDefinitionOf(level)?.changes ?? changes)?.value!.get(key));
      const isWithin =
        isRecord(value) &&
        isMergeableIn(record, original) &&
        definitionNamedBy(value) === definitionNamedBy(original) &&
        isPartOf(value, original, isWritten, nested);
      const within = isWithin ? { record: value, source: changedDefinitionOf(value)?.definition ?? original, changes: nested } : null;
      fields.set(key, { value, isWritten, isPlaced: isPlacedAt(value, level, key), within });
    }
  }
  return fields;
};

export const continues = (table: ObjectValue, above: AbstractValue | undefined): above is ObjectValue =>
  blockPlace(table) !== null && above !== undefined && inheritedFrom(table) === above;

export interface BlockOrigin {
  readonly from: ObjectValue;
  readonly path: readonly string[];
}

export const blockOrigin = (table: ObjectValue): BlockOrigin | null => {
  const path: string[] = [];
  let holder = table;
  for (let place = blockPlace(holder); place && path.length <= INDEX_DEPTH_LIMIT; place = blockPlace(holder)) {
    path.unshift(place.field);
    holder = place.holder;
  }
  const from = indexOf(holder);
  return from && path.length > 0 ? { from, path } : null;
};

export const isBlockAt = (table: ObjectValue, { from, path }: BlockOrigin): boolean => {
  const origin = blockOrigin(table);
  return origin?.from === from && origin.path.length === path.length && origin.path.every((field, i) => field === path[i]);
};

export const blockMetaAt = ({ from, path }: BlockOrigin): ObjectValue => {
  const top = new ObjectValue(new Map());
  top.metatable = new ObjectValue(new Map([[INDEX_MARKER, from]]));
  const holder = path.slice(0, -1).reduce((above, field) => blockIn(above, field, new Map()), top);
  return blockMeta({ holder, field: path.at(-1)! });
};
