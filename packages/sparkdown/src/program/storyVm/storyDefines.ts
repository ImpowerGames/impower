import { ObjectValue, StringValue, VariablePointerValue } from "../../runtime/Value";
import type { Define, ValueMap } from "../../vm";
import type { ProgramStory } from "../ProgramStory";
import { copyFields } from "./storyValues";

const DEFINE_MARKER = "__define";
const DEFINE_PARENT_MARKER = "__defineParent";
const INDEX_MARKER = "__index";
const STORE_PROPS = "__storeProps";
const MAX_LEVELS = 64;

const metaText = (table: ObjectValue, key: string): string | null => {
  const entry = table.metatable?.value?.get(key);
  return entry instanceof StringValue ? entry.value : null;
};

const isDefine = (value: unknown): value is ObjectValue =>
  value instanceof ObjectValue && metaText(value, DEFINE_MARKER) !== null;

const levelsOf = (define: ObjectValue, copies: Map<ObjectValue, ValueMap>): ValueMap[] => {
  const levels: ValueMap[] = [];
  let level: ObjectValue | null = define;
  while (level?.value && levels.length < MAX_LEVELS) {
    let copy = copies.get(level);
    if (!copy) {
      copy = copyFields(level, (field) => !isDefine(field));
      copies.set(level, copy);
    }
    levels.push(copy);
    const index: unknown = level.metatable?.value?.get(INDEX_MARKER);
    level = index instanceof ObjectValue ? index : null;
  }
  return levels;
};

export const defineTableOf = (value: unknown): ObjectValue | null => {
  let level: unknown = value;
  for (let depth = 0; level instanceof ObjectValue && depth < MAX_LEVELS; depth += 1) {
    const table: ObjectValue = level;
    if (metaText(table, DEFINE_MARKER) !== null) {
      return table;
    }
    level = table.metatable?.value?.get(INDEX_MARKER);
  }
  return null;
};

export const defineOfValue = (value: unknown): { type: string | null; name: string } | null => {
  const define = defineTableOf(value);
  return define
    ? { type: metaText(define, DEFINE_PARENT_MARKER), name: metaText(define, DEFINE_MARKER)! }
    : null;
};

export const storedFieldsOf = (define: ObjectValue): string[] => {
  const names = new Set<string>();
  let level: unknown = define;
  for (let depth = 0; level instanceof ObjectValue && depth < MAX_LEVELS; depth += 1) {
    const listed: unknown = level.value?.get(STORE_PROPS);
    if (listed instanceof ObjectValue) {
      for (const name of listed.value?.values() ?? []) {
        if (name instanceof StringValue && name.value !== null) {
          names.add(name.value);
        }
      }
    }
    level = level.metatable?.value?.get(INDEX_MARKER);
  }
  return [...names];
};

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
    for (const member of value.value?.values() ?? []) {
      if (isDefine(member)) {
        list(member);
        within.get(member)!.add(lister);
      }
    }
  }
  const copies = new Map<ObjectValue, ValueMap>();
  return order.map((define) => ({
    type: metaText(define, DEFINE_PARENT_MARKER),
    name: metaText(define, DEFINE_MARKER)!,
    within: [...within.get(define)!],
    levels: levelsOf(define, copies),
  }));
};
