import { ANY_FIELD, fieldKey, parentKey } from "../../../../../program/fieldWrites";
import type { VariableAssignment } from "./VariableAssignment";
import { definitionIn } from "./definedFields";

export type BuiltinDefinitions = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

export interface DefinitionFacts {
  writes(key: string): boolean;
  declarationOf(kind: string, name: string): VariableAssignment | null;
  readonly builtins: BuiltinDefinitions | undefined;
}

const KIND_DEFAULTS = "$default";

function builtinDefinition({ builtins }: DefinitionFacts, kind: string, name: string): unknown {
  const kindIn = builtins && Object.hasOwn(builtins, kind) ? builtins[kind]! : undefined;
  return kindIn && Object.hasOwn(kindIn, name) ? kindIn[name] : undefined;
}

export const isBuiltinDefinition = (facts: DefinitionFacts, kind: string, name: string): boolean =>
  builtinDefinition(facts, kind, name) !== undefined;

function holdsAlong(value: unknown, path: readonly string[]): boolean {
  let held = value;
  for (const field of path) {
    if (!held || typeof held !== "object" || !Object.hasOwn(held, field)) return false;
    held = (held as Record<string, unknown>)[field];
  }
  return true;
}

function writesAlong({ writes }: DefinitionFacts, table: string, path: readonly string[]): boolean {
  let holder = table;
  let holdsUnknownFields = false;
  for (const field of path) {
    holdsUnknownFields = writes(fieldKey(holder, ANY_FIELD)) || holdsUnknownFields;
    holder = fieldKey(holder, field);
  }
  return writes(holder) || holdsUnknownFields;
}

function parentsOf(facts: DefinitionFacts, kind: string, name: string): [kind: string, name: string][] {
  const table = kind ? fieldKey(kind, name) : name;
  const declaration = facts.declarationOf(kind, name);
  const parent = facts.writes(parentKey(table)) && declaration ? definitionIn(declaration)?.parent : "";
  const own: [string, string][] = kind ? [["", kind]] : [];
  if (!parent) return own;
  facts.writes(parentKey(table, parent));
  return [...(kind ? ([[kind, parent]] as [string, string][]) : []), ["", parent], ...own];
}

export function definitionHoldsField(
  facts: DefinitionFacts,
  kind: string,
  name: string,
  path: readonly string[],
  seen = new Set<string>(),
): boolean {
  const table = kind ? fieldKey(kind, name) : name;
  if (seen.has(table)) return false;
  seen.add(table);
  const builtin = kind ? builtinDefinition(facts, kind, name) : builtinDefinition(facts, name, KIND_DEFAULTS);
  if (writesAlong(facts, table, path.slice(0, 1))) return writesAlong(facts, table, path);
  if (holdsAlong(builtin, path.slice(0, 1))) return holdsAlong(builtin, path);
  return parentsOf(facts, kind, name).some(([parentKind, parent]) =>
    definitionHoldsField(facts, parentKind, parent, path, seen),
  );
}
