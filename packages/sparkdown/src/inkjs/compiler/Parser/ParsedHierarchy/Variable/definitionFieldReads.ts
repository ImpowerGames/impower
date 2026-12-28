import { ANY_FIELD, blockKey, fieldKey, parentKey } from "../../../../../program/fieldWrites";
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

type Answer = boolean | null;

const INHERITED: Answer = null;

function builtinHolds(value: unknown, path: readonly string[]): Answer {
  let held = value;
  for (const field of path) {
    if (!held || typeof held !== "object" || Array.isArray(held)) return false;
    if (!Object.hasOwn(held, field)) return INHERITED;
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

function scriptHolds(facts: DefinitionFacts, table: string, path: readonly string[]): Answer {
  if (writesAlong(facts, table, path)) return true;
  let holder = table;
  for (const field of path) {
    holder = fieldKey(holder, field);
    if (!facts.writes(holder)) return INHERITED;
    if (!facts.writes(blockKey(holder))) return false;
  }
  return INHERITED;
}

function parentOf(facts: DefinitionFacts, kind: string, name: string): string {
  const table = fieldKey(kind, name);
  const declaration = facts.writes(parentKey(table)) ? facts.declarationOf(kind, name) : null;
  const parent = (declaration && definitionIn(declaration)?.parent) ?? "";
  if (parent) facts.writes(parentKey(table, parent));
  return parent;
}

export const definitionHoldsField = (facts: DefinitionFacts, kind: string, name: string, path: readonly string[]): boolean =>
  definitionHolds(facts, kind, name, path, new Set()) ?? false;

function definitionHolds(facts: DefinitionFacts, kind: string, name: string, path: readonly string[], seen: Set<string>): Answer {
  const table = kind ? fieldKey(kind, name) : name;
  if (seen.has(table)) return INHERITED;
  seen.add(table);
  const builtin = kind ? builtinDefinition(facts, kind, name) : builtinDefinition(facts, name, KIND_DEFAULTS);
  const own = scriptHolds(facts, table, path) ?? (builtin === undefined ? INHERITED : builtinHolds(builtin, path));
  if (own !== INHERITED || !kind) return own;
  const parent = parentOf(facts, kind, name);
  return (parent ? definitionHolds(facts, kind, parent, path, seen) : INHERITED) ?? definitionHolds(facts, "", kind, path, seen);
}
