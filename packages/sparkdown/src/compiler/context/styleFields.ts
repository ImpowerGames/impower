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
