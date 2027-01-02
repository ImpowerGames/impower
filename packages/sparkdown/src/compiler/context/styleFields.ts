import { own } from "../../morph/own";
import { setStructField } from "../../program/StructDefinition";
import { isStructMap, styleSpelling } from "../syntax/inheritDefaults";

export type Struct = Record<string, unknown>;

export const blockIn = (fields: Struct, key: string): Struct | undefined => {
  const block = own(fields, key);
  return isStructMap(block) ? block : undefined;
};

export const plainFields = (fields: Struct): Struct => Object.fromEntries(Object.entries(fields).filter(([key]) => !key.startsWith("$")));

export const isRule = (field: unknown): boolean => isStructMap(field) && !Object.hasOwn(field, "$name");

type Arrange = (keys: readonly string[], placed: readonly string[], isFieldRule: (key: string) => boolean) => string[];

const inTurn: Arrange = (keys, placed) => {
  const known = new Set(placed);
  const turns = placed.values();
  return keys.map((key) => (known.has(key) ? turns.next().value! : key));
};

export const inSlots: Arrange = (keys, placed, isFieldRule) => {
  const isPlain = (key: string) => !isFieldRule(key);
  const plain = inTurn(keys.filter(isPlain), placed.filter(isPlain), isFieldRule).values();
  const rules = inTurn(keys.filter(isFieldRule), placed.filter(isFieldRule), isFieldRule).values();
  return keys.map((key) => (isFieldRule(key) ? rules : plain).next().value!);
};

export const rulesLast: Arrange = (keys, placed, isFieldRule) => {
  const isPlain = (key: string) => !isFieldRule(key);
  return [...inTurn(keys.filter(isPlain), placed.filter(isPlain), isFieldRule), ...placed.filter(isFieldRule), ...keys];
};

export function inPlacesOf(places: Struct, fields: Struct, arrange = inTurn): Struct {
  const keys = Object.keys(fields);
  const placed = Object.keys(places).filter((key) => Object.hasOwn(fields, key));
  const isFieldRule = (key: string) => isRule(fields[key]);
  const order = new Set(arrange(keys, placed, isFieldRule));
  const ordered: Struct = {};
  for (const key of order) {
    const [block, place] = [blockIn(fields, key), blockIn(places, key)];
    setStructField(ordered, key, block && (place || isFieldRule(key)) ? inPlacesOf(place ?? {}, block, arrange) : fields[key]);
  }
  const isSame = [...order].every((key, i) => key === keys[i] && ordered[key] === fields[key]);
  return isSame ? fields : ordered;
}

const plainSpellings = (fields: Struct): Set<string> =>
  new Set(Object.entries(fields).flatMap(([key, field]) => (isRule(field) ? [] : [styleSpelling(key) ?? key])));

export const withoutSpellingsOf = (fields: Struct, taken: Struct): Struct => {
  const spellings = plainSpellings(taken);
  return Object.fromEntries(Object.entries(fields).filter(([key, field]) => isRule(field) || !spellings.has(styleSpelling(key) ?? key)));
};

export function without(fields: Struct, taken: Struct, styled = false): Struct {
  const left: Struct = {};
  for (const [key, field] of Object.entries(styled ? withoutSpellingsOf(fields, taken) : fields)) {
    if (!Object.hasOwn(taken, key)) {
      setStructField(left, key, field);
      continue;
    }
    const [block, takenBlock] = [blockIn(fields, key), blockIn(taken, key)];
    const rest = block && takenBlock ? without(block, takenBlock, styled) : {};
    if (Object.keys(rest).length > 0) setStructField(left, key, rest);
  }
  return left;
}
