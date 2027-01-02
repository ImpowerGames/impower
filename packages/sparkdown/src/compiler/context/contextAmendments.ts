import { setStructField } from "../../program/StructDefinition";
import { KIND_DEFAULTS } from "../syntax/amendSyntax";
import { getContextEntry, GIVEN_TABLE, ResolvedContextValue, setContextEntry } from "../syntax/contextEntries";
import { isConfigDefineKind, isTreeEntry } from "../syntax/defineSyntax";
import type { ClearedKeys, DefinitionAmendment } from "../types/definitionTypes";
import { inheritDefaults, isStructMap, withoutCleared } from "../syntax/inheritDefaults";
import { namesDefinition, namesLook } from "../types/mergedBlock";

type Struct = Record<string, unknown>;
type Definitions = { [type: string]: { [name: string]: any } };

const VARIABLE = "\u0000variable";

const hiddenFields = (existing: Struct): Struct =>
  Object.fromEntries(Object.entries(existing).filter(([key]) => key.startsWith("$")));

function withVariables(struct: Struct, variables: Struct): Struct {
  const marked: Struct = { ...struct };
  for (const [key, variable] of Object.entries(variables)) {
    const own = Object.hasOwn(struct, key) ? struct[key] : undefined;
    if (own !== undefined && !(isStructMap(own) && isStructMap(variable))) continue;
    setStructField(marked, key, isStructMap(variable) ? withVariables(isStructMap(own) ? own : {}, variable) : VARIABLE);
  }
  return marked;
}

function withoutMarks(struct: Struct): Struct {
  const kept: Struct = {};
  for (const [key, value] of Object.entries(struct)) {
    if (value === VARIABLE) continue;
    setStructField(kept, key, isStructMap(value) ? withoutMarks(value) : value);
  }
  return kept;
}

function withLists(struct: Struct, cleared: ClearedKeys = {}): Struct {
  const kept: Struct = {};
  for (const [key, value] of Object.entries(struct)) setStructField(kept, key, asList(value, cleared[key]));
  return kept;
}

function asList(value: unknown, cleared: ClearedKeys | true = {}): unknown {
  if (!isStructMap(value) || value instanceof ResolvedContextValue) return value;
  const within = cleared === true ? {} : cleared;
  const keys = Object.keys(value).filter((key) => value[key] !== VARIABLE || within[key] !== true);
  const items = keys.map((_, i) => (Object.hasOwn(value, String(i + 1)) ? value[String(i + 1)] : VARIABLE));
  return items.length > 0 && !items.includes(VARIABLE) ? items.map((item, i) => asList(item, within[String(i + 1)])) : withLists(value, within);
}

export function withoutGivenTables(parent: Struct, variables: Struct = {}): Struct {
  const kept = { ...parent };
  for (const [key, variable] of Object.entries(variables)) {
    const block = Object.hasOwn(parent, key) ? parent[key] : undefined;
    if (!isStructMap(block)) continue;
    if (!isStructMap(variable) || Object.hasOwn(variable, GIVEN_TABLE)) delete kept[key];
    else setStructField(kept, key, withoutGivenTables(block, variable));
  }
  return kept;
}

export function withoutGivenLists(struct: Struct, variables: Struct = {}, styled = true): Struct {
  const kept = { ...struct };
  for (const [key, variable] of Object.entries(variables)) {
    if (!Object.hasOwn(struct, key)) continue;
    const block = isStructMap(variable) && isStructMap(struct[key]) ? struct[key] : undefined;
    if (variable === GIVEN_TABLE || (styled && block && namesDefinition(block))) delete kept[key];
    else if (block) setStructField(kept, key, withoutGivenLists(block, variable as Struct, styled));
  }
  return kept;
}

export const inheritParent = (parent: Struct, own: Struct, unread: Struct | undefined, styled = false): Struct =>
  unread ? withoutMarks(inheritDefaults(withoutGivenTables(parent, unread), withVariables(own, unread), styled)) : inheritDefaults(parent, own, styled);

export function unreadFields(contributed: readonly Definitions[], amendments: readonly DefinitionAmendment[]): Definitions {
  const unread: Definitions = {};
  const mark = (type: string, name: string, before: Struct | undefined, variables: Struct = {}) =>
    setContextEntry(unread, type, name, inheritDefaults(before ?? {}, variables));
  for (const definitions of contributed) {
    for (const [type, structs] of Object.entries(definitions)) {
      for (const [name, variables] of Object.entries(structs)) mark(type, name, getContextEntry(unread, type, name), variables);
    }
  }
  for (const { mode, type, name, variables, cleared = {} } of amendments) {
    if (isConfigDefineKind(type)) continue;
    const written = getContextEntry(unread, type, name);
    const before = written && withoutCleared(written, cleared);
    if (before || variables) mark(type, name, mode === "override" ? before : undefined, variables);
  }
  return unread;
}

const isNumberKey = (key: string): boolean => /^-?\d+$/.test(key);

const nilsIn = (cleared: ClearedKeys): Struct =>
  Object.fromEntries(
    Object.entries(cleared)
      .filter(([key, inner]) => inner !== true || !isNumberKey(key))
      .map(([key, inner]) => [key, inner === true ? null : nilsIn(inner)]),
  );

function withHeldNils(merged: Struct, before: Struct, cleared: ClearedKeys): Struct {
  const kept = { ...merged };
  for (const [key, inner] of Object.entries(cleared)) {
    const held = Object.hasOwn(before, key) ? before[key] : undefined;
    const value = Object.hasOwn(kept, key) ? kept[key] : undefined;
    if (inner === true || !isStructMap(held) || namesLook(held) || !isStructMap(value)) continue;
    const name = held["$name"] === undefined ? null : hiddenFields(held);
    setStructField(kept, key, name ? { ...name, ...inheritDefaults(value, nilsIn(inner)) } : withHeldNils(value, held, inner));
  }
  return kept;
}

function mergedAmendment(before: Struct, { type, struct, variables, cleared }: DefinitionAmendment): Struct {
  const existing = cleared ? withoutCleared(before, cleared) : before;
  const merged = variables
    ? withoutMarks(withLists(inheritDefaults(existing, withVariables(struct, variables), type === "style"), cleared))
    : withLists(inheritDefaults(existing, struct, type === "style"));
  return { ...hiddenFields(existing), ...(cleared ? withHeldNils(merged, before, cleared) : merged) };
}

function amendedEntry(existing: Struct, amendment: DefinitionAmendment): Struct {
  const { mode, struct, tree } = amendment;
  if (mode === "override") return mergedAmendment(existing, amendment);
  if (tree || existing["$extends"] === undefined) return struct;
  return { $extends: existing["$extends"], ...struct };
}

const takesAmendment = (definitions: Definitions, { type, name, tree }: DefinitionAmendment): boolean =>
  tree === true ||
  ((isConfigDefineKind(type) || getContextEntry(definitions, type, KIND_DEFAULTS) !== undefined) &&
    !isTreeEntry(type, getContextEntry(definitions, type, name)));

export type TargetAmendments = readonly [DefinitionAmendment, ...DefinitionAmendment[]];

export const amendedByAll = (existing: Struct, amendments: TargetAmendments): Struct =>
  amendments.reduce(amendedEntry, existing);

export const amendedFile = (existing: Struct, amendments: TargetAmendments): Struct =>
  amendments
    .slice(Math.max(0, amendments.findLastIndex(({ mode }) => mode === "replace")))
    .reduce(mergedAmendment, existing);

export function amendmentsByTarget(
  definitions: Definitions,
  amendments: readonly DefinitionAmendment[],
): Map<string, TargetAmendments> {
  const targets = new Map<string, [DefinitionAmendment, ...DefinitionAmendment[]]>();
  for (const amendment of amendments) {
    if (!takesAmendment(definitions, amendment)) continue;
    const key = `${amendment.type}/${amendment.name}`;
    const found = targets.get(key);
    if (found) found.push(amendment);
    else targets.set(key, [amendment]);
  }
  return targets;
}

export function amendedDefinitions(
  definitions: Definitions | undefined,
  amendments: readonly DefinitionAmendment[],
): Definitions | undefined {
  let amended = definitions;
  for (const amendment of amendments) {
    const { type, name, tree } = amendment;
    const existing = getContextEntry(amended, type, name);
    if (!isStructMap(existing) || (!tree && isTreeEntry(type, existing))) continue;
    amended = { ...amended, [type]: { ...amended![type], [name]: amendedEntry(existing, amendment) } };
  }
  return amended;
}
