import { setStructField } from "../../program/StructDefinition";
import { KIND_DEFAULTS } from "../syntax/amendSyntax";
import { inheritDefaults, isStructMap, styleSpelling } from "../syntax/inheritDefaults";
import { namesDefinition } from "../types/mergedBlock";
import type { StyleOrigins, StyleTable } from "../types/programTypes";
import { amendedByAll, inheritParent, withoutGivenLists, withoutGivenTables, type TargetAmendments } from "./contextAmendments";
import { blockIn, inPlacesOf, plainFields, without, type Struct } from "./styleFields";

export interface StyleSources {
  builtin: StyleTable | undefined;
  contributed: readonly (StyleTable | undefined)[];
  merged: StyleTable;
  amendmentsOf(name: string): TargetAmendments | undefined;
  unread: StyleTable;
}

export function parentNameOf(struct: unknown): string | undefined {
  const parent = isStructMap(struct) ? struct["$extends"] : undefined;
  return typeof parent === "string" && parent !== "" ? parent : undefined;
}

const isEmpty = (value: unknown): boolean => value == null || value === "";

function spelledAs(styles: StyleTable, key: string): string[] {
  const spelling = styleSpelling(key);
  return Object.keys(styles).filter((name) => name === key || (spelling !== null && !isStructMap(styles[name]) && styleSpelling(name) === spelling));
}

function withoutProperty(styles: StyleTable, key: string): StyleTable {
  const emptied = new Set(spelledAs(styles, key));
  const kept: StyleTable = {};
  let same = true;
  for (const [name, value] of Object.entries(styles)) {
    const field = name.startsWith("@theme(") && isStructMap(value) ? withoutProperty(value, key) : value;
    same &&= field === value && !emptied.has(name);
    if (!emptied.has(name)) setStructField(kept, name, field);
  }
  return same ? styles : kept;
}

export function builtinBeneath(builtin: StyleTable, authored: StyleTable): StyleTable {
  let kept = builtin;
  for (const [key, value] of Object.entries(authored)) {
    if (key.startsWith("$")) continue;
    if (isEmpty(value)) {
      kept = withoutProperty(kept, key);
      continue;
    }
    const before = Object.hasOwn(kept, key) ? kept[key] : undefined;
    const after = isStructMap(before) && isStructMap(value) ? builtinBeneath(before, value) : before;
    if (after === before) continue;
    if (kept === builtin) kept = { ...builtin };
    setStructField(kept, key, after);
  }
  return kept;
}

function withParents(styles: StyleTable, merged: StyleTable, inherit: (parent: Struct, name: string, parentName: string) => Struct): StyleTable {
  const children = Object.keys(merged).filter((name) => parentNameOf(merged[name]));
  if (children.length === 0) return styles;
  const found = new Map<string, Struct | undefined>();
  const styleOf = (name: string): Struct | undefined => {
    if (found.has(name)) return found.get(name);
    const own: Struct | undefined = Object.hasOwn(styles, name) ? styles[name] : undefined;
    found.set(name, own);
    const parent = Object.hasOwn(merged, name) ? parentNameOf(merged[name]) : undefined;
    const inherited = parent === undefined ? undefined : styleOf(parent);
    const style = parent !== undefined && inherited ? inherit(inherited, name, parent) : own;
    found.set(name, style);
    return style;
  };
  const inheriting: StyleTable = { ...styles };
  for (const name of children) {
    const style = styleOf(name);
    if (style) setStructField(inheriting, name, style);
  }
  return inheriting;
}

export function originsInPlacesOf(styles: StyleTable, origins: StyleOrigins): StyleOrigins {
  const placed = (table: StyleTable): StyleTable =>
    Object.fromEntries(Object.entries(table).map(([name, style]) => [name, isStructMap(style) ? inPlacesOf(blockIn(styles, name) ?? {}, style) : style]));
  return { ...origins, builtin: placed(origins.builtin), authored: placed(origins.authored) };
}

function rulesIn(fields: Struct, key: string): Struct | undefined {
  const block = blockIn(fields, key);
  return block && !namesDefinition(block) ? block : undefined;
}

export function withoutReplacedBy(kind: Struct, style: Struct): Struct {
  let left = kind;
  for (const key of Object.keys(style)) {
    const [rules, over] = [rulesIn(kind, key), rulesIn(style, key)];
    if (!Object.hasOwn(kind, key) || (!rules && !over)) continue;
    const rest = rules && over ? withoutReplacedBy(rules, over) : {};
    const emptied = Object.keys(rest).length === 0;
    if (rest === rules && !emptied) continue;
    if (left === kind) left = { ...kind };
    if (emptied) delete left[key];
    else setStructField(left, key, rest);
  }
  return left;
}

function kindValuesOf(merged: StyleTable, unread: StyleTable): StyleTable | undefined {
  const kind = plainFields(blockIn(merged, KIND_DEFAULTS) ?? {});
  if (Object.keys(kind).length === 0) return undefined;
  const kinds: StyleTable = { [KIND_DEFAULTS]: kind };
  const found = new Map<string, Struct>();
  const valuesFor = (name: string): Struct => {
    const known = found.get(name);
    if (known) return known;
    found.set(name, kind);
    const parent = Object.hasOwn(merged, name) ? parentNameOf(merged[name]) : undefined;
    const above = parent === undefined ? kind : valuesFor(parent);
    const given = blockIn(unread, name);
    const values = withoutReplacedBy(given ? withoutGivenTables(above, given) : above, blockIn(merged, name) ?? {});
    found.set(name, values);
    return values;
  };
  for (const name of Object.keys(merged)) {
    const values = valuesFor(name);
    if (name !== KIND_DEFAULTS && values !== kind) setStructField(kinds, name, values);
  }
  return kinds;
}

export const kindValuesFor = (kinds: StyleTable | undefined, name: string): Struct =>
  (kinds && (blockIn(kinds, name) ?? blockIn(kinds, KIND_DEFAULTS))) ?? {};

export function styleOriginsOf({ builtin = {}, contributed, merged, amendmentsOf, unread }: StyleSources): StyleOrigins {
  const authored: StyleTable = {};
  let kept = builtin;
  for (const name of Object.keys(merged)) {
    if (name === KIND_DEFAULTS) continue;
    let own: Record<string, any> | undefined;
    for (const table of contributed) {
      if (!table || !Object.hasOwn(table, name)) continue;
      own = own ? inheritDefaults(own, table[name], true) : table[name];
    }
    const amendments = amendmentsOf(name);
    if (amendments) own = amendedByAll(own ?? {}, amendments);
    if (own) setStructField(authored, name, own);
    if (amendments?.some(({ mode }) => mode === "replace") && Object.hasOwn(kept, name)) {
      if (kept === builtin) kept = { ...builtin };
      delete kept[name];
    }
  }
  const unreadIn = (name: string): Struct | undefined => (Object.hasOwn(unread, name) ? unread[name] : undefined);
  for (const name of Object.keys(unread)) {
    if (!Object.hasOwn(kept, name)) continue;
    if (kept === builtin) kept = { ...builtin };
    setStructField(kept, name, withoutGivenTables(kept[name], unread[name]));
  }
  const ownIn = (styles: StyleTable, name: string): Struct => (Object.hasOwn(styles, name) ? styles[name] : { $type: "style", $name: name });
  const shown = withParents(authored, merged, (parent, name, parentName) =>
    inheritParent(without(withoutGivenLists(parent, unreadIn(parentName)), ownIn(kept, name), true), ownIn(authored, name), unreadIn(name), true),
  );
  const beneath = withParents(kept, merged, (parent, name) => inheritDefaults(withoutGivenTables(parent, unreadIn(name)), ownIn(kept, name), true));
  const kinds = kindValuesOf(merged, unread);
  return { builtin: builtinBeneath(beneath, shown), authored: shown, ...(kinds ? { kinds } : {}) };
}
