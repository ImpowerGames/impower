import { setStructField } from "../../program/StructDefinition";
import { inheritDefaults, isStructMap, styleSpelling } from "../syntax/inheritDefaults";
import type { StyleOrigins, StyleTable } from "../types/programTypes";
import { amendedByAll, inheritParent, withoutGivenTables, type TargetAmendments } from "./contextAmendments";
import { without, type Struct } from "./styleFields";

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

export function builtinBeneath(builtin: StyleTable, authored: StyleTable): StyleTable {
  let kept = builtin;
  for (const [key, value] of Object.entries(authored)) {
    if (key.startsWith("$")) continue;
    if (isEmpty(value)) {
      const emptied = new Set(spelledAs(kept, key));
      if (emptied.size > 0) kept = Object.fromEntries(Object.entries(kept).filter(([name]) => !emptied.has(name)));
      continue;
    }
    const before = Object.hasOwn(builtin, key) ? builtin[key] : undefined;
    const after = isStructMap(before) && isStructMap(value) ? builtinBeneath(before, value) : before;
    if (after === before) continue;
    if (kept === builtin) kept = { ...builtin };
    setStructField(kept, key, after);
  }
  return kept;
}

function withParents(styles: StyleTable, merged: StyleTable, inherit: (parent: Struct, name: string) => Struct): StyleTable {
  const children = Object.keys(merged).filter((name) => parentNameOf(merged[name]));
  if (children.length === 0) return styles;
  const found = new Map<string, Struct | undefined>();
  const styleOf = (name: string): Struct | undefined => {
    if (found.has(name)) return found.get(name);
    const own: Struct | undefined = Object.hasOwn(styles, name) ? styles[name] : undefined;
    found.set(name, own);
    const parent = Object.hasOwn(merged, name) ? parentNameOf(merged[name]) : undefined;
    const inherited = parent === undefined ? undefined : styleOf(parent);
    const style = inherited ? inherit(inherited, name) : own;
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

export function styleOriginsOf({ builtin = {}, contributed, merged, amendmentsOf, unread }: StyleSources): StyleOrigins {
  const authored: StyleTable = {};
  let kept = builtin;
  for (const name of Object.keys(merged)) {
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
  const ownIn = (styles: StyleTable, name: string): Struct => (Object.hasOwn(styles, name) ? styles[name] : { $type: "style", $name: name });
  const unreadIn = (name: string): Struct | undefined => (Object.hasOwn(unread, name) ? unread[name] : undefined);
  const shown = withParents(authored, merged, (parent, name) =>
    inheritParent(without(parent, ownIn(kept, name), true), ownIn(authored, name), unreadIn(name), true),
  );
  const beneath = withParents(kept, merged, (parent, name) => inheritDefaults(withoutGivenTables(parent, unreadIn(name)), ownIn(kept, name), true));
  return { builtin: builtinBeneath(beneath, shown), authored: shown };
}
