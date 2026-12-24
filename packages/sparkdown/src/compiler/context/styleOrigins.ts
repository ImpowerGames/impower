import { setStructField } from "../../program/StructDefinition";
import { sameContextEntry } from "../syntax/contextEntries";
import { inheritDefaults, isStructMap } from "../syntax/inheritDefaults";
import type { StyleOrigins, StyleTable } from "../types/programTypes";
import { amendedByAll, type TargetAmendments } from "./contextAmendments";

export interface StyleSources {
  builtin: StyleTable | undefined;
  contributed: readonly (StyleTable | undefined)[];
  merged: StyleTable;
  amendmentsOf(name: string): TargetAmendments | undefined;
}

const isEmpty = (value: unknown): boolean => value == null || value === "";

export function builtinBeneath(builtin: StyleTable, authored: StyleTable): StyleTable {
  let kept = builtin;
  for (const [key, value] of Object.entries(authored)) {
    if (key.startsWith("$") || !Object.hasOwn(builtin, key)) continue;
    const before = builtin[key];
    const after = isStructMap(before) && isStructMap(value) ? builtinBeneath(before, value) : before;
    if (!isEmpty(value) && after === before) continue;
    if (kept === builtin) kept = { ...builtin };
    if (isEmpty(value)) delete kept[key];
    else setStructField(kept, key, after);
  }
  return kept;
}

function sameStyles(before: StyleTable | undefined, after: StyleTable, same: (a: unknown, b: unknown) => boolean): boolean {
  if (!before) return false;
  const names = Object.keys(after);
  const held = Object.keys(before);
  return names.length === held.length && names.every((name, i) => held[i] === name && same(before[name], after[name]));
}

export function styleOriginsOf(
  { builtin = {}, contributed, merged, amendmentsOf }: StyleSources,
  before: StyleOrigins | undefined,
): StyleOrigins {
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
  kept = builtinBeneath(kept, authored);
  const origins = {
    builtin: sameStyles(before?.builtin, kept, (a, b) => a === b) ? before!.builtin : kept,
    authored: sameStyles(before?.authored, authored, sameContextEntry) ? before!.authored : authored,
  };
  return before && origins.builtin === before.builtin && origins.authored === before.authored ? before : origins;
}
