import { continues, defineTableOf, definitionNamedBy, fieldChanges, fieldOf, inheritedFrom } from "../definitionBlocks";
import { INDEX_DEPTH_LIMIT, storedFieldNames } from "../storedFields";
import { DEFINE_MARKER, DEFINE_PARENT_MARKER, holdsDefinition, inheritedEntries, isDeclaredUnder, isDefinitionField, metaText, type FieldPath } from "../typeFields";
import { ObjectValue, VariablePointerValue } from "../Value";
import type { Define, Value, ValueMap } from "../../vm";
import type { ProgramStory } from "../ProgramStory";
import { copyFields } from "./storyValues";

const MAX_LEVELS = 64;

const isDefine = (value: unknown): value is ObjectValue =>
  value instanceof ObjectValue && metaText(value, DEFINE_MARKER) !== null;

const replaces = (value: unknown, held: unknown): boolean =>
  value instanceof ObjectValue && held instanceof ObjectValue && value !== held && !isDefine(value);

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

interface ReplacedField {
  readonly path: FieldPath;
  readonly isPublished: boolean;
}

const innerMap = (field: Value | undefined): ValueMap | null =>
  typeof field === "object" && field !== null && !Array.isArray(field) ? (field as ValueMap) : null;

const holdsField = (fields: ValueMap, [key, ...rest]: FieldPath): boolean => {
  if (rest.length === 0) return Object.hasOwn(fields, key!);
  const inner = Object.hasOwn(fields, key!) ? innerMap(fields[key!]) : null;
  return inner !== null && holdsField(inner, rest);
};

const withoutField = (fields: ValueMap, { path: [key, ...rest], isPublished }: ReplacedField): ValueMap => {
  if (!Object.hasOwn(fields, key!)) return fields;
  if (rest.length === 0) {
    if (isPublished) return { ...fields, [key!]: null };
    const { [key!]: _, ...others } = fields;
    return others;
  }
  const inner = innerMap(fields[key!]);
  return inner ? { ...fields, [key!]: withoutField(inner, { path: rest, isPublished }) } : fields;
};

interface PublishedLevel {
  readonly fields: ValueMap;
  readonly replaced: readonly ReplacedField[];
}

const levelsOf = (define: ObjectValue, kind: ObjectValue | null, copies: Map<ObjectValue, PublishedLevel>): ValueMap[] => {
  const levels: ValueMap[] = [];
  const replaced: ReplacedField[] = [];
  let own = kind;
  let level: ObjectValue | null = define;
  while (level?.value && levels.length < MAX_LEVELS) {
    if (level === own) own = null;
    let copy = copies.get(level);
    if (!copy) {
      const holder = level;
      const isField = (field: unknown, key: string) => !isDefine(field) || isDefinitionField(holder, field, key);
      const above = inheritedFrom(holder);
      const fields = copyFields(holder, isField, inheritedEntries(holder), above);
      const replacing = above ? replacedFields(holder, above) : [];
      copy = { fields, replaced: replacing.map((path) => ({ path, isPublished: holdsField(fields, path) })) };
      copies.set(level, copy);
    }
    levels.push(replaced.reduce(withoutField, copy.fields));
    replaced.push(...copy.replaced);
    level = inheritedFrom(level) ?? own;
  }
  return levels;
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
