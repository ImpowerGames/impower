import type { ConfigField, ConfigValue } from "../../lower/define/configDefineReading";
import { listedKeyframes } from "../../lower/define/definitionShape";
import { KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { OWN_KEYWORD_KINDS } from "../../syntax/defineSyntax";
import { type FixedFields, isFixedKeyframe } from "../../syntax/fixedFields";
import { holdsKeyframes } from "../../syntax/keyframePositions";
import { isConstantLiteral } from "../../typecheck/bridge/luauLexUtils";
import type { UndeclaredProperty } from "../../typecheck/bridge/unitDiagnostics";
import { type AstExpr, AstExprConstantNil, AstExprGroup, AstExprUnary, UnaryOp } from "../../typecheck/luau/Ast";
import type { ProjectReadView } from "../contracts";
import { DEFINED_ENTRY } from "../inputTables";
import {
  chainNames,
  fixedFieldsIn,
  isNamedByType,
  isRecursiveType,
  ITEM,
  knownDefinitionProperties,
  type KnownDefinitionProperties,
  type KnownProperty,
  knownProperty,
  ownValue,
  type PropertySuggestion,
  suggestedFixedField,
  suggestedProperty,
  takesNewKeys,
} from "./definitionProperties";

export type KeyedField = Exclude<ConfigField, { kind: "item" }>;

export interface Level {
  type: string;
  name: string;
  path: readonly string[];
  known: KnownDefinitionProperties;
  fixed: FixedFields | undefined;
  isHeld: boolean;
  amends: boolean;
  isOpen: boolean;
}

export const ownLevel = (read: ProjectReadView, type: string, name: string, amends: boolean): Level => ({
  type,
  name,
  path: [],
  known: knownDefinitionProperties(read, type, name, [], amends),
  fixed: fixedFieldsIn(type, []),
  isHeld: false,
  amends,
  isOpen: false,
});

const heldLevel = (read: ProjectReadView, type: string, name: string): Level => {
  const known = knownDefinitionProperties(read, type, name, [], true);
  const isOpen = !known.described || OWN_KEYWORD_KINDS.has(type) || isRecursiveType(read, type);
  return { type, name, path: [], known, fixed: fixedFieldsIn(type, []), isHeld: true, amends: true, isOpen };
};

const inside = (read: ProjectReadView, level: Level, segment: string): Level => {
  const { type, name, amends } = level;
  const path = [...level.path, isFixedKeyframe(type, level.path, segment) ? ITEM : segment];
  return { ...level, path, known: knownDefinitionProperties(read, type, name, path, amends), fixed: fixedFieldsIn(type, path) };
};

const entriesOf = (read: ProjectReadView, { type, name, amends }: Level): unknown[] => {
  const defined = amends ? undefined : read.get(DEFINED_ENTRY, [type, name]);
  const merged = defined === undefined ? read.entry(type, name) : undefined;
  if (merged !== undefined) return [merged];
  const inherited = chainNames(read, type, name).filter((link) => link !== name);
  return [defined, ...inherited.reverse().map((link) => read.entry(type, link))];
};

const definitionAt = (read: ProjectReadView, level: Level): Level | undefined => {
  if (level.path.includes(ITEM)) return undefined;
  for (const entry of entriesOf(read, level)) {
    const value = level.path.reduce<unknown>(ownValue, entry);
    const [type, name] = [ownValue(value, "$type"), ownValue(value, "$name")];
    if (typeof type === "string" && typeof name === "string") return heldLevel(read, type, name);
  }
  return undefined;
};

const heldAt = (read: ProjectReadView, level: Level): Level[] => {
  if (level.isOpen) return [];
  const held = definitionAt(read, level);
  return [...(held ? [held] : []), ...(level.known.written?.kinds ?? []).map((kind) => heldLevel(read, kind, KIND_DEFAULTS))];
};

const distinct = (levels: readonly Level[]): Level[] => {
  const found = new Map<string, Level>();
  for (const level of levels) {
    const place = JSON.stringify([level.type, level.name, level.path]);
    if (!found.has(place)) found.set(place, level);
  }
  return [...found.values()];
};

export const levelsInside = (read: ProjectReadView, levels: readonly Level[], segment: string): Level[] => {
  const stepped = levels.map((level) => inside(read, level, segment));
  return distinct([...stepped, ...stepped.flatMap((level) => heldAt(read, level))]);
};

export const levelsAt = (read: ProjectReadView, type: string, name: string, path: readonly string[], amends: boolean): Level[] =>
  path.reduce<Level[]>((levels, segment) => levelsInside(read, levels, segment), [ownLevel(read, type, name, amends)]);

export const listedIn = (levels: readonly Level[], value: ConfigValue): ConfigValue =>
  levels.reduce((listed, { type, path, isHeld }) => listedKeyframes(type, path, listed, isHeld), value);

const isFixedPlace = ({ names, entry }: FixedFields): boolean => names.length > 0 || entry !== undefined;

export const isDescribed = ({ isOpen, fixed, known: { described, written } }: Level): boolean =>
  isOpen || (fixed !== undefined && isFixedPlace(fixed)) || described || (written !== undefined && (!written.kinds || written.listed || written.keys.length > 0));

export const takesAnyKey = ({ isOpen, known, fixed }: Level): boolean =>
  isOpen || (!fixed && (known.open || (takesNewKeys(known) && !known.written?.kinds)));

const givesNamesInside = (read: ProjectReadView, levels: readonly Level[], key: string): boolean => {
  const open = levels.filter(takesAnyKey);
  return open.length > 0 && open.every((level) => inside(read, level, key).known.written !== undefined);
};

export const levelsInField = (read: ProjectReadView, levels: readonly Level[], field: Exclude<ConfigField, { kind: "pending" }>): Level[] => {
  if (field.kind === "item") return levelsInside(read, levels, ITEM);
  const isKnown = levels.some((level) => namesKey(level, field));
  return isKnown || givesNamesInside(read, levels, field.key) ? levelsInside(read, levels, field.key) : [];
};

const isScalarLiteral = (expr: AstExpr): boolean =>
  expr instanceof AstExprGroup || (expr instanceof AstExprUnary && expr.op === UnaryOp.Minus)
    ? isScalarLiteral(expr.expr)
    : isConstantLiteral(expr) && !(expr instanceof AstExprConstantNil);

const holdsScalar = (field: KeyedField): boolean => field.kind === "field" && field.value.kind === "scalar" && isScalarLiteral(field.value.expr);

export const namesKey = ({ known, fixed, type }: Level, field: KeyedField): boolean =>
  fixed ? fixed.takes(field.key, holdsScalar(field)) : knownProperty(known, type, field.key) !== undefined || isNamedByType(known, field.key);

export const declaredAt = ({ known, fixed, type }: Level, key: string): KnownProperty | undefined =>
  knownProperty(known, type, key) ?? (fixed?.names.includes(key) ? { key, owner: { type }, ownedHere: false } : undefined);

const suggestedAt = (read: ProjectReadView, { type, name, path, known, fixed, amends }: Level, around: readonly string[], key: string): PropertySuggestion | undefined => {
  const suggestion = fixed ? suggestedFixedField(type, path, key) : suggestedProperty(read, type, name, path, key, amends, known.written?.keys);
  if (!suggestion?.path) return suggestion;
  const isInside = path.every((segment, at) => suggestion.path![at] === segment);
  if (isInside && holdsKeyframes(type, path)) return undefined;
  return { ...suggestion, path: [...around, ...suggestion.path], blocks: [...(isInside ? [] : around), ...(suggestion.blocks ?? [])] };
};

const heldFirst = ([own, ...held]: readonly Level[]): Level[] => [...held.filter(isDescribed), own!];

export const suggestedIn = (read: ProjectReadView, levels: readonly Level[], key: string): PropertySuggestion | undefined => {
  const { path } = levels[0]!;
  for (const level of heldFirst(levels)) {
    const suggestion = suggestedAt(read, level, path.slice(0, path.length - level.path.length), key);
    if (suggestion) return suggestion;
  }
  return undefined;
};

export const heldKinds = (levels: readonly Level[]): string[] | undefined => {
  const kinds = heldFirst(levels).flatMap(({ type, isHeld }) => (isHeld ? type : []));
  return kinds.length > 0 ? [...new Set(kinds)] : undefined;
};

export const undeclaredIn = (levels: readonly Level[], key: string): UndeclaredProperty[] => {
  const kinds = heldKinds(levels);
  return heldFirst(levels).map(({ type, name, path, fixed }) => ({ type, path: [name, ...path], key, ...(kinds ? { kinds } : {}), ...(fixed ? { hasFixedFields: true } : {}) }));
};
