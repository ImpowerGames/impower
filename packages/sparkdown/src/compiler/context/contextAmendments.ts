import { setStructField } from "../../program/StructDefinition";
import { KIND_DEFAULTS } from "../syntax/amendSyntax";
import { getContextEntry } from "../syntax/contextEntries";
import { isConfigDefineKind, OWN_KEYWORD_KINDS } from "../syntax/defineSyntax";
import type { DefinitionAmendment } from "../types/definitionTypes";
import { inheritDefaults, isStructMap } from "../syntax/inheritDefaults";
import { structTypeKeyword } from "../syntax/ruleNames";

type Struct = Record<string, unknown>;
type Definitions = { [type: string]: { [name: string]: any } };

const VARIABLE = "\u0000variable";

const hiddenFields = (existing: Struct): Struct =>
  Object.fromEntries(Object.entries(existing).filter(([key]) => key.startsWith("$")));

function withVariables(struct: Struct, variables: Struct): Struct {
  const marked: Struct = { ...struct };
  for (const [key, variable] of Object.entries(variables)) {
    const own = Object.hasOwn(struct, key) ? struct[key] : undefined;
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

function mergedAmendment(existing: Struct, { type, struct, variables }: DefinitionAmendment): Struct {
  const merged = variables
    ? withoutMarks(inheritDefaults(existing, withVariables(struct, variables), type === "style"))
    : inheritDefaults(existing, struct, type === "style");
  return { ...hiddenFields(existing), ...merged };
}

function amendedEntry(existing: Struct, amendment: DefinitionAmendment): Struct {
  const { mode, type, struct } = amendment;
  if (mode === "override") return mergedAmendment(existing, amendment);
  if (OWN_KEYWORD_KINDS.has(structTypeKeyword(type)) || existing["$extends"] === undefined) return struct;
  return { $extends: existing["$extends"], ...struct };
}

export const takesAmendments = (definitions: Definitions, type: string): boolean =>
  isConfigDefineKind(type) ||
  OWN_KEYWORD_KINDS.has(structTypeKeyword(type)) ||
  getContextEntry(definitions, type, KIND_DEFAULTS) !== undefined;

type TargetAmendments = readonly [DefinitionAmendment, ...DefinitionAmendment[]];

export const amendedByAll = (existing: Struct, amendments: TargetAmendments): Struct =>
  amendments.reduce(amendedEntry, existing);

export const amendedFile = (existing: Struct, amendments: TargetAmendments): Struct =>
  amendments
    .slice(Math.max(0, amendments.findLastIndex(({ mode }) => mode === "replace")))
    .reduce(mergedAmendment, existing);

export function amendmentsByTarget(amendments: readonly DefinitionAmendment[]): Map<string, TargetAmendments> {
  const targets = new Map<string, [DefinitionAmendment, ...DefinitionAmendment[]]>();
  for (const amendment of amendments) {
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
    const { type, name } = amendment;
    const existing = getContextEntry(amended, type, name);
    if (!isStructMap(existing)) continue;
    amended = { ...amended, [type]: { ...amended![type], [name]: amendedEntry(existing, amendment) } };
  }
  return amended;
}
