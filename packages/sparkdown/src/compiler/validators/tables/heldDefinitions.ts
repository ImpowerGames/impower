import type { ConfigValue } from "../../lower/define/configDefineReading";
import { listedKeyframes } from "../../lower/define/definitionShape";
import { KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { OWN_KEYWORD_KINDS } from "../../syntax/defineSyntax";
import type { UndeclaredProperty } from "../../typecheck/bridge/unitDiagnostics";
import type { ProjectReadView } from "../contracts";
import { DEFINED_ENTRY } from "../inputTables";
import {
  chainNames,
  isNamedByType,
  isRecursiveType,
  ITEM,
  knownDefinitionProperties,
  type KnownDefinitionProperties,
  knownProperty,
  ownValue,
  type PropertySuggestion,
  suggestedProperty,
  takesNewKeys,
} from "./definitionProperties";

export interface Level {
  type: string;
  name: string;
  path: readonly string[];
  known: KnownDefinitionProperties;
  isHeld: boolean;
  amends: boolean;
  isOpen: boolean;
}

export const ownLevel = (read: ProjectReadView, type: string, name: string, amends: boolean): Level => ({
  type,
  name,
  path: [],
  known: knownDefinitionProperties(read, type, name, [], amends),
  isHeld: false,
  amends,
  isOpen: false,
});

const heldLevel = (read: ProjectReadView, type: string, name: string): Level => {
  const known = knownDefinitionProperties(read, type, name, [], true);
  const isOpen = !known.described || OWN_KEYWORD_KINDS.has(type) || isRecursiveType(read, type);
  return { type, name, path: [], known, isHeld: true, amends: true, isOpen };
};

const inside = (read: ProjectReadView, level: Level, segment: string): Level => {
  const { type, name, amends } = level;
  const path = [...level.path, segment];
  return { ...level, path, known: knownDefinitionProperties(read, type, name, path, amends) };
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
  levels.reduce((listed, { type, path }) => listedKeyframes(type, path, listed), value);

export const isDescribed = ({ isOpen, known: { described, written } }: Level): boolean =>
  isOpen || described || (written !== undefined && (!written.kinds || written.listed || written.keys.length > 0));

export const takesAnyKey = ({ isOpen, known }: Level): boolean => isOpen || known.open || (takesNewKeys(known) && !known.written?.kinds);

export const namesKey = ({ known, type }: Level, key: string): boolean => knownProperty(known, type, key) !== undefined || isNamedByType(known, key);

const suggestedAt = (read: ProjectReadView, { type, name, path, known, amends }: Level, around: readonly string[], key: string): PropertySuggestion | undefined => {
  const suggestion = suggestedProperty(read, type, name, path, key, amends, known.written?.keys);
  if (!suggestion?.path) return suggestion;
  const isInside = path.every((segment, at) => suggestion.path![at] === segment);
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
  return heldFirst(levels).map(({ type, name, path }) => ({ type, path: [name, ...path], key, ...(kinds ? { kinds } : {}) }));
};
