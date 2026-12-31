import { continues, definitionNamedBy, fieldChanges, fieldOf, inheritedFrom } from "../definitionBlocks";
import { INDEX_DEPTH_LIMIT, storedFieldNames } from "../storedFields";
import { DEFINE_MARKER, DEFINE_PARENT_MARKER, holdsDefinition, inheritedEntries, isDeclaredUnder, isDefinitionField, metaText, type FieldPath } from "../typeFields";
import { ObjectValue, VariablePointerValue } from "../Value";
import type { Define, ValueMap } from "../../vm";
import type { ProgramStory } from "../ProgramStory";
import { copyFields } from "./storyValues";

const MAX_LEVELS = 64;

const isDefine = (value: unknown): value is ObjectValue =>
  value instanceof ObjectValue && metaText(value, DEFINE_MARKER) !== null;

const onlyNamesDefine = (table: ObjectValue): boolean =>
  table.value!.size > 0 && [...table.value!.keys()].every((key) => key === "$type" || key === "$name");

const replaces = (value: unknown, held: unknown): boolean =>
  value instanceof ObjectValue && held instanceof ObjectValue && value !== held && !isDefine(value) && !onlyNamesDefine(value);

const replacedWithin = (record: ObjectValue, source: ObjectValue): FieldPath[] =>
  [...fieldChanges(record, source)].flatMap(([key, { value, within }]): FieldPath[] => {
    if (within) return replacedWithin(within.record, within.source).map((path) => [key, ...path]);
    return replaces(value, fieldOf(source, key)) ? [[key]] : [];
  });

const replacedFields = (table: ObjectValue, above: ObjectValue): FieldPath[] =>
  [...inheritedEntries(table)].flatMap(([key, value]): FieldPath[] => {
    const held = value instanceof ObjectValue ? fieldOf(above, key) : undefined;
    if (!replaces(value, held)) return [];
    const block = value as ObjectValue;
    return continues(block, held) ? replacedWithin(block, held).map((path) => [key, ...path]) : [[key]];
  });

const withoutField = (fields: ValueMap, [key, ...rest]: FieldPath): ValueMap => {
  const { [key!]: field, ...others } = fields;
  if (field === undefined || rest.length === 0) return others;
  if (field === null || typeof field !== "object" || Array.isArray(field)) return fields;
  return { ...fields, [key!]: withoutField(field as ValueMap, rest) };
};

interface PublishedLevel {
  readonly fields: ValueMap;
  readonly replaced: readonly FieldPath[];
}

const levelsOf = (define: ObjectValue, kind: ObjectValue | null, copies: Map<ObjectValue, PublishedLevel>): ValueMap[] => {
  const levels: ValueMap[] = [];
  const replaced: FieldPath[] = [];
  let own = kind;
  let level: ObjectValue | null = define;
  while (level?.value && levels.length < MAX_LEVELS) {
    if (level === own) own = null;
    let copy = copies.get(level);
    if (!copy) {
      const holder = level;
      const isField = (field: unknown, key: string) => !isDefine(field) || isDefinitionField(holder, field, key);
      const above = inheritedFrom(holder);
      copy = {
        fields: copyFields(holder, isField, inheritedEntries(holder), above),
        replaced: above ? replacedFields(holder, above) : [],
      };
      copies.set(level, copy);
    }
    levels.push(replaced.reduce(withoutField, copy.fields));
    replaced.push(...copy.replaced);
    level = inheritedFrom(level) ?? own;
  }
  return levels;
};

export const defineTableOf = (value: unknown): ObjectValue | null => {
  let level: unknown = value;
  for (let depth = 0; level instanceof ObjectValue && depth <= INDEX_DEPTH_LIMIT; depth += 1) {
    const table: ObjectValue = level;
    if (metaText(table, DEFINE_MARKER) !== null) {
      return table;
    }
    level = inheritedFrom(table);
  }
  return null;
};

export const defineOfValue = (value: unknown): { type: string | null; name: string } | null => {
  const define = defineTableOf(value);
  return define
    ? { type: metaText(define, DEFINE_PARENT_MARKER), name: metaText(define, DEFINE_MARKER)! }
    : null;
};

export const readableStoredFieldsOf = (value: ObjectValue): string[] =>
  defineTableOf(value) ? storedFieldNames(definitionNamedBy(value) ?? value, INDEX_DEPTH_LIMIT + 1) : [];

export const definesOf = (story: ProgramStory): Define[] => {
  const variables = story.state.variablesState;
  const order: ObjectValue[] = [];
  const within = new Map<ObjectValue, Set<string>>();
  const list = (define: ObjectValue): void => {
    if (!within.has(define)) {
      within.set(define, new Set());
      order.push(define);
    }
  };
  for (const name of variables.globalEntries.keys()) {
    const held = variables.GetGlobalVariableValue(name);
    const value = held instanceof VariablePointerValue ? variables.ValueAtVariablePointer(held) : held;
    if (!isDefine(value)) {
      continue;
    }
    list(value);
    const lister = metaText(value, DEFINE_MARKER)!;
    for (const [key, member] of value.value ?? []) {
      if (isDefine(member) && !holdsDefinition(value, member, key)) {
        list(member);
        if (isDeclaredUnder(value, member, key)) {
          within.get(member)!.add(lister);
        }
      }
    }
  }
  const copies = new Map<ObjectValue, PublishedLevel>();
  const kinds = new Map(order.filter((define) => metaText(define, DEFINE_PARENT_MARKER) === null).map((kind) => [metaText(kind, DEFINE_MARKER), kind]));
  return order.map((define) => {
    const type = metaText(define, DEFINE_PARENT_MARKER);
    return {
      type,
      name: metaText(define, DEFINE_MARKER)!,
      within: [...within.get(define)!],
      levels: levelsOf(define, (type !== null && kinds.get(type)) || null, copies),
    };
  });
};
