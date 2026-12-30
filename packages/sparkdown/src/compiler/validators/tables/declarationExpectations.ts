import {
  type DeclaredProperty,
  expectedPropertyPath,
  getExpectedSelectorTypes,
  optionalValueAt,
  schemaOptionsAt,
} from "../getExpectedSelectorTypes";
import { getCssWideKeyword } from "../../../../../sparkle-style-transformer/src/utils/getCssWideKeyword";
import { storyTextOf } from "../../../display/storyParts";
import type { DerivedTable } from "../contracts";
import { sameStrings, WRITTEN_VALUES } from "../inputTables";

export type DeclarationKey = readonly [type: string, name: string, property: string];

const declarationOf = ([type, name, property]: DeclarationKey) => ({ modifier: "", type, name, property });

const declaredOf = ([type, name, property]: DeclarationKey): DeclaredProperty | undefined =>
  type && property ? { type, name, property } : undefined;

export const declarationKeyOf = (
  declaration: { type?: string; name?: string; property?: string } | undefined,
): DeclarationKey => [declaration?.type ?? "", declaration?.name ?? "", declaration?.property ?? ""];

export const EXPECTED_SELECTOR_TYPES: DerivedTable<DeclarationKey, readonly string[]> = {
  name: "expectedSelectorTypes",
  compute: (key, read) => getExpectedSelectorTypes(read, declarationOf(key)),
  equal: sameStrings,
};

export interface AssignedValueType {
  typeOf: string;
  holdsNumber: boolean;
  storyText: boolean;
  cssText: boolean;
}

const holdsNumber = (value: string) => value.trim() !== "" && Number.isFinite(Number(value));

// value-level: an already-read string value, a percentage or one CSS function
const CSS_TEXT = /^\s*(?:[-+]?[\d.]+%|[\w-]+\(.*\))\s*$/s;

const isCssText = (value: string) => getCssWideKeyword(value) !== null || CSS_TEXT.test(value);

export const valueTypeOf = (value: unknown): AssignedValueType => ({
  typeOf: typeof value,
  holdsNumber: typeof value === "string" && holdsNumber(value),
  storyText: storyTextOf(value) !== undefined,
  cssText: typeof value === "string" && isCssText(value),
});

const sameValueType = (a: AssignedValueType | undefined, b: AssignedValueType | undefined): boolean =>
  a?.typeOf === b?.typeOf && a?.holdsNumber === b?.holdsNumber && a?.storyText === b?.storyText && a?.cssText === b?.cssText;

export const WRITTEN_VALUE_TYPE: DerivedTable<
  readonly [...DeclarationKey, written: string],
  AssignedValueType | undefined
> = {
  name: "writtenValueType",
  compute: ([type, name, property, written], read) => {
    const value: any = read
      .get(WRITTEN_VALUES, [type, name])
      .findLast((entry) => entry.property === property && entry.written === written)?.value;
    return value === undefined ? undefined : valueTypeOf(value);
  },
  equal: sameValueType,
};

export const satisfiesExpectedType = (assigned: AssignedValueType, expected: ExpectedPropertyValue) =>
  (assigned.typeOf === expected.typeOf && !expected.plain) ||
  (expected.named && assigned.typeOf === "string") ||
  (expected.typeOf === "number" && assigned.holdsNumber) ||
  (expected.typeOf === "string" && assigned.storyText);

const definedRecursive = (recursive: unknown) => recursive != null;

export interface ExpectedPropertyValue {
  typeOf: string;
  label: string;
  named: boolean;
  plain: boolean;
  words: boolean;
}

const isChoice = (label: string): boolean => label.startsWith("[");

const holdsOnlyWords = (label: string): boolean => isChoice(label) && !label.includes("<");

const holdsOnlyPlainValues = (label: string): boolean => holdsOnlyWords(label.replaceAll("<number>", ""));

export const EXPECTED_PROPERTY_VALUE: DerivedTable<DeclarationKey, ExpectedPropertyValue | undefined> = {
  name: "expectedPropertyValue",
  compute: (key, read) => {
    const declared = declaredOf(key);
    if (!declared) return undefined;
    const value: any = optionalValueAt(read, declared, expectedPropertyPath(read, declared, definedRecursive));
    if (value == null) return undefined;
    const named = typeof value === "object" && "$type" in value;
    if (typeof value === "object" && !named) return undefined;
    const label = named ? `${value.$type}` : typeof value;
    return { typeOf: typeof value, label, named, plain: holdsOnlyPlainValues(label), words: holdsOnlyWords(label) };
  },
  equal: (a, b) => a?.typeOf === b?.typeOf && a?.label === b?.label && a?.named === b?.named,
};

export const SCHEMA_SCALAR_TYPES: DerivedTable<DeclarationKey, readonly string[] | undefined> = {
  name: "schemaScalarTypes",
  compute: (key, read) => {
    const declared = declaredOf(key);
    if (!declared) return undefined;
    const path = expectedPropertyPath(read, declared, definedRecursive);
    const values = schemaOptionsAt(read, declared, path).find((value) => value !== undefined);
    if (!Array.isArray(values)) return undefined;
    return [...new Set(values.filter((v) => typeof v !== "object").map((v) => typeof v))].sort();
  },
  equal: (a, b) => (a === undefined || b === undefined ? a === b : sameStrings(a, b)),
};
